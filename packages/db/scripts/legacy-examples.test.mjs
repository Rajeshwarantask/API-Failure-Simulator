import { readFileSync } from "node:fs";
import { eq } from "drizzle-orm";
import { strict as assert } from "node:assert";
import { randomUUID } from "node:crypto";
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
