import { readFileSync } from "node:fs";
import { eq } from "drizzle-orm";
import { strict as assert } from "node:assert";
import { randomUUID, X509Certificate } from "node:crypto";
import { test } from "node:test";
import { examples, reviewExamples } from "./legacy-examples.mjs";
import { databaseOptions } from "../dist/connection.js";

test("parse database settings without weakening TLS or leaking a malformed URL", () => {
  const opts = databaseOptions({ DATABASE_URL: " ", POSTGRES_URL: "postgres://user:p%40ss@localhost/example?sslmode=disable" });
  assert.equal(opts.password, "p@ss");
  assert.equal(opts.port, 5432);
  assert.equal(opts.ssl.rejectUnauthorized, true);
  assert.throws(() => databaseOptions({ DATABASE_URL: "malformed-with-private-key" }), e => !e.message.includes("private-key"));
  assert.throws(() => databaseOptions({ DATABASE_URL: "postgres://example/db", DATABASE_CA_CERT: "not-a-cert" }), /PEM/);
});

test("add Supabase roots only for hosted database endpoints and respect explicit CA overrides", () => {
  const options = (host, ca) => databaseOptions({
    DATABASE_URL: `postgres://user:fixture@${host}/postgres?sslmode=no-verify`,
    DATABASE_CA_CERT: ca,
  }).ssl;
  for (const host of ["db.example.supabase.co", "aws-0-us-east-1.pooler.supabase.com"]) {
    const ssl = options(host);
    assert.equal(ssl.rejectUnauthorized, true);
    const roots = ssl.ca.match(/-----BEGIN CERTIFICATE-----[^-]+-----END CERTIFICATE-----/g);
    const anchors = roots.slice(-2).map(pem => new X509Certificate(pem));
    assert.ok(anchors.every(cert => cert.ca && cert.verify(cert.publicKey)));
    assert.deepEqual(anchors.map(cert => cert.fingerprint256.replaceAll(":", "")), [
      "807025AD50D4ED219D2C9C7D299C004F824EB00CF7F65AFEF607D07B72E6CAFA",
      "5F9B77951A7AA1303F9B58EEA9BFA89E358CFDC15F9786FF10D4930A722C9AE2",
    ]);
    assert.equal(options(host, roots[0]).ca, roots[0]);
  }
  for (const host of ["db.example.supabase.co.invalid", "example.com", "localhost"]) {
    assert.deepEqual(options(host), { rejectUnauthorized: true });
  }
});

const target = process.env.FAULTLINE_TEST_DATABASE_URL;
test("preview and remove only the approved untouched examples of one owner", { skip: !target }, async () => {
  const url = new URL(target);
  assert.equal(url.hostname, "127.0.0.1");
  assert.equal(url.pathname, "/faultline_test");
  process.env.DATABASE_URL = target;
  const { pool, db, simulationsTable, usersTable, executionsTable, integrationCredentialsTable } = await import("../dist/index.js");
  const owner = randomUUID(), other = randomUUID();
  try {
    const check = readFileSync(new URL("./check-workspace.sql", import.meta.url), "utf8");
    const schema = await pool.query(check);
    assert.equal(schema.rows.length, 7);
    assert.deepEqual(schema.rows.filter(row => row.status !== "ok"), []);
    await db.insert(usersTable).values([owner, other].map(id => ({ id, email: id + "@example.invalid" })));
    const fixtures = examples.map(item => Object.fromEntries(Object.entries(item).map(([key, value]) =>
      [key.replace(/_([a-z])/g, (_, c) => c.toUpperCase()), value])));
    const rows = await db.insert(simulationsTable).values([
      ...fixtures.map(row => ({ ...row, ownerId: owner })),
      { ...fixtures[0], ownerId: other }, { ...fixtures[0], ownerId: owner, probability: 99 },
      { ...fixtures[1], ownerId: owner }, { ...fixtures[2], ownerId: owner },
    ]).returning({ id: simulationsTable.id });
    const ids = rows.map(row => row.id);
    await db.insert(executionsTable).values({
      ownerId: owner, simulationId: ids[5], method: "GET", url: "https://example.invalid/", failureType: "none", status: "success",
    });
    await db.insert(integrationCredentialsTable).values({
      ownerId: owner, simulationId: ids[6], keyPrefix: "test", keyHash: "fixture", expiresAt: new Date(),
    });
    // Rehearse a scoped reset only in the disposable cluster. Check cascade
    // boundaries, then roll back and continue the existing cleanup tests.
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      const audit = readFileSync(new URL("./audit-execution-totals.sql", import.meta.url), "utf8");
      const inventory = async () => (await client.query(audit)).rows[0];
      await client.query(`INSERT INTO execution_request_contexts (execution_id, encrypted_context, expires_at)
        SELECT id, 'fixture', now() FROM executions WHERE simulation_id = $1`, [ids[5]]);
      const before = await inventory();
      assert.equal(Number(before.counter_mismatches), 7);
      assert.equal(Number(before.unknown_outcomes), 0);
      await client.query("SAVEPOINT before_cleanup");
      await client.query("DELETE FROM simulations WHERE owner_id=$1 AND id=ANY($2::int[])", [owner, ids]);
      const after = await inventory();
      assert.equal(Number(after.simulations), 1);
      for (const key of ["executions", "credentials", "captured_contexts"]) {
        assert.equal(Number(before[key]), 1);
        assert.equal(Number(after[key]), 0);
      }
      assert.equal((await client.query("SELECT id FROM faultline_users WHERE id=$1", [owner])).rowCount, 1);
      await client.query("ROLLBACK TO SAVEPOINT before_cleanup");
      assert.deepEqual(await inventory(), before);
    } finally {
      await client.query("ROLLBACK");
      client.release();
    }
    const preview = async () => (await reviewExamples(pool, owner)).map(row => row.id);
    assert.deepEqual(await preview(), ids.slice(0, 3));
    for (const invalid of ids.slice(3)) await assert.rejects(reviewExamples(pool, owner, [ids[0], invalid]));
    assert.deepEqual(await preview(), ids.slice(0, 3));
    await db.update(simulationsTable).set({ updatedAt: new Date(Date.now() + 60000) }).where(
      eq(simulationsTable.id, ids[2]));
    await assert.rejects(reviewExamples(pool, owner, ids.slice(0, 3)));
    assert.equal((await reviewExamples(pool, owner, ids.slice(0, 2))).length, 2);
    assert.deepEqual(await preview(), []);
    const saved = await pool.query("SELECT id FROM simulations WHERE id = ANY($1::int[]) ORDER BY id", [ids]);
    assert.deepEqual(saved.rows.map(row => row.id), ids.slice(2));
  } finally {
    await pool.query("DELETE FROM faultline_users WHERE id = ANY($1::uuid[])", [[owner, other]]);
    await pool.end();
  }
});
