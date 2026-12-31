import { checkTrials } from "./trials.mjs";
import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { once } from "node:events";
import { SignJWT } from "jose";

const target = new URL(process.env.DATABASE_URL);
assert.equal(target.hostname, "127.0.0.1");
assert.equal(target.pathname, "/faultline_test");
const secret = () => randomBytes(32).toString("hex");
Object.assign(process.env, {
  NODE_ENV: "production",
  LOG_LEVEL: "silent",
  SUPABASE_URL: "https://identity.invalid",
  SUPABASE_JWT_SECRET: secret(),
  FAULTLINE_CONTEXT_SECRET: secret(),
  CRON_SECRET: secret(),
});
const { default: app } = await import("../dist/app.mjs");
const { pool } = await import("@workspace/db");
const server = app.listen(0, "127.0.0.1");
await once(server, "listening");
const base = "http://127.0.0.1:" + server.address().port + "/api";
const sign = (id, audience = "authenticated") =>
  new SignJWT({})
    .setProtectedHeader({ alg: "HS256" })
    .setSubject(id)
    .setAudience(audience)
    .setIssuer(process.env.SUPABASE_URL + "/auth/v1")
    .setExpirationTime("5m")
    .sign(new TextEncoder().encode(process.env.SUPABASE_JWT_SECRET));
const id = randomUUID();
const owner = await sign(id);
const strangerId = randomUUID();
const stranger = await sign(strangerId);
async function request(
  path,
  status,
  token,
  body,
  method = body ? "POST" : "GET",
) {
  const response = await fetch(base + path, {
    method,
    headers: {
      "Content-Type": "application/json",
      ...(token ? { Authorization: "Bearer " + token } : {}),
    },
    body: JSON.stringify(body),
  });
  assert.equal(
    response.status,
    status,
    method + " " + path + " returned " + response.status,
  );
  return response.status === 204 ? null : response.json();
}
try {
  const policies = await pool.query(`
    SELECT relname, relrowsecurity,
      has_table_privilege('anon',oid,'SELECT,INSERT,UPDATE,DELETE') OR
      has_table_privilege('authenticated',oid,'SELECT,INSERT,UPDATE,DELETE') AS direct
    FROM pg_class WHERE relnamespace='public'::regnamespace AND relname IN
    ('faultline_users','teams','team_members','simulations','executions','integration_credentials','execution_request_contexts','retry_trials')`);
  assert.equal(policies.rowCount, 8);
  assert.ok(policies.rows.every((row) => row.relrowsecurity && !row.direct));
  await request("/healthz", 200);
  await request("/readyz", 200);
  await request("/simulations", 401, await sign(id, "wrong"));
  await request("/simulations", 422, owner, {
    name: "Unsafe",
    targetUrl: "https://upstream.invalid",
    method: "GET",
    headers: { authorization: "placeholder" },
  });
  const expiredId = await checkTrials(base, request, owner, stranger, pool);
  const scenario = await request("/simulations", 201, owner, {
    name: "Isolation",
    targetUrl: "https://upstream.invalid",
    method: "GET",
    dashboardRequestPath: "/orders",
    failureType: "http_503",
    forwardRequest: false,
  });
  const path = "/simulations/" + scenario.id;
  await request(path, 404, stranger);
  await request("/proxy" + path + "/orders", 404, stranger);
  await request(path + "/integration/token", 404, stranger, {});
  await request(path + "/recovery", 400, owner, {
    workflow: [{ failureType: "none", attempts: 26 }],
  });
  const runs = await Promise.all(
    Array.from({ length: 12 }, (_, seed) =>
      request(path + "/executions", 201, owner, {
        pathSuffix: "/orders",
        seed,
        failureType: seed % 2 ? "none" : "http_503",
      }),
    ),
  );
  runs.forEach((run, i) => assert.equal(run.seed, i));
  const result = await request(path, 200, owner);
  assert.deepEqual(
    [result.requestCount, result.failedCount, result.successCount],
    [12, 6, 6],
  );
  await request("/executions/" + runs[0].id, 404, stranger);
  const replay = await request(
    "/executions/" + runs[0].id + "/replay",
    201,
    owner,
    { mode: "reproduce" },
  );
  assert.equal(replay.seed, 0);
  assert.equal(replay.simulatedStatus, 503);
  await pool.query(
    "UPDATE executions SET created_at=now()-interval '30 days' WHERE id=$1",
    [runs[0].id],
  );
  await pool.query(
    "UPDATE simulations SET created_at=now()-interval '30 days' WHERE id=$1",
    [scenario.id],
  );
  const issued = await request(path + "/integration/token", 201, owner, {});
  await request(path + "/integration/token", 409, owner, {});
  const proxy = (method, token) =>
    fetch(base + "/proxy" + path + "/orders", {
      method,
      headers: { "X-Faultline-Token": token },
    });
  assert.equal((await proxy("HEAD", issued.token)).status, 405);
  assert.equal((await proxy("GET", issued.token)).status, 503);
  const overview = await request("/dashboard/overview", 200, owner);
  assert.equal(overview.totalSimulations, 1);
  assert.equal(overview.recentRuns[0].source, "external");
  assert.ok(!("requestHeaders" in overview.recentRuns[0]));
  assert.ok(!("responseBody" in overview.simulations[0]));
  const cursor = "/dashboard/activity?beforeId=" + overview.recentRuns[0].id;
  assert.deepEqual(
    await request(cursor, 200, owner),
    overview.recentRuns.slice(1),
  );
  assert.deepEqual(await request(cursor, 200, stranger), []);
  assert.equal(
    (await request("/dashboard/overview", 200, stranger)).requestsExecuted,
    0,
  );
  await request("/dashboard/activity?beforeId=0", 400, owner);
  const rotated = await request(
    path + "/integration/token/regenerate",
    201,
    owner,
    {},
  );
  assert.equal((await proxy("GET", issued.token)).status, 401);
  await request(path + "/integration/token/revoke", 204, owner, {});
  assert.equal((await proxy("GET", rotated.token)).status, 401);
  await request("/internal/retention", 401, owner);
  await request("/internal/retention", 200, process.env.CRON_SECRET);
  await request("/trials/" + expiredId, 404, owner);
  await request("/executions/" + runs[0].id, 404, owner);
  await request(path, 200, owner);
  const code = secret();
  const team = await request("/teams", 201, owner, { name: "Shared", code });
  await request("/teams/join", 200, stranger, { code });
  const shared = await request("/simulations", 201, owner, {
    name: "Team simulation",
    teamId: team.id,
    targetUrl: "https://upstream.invalid",
    method: "GET",
    enabled: true,
  });
  const sharedPath = "/simulations/" + shared.id;
  assert.equal(shared.canManage, true);
  assert.equal((await request(sharedPath, 200, stranger)).canManage, false);
  await request(sharedPath, 404, stranger, { enabled: false }, "PATCH");
  await request(sharedPath, 404, stranger, undefined, "DELETE");
  await request(sharedPath + "/integration/token", 404, stranger, {});
  await request(sharedPath, 204, owner, undefined, "DELETE");
  if (process.env.BROWSER_SMOKE === "1") {
    const { default: checkBrowser } = await import("./browser.cjs");
    await checkBrowser(base, id, owner, scenario.id);
  }
  console.log(
    "Passed permissions, JWT, isolation, validation, concurrency, replay and retention",
  );
} finally {
  await pool.query("DELETE FROM faultline_users WHERE id IN ($1,$2)", [
    id,
    strangerId,
  ]);
  await pool.end();
  server.close();
}
