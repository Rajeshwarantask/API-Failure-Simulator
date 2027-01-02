// Exercise the actual Vercel bundle in separate processes with and without
// the disposable cluster's CA. No network requests to Supabase or Vercel.
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { clientExample, requestUrl } from "../../apps/frontend/src/lib/client-connection.ts";
import { guidedLimits, guidedScenario, guidedScript, matchesGuide, supportsGuide } from "../../apps/frontend/src/lib/guided-client.ts";
import { buildPlan, recoveryDraft } from "../../apps/frontend/src/lib/recovery.ts";
import assert from "node:assert/strict";
import { createHmac, randomUUID } from "node:crypto";
import { once } from "node:events";

const url = new URL(process.env.FAULTLINE_TEST_DATABASE_URL);
assert.equal(url.hostname, "127.0.0.1");
assert.equal(url.pathname, "/faultline_test");
assert.equal(process.env.DATABASE_URL, url.href);
const trusted = Boolean(process.env.DATABASE_CA_CERT);
const secret = randomUUID();
Object.assign(process.env, {
  NODE_ENV: "production", VERCEL: "1", VERCEL_ENV: "production", LOG_LEVEL: "silent",
  SUPABASE_URL: "https://identity.invalid", SUPABASE_JWT_SECRET: secret,
});
const encode = value => Buffer.from(JSON.stringify(value)).toString("base64url");
const payload = encode({
  sub: randomUUID(), aud: "authenticated", role: "authenticated",
  iss: "https://identity.invalid/auth/v1", exp: Math.floor(Date.now() / 1000) + 60,
});
const data = encode({ alg: "HS256" }) + "." + payload;
const token = data + "." + createHmac("sha256", secret).update(data).digest("base64url");
const { default: app } = await import("../../apps/api/dist/app.mjs");
const server = app.listen(0, "127.0.0.1");
await once(server, "listening");
const base = `http://127.0.0.1:${server.address().port}/api`;
async function workspace(path, method = "GET", body) {
  const response = await fetch(base + path, {
    method, headers: { authorization: "Bearer " + token, "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  assert.equal(response.status, method === "POST" ? 201 : 200, path);
  return response.json();
}

async function verifyGuidedClient() {
  const simulation = await workspace("/simulations", "POST", guidedScenario);
  assert.ok(supportsGuide(simulation));
  const integration = "/simulations/" + simulation.id + "/integration";
  const issued = await workspace(integration + "/token", "POST");
  const run = randomUUID();
  const code = guidedScript(base + "/proxy/simulations/" + simulation.id, run);
  assert.ok(code && !code.includes(issued.token));
  const { stdout } = await promisify(execFile)(process.execPath, ["--input-type=module", "-e", code], {
    env: { FAULTLINE_TOKEN: issued.token }, timeout: 15000,
  });
  const { maxRetries, minGapMs } = guidedLimits;
  const report = await workspace(integration + "/retries/" + run + "?maxRetries=" + maxRetries + "&minGapMs=" + minGapMs);
  assert.equal(report.verdict, "inconclusive");
  assert.ok(matchesGuide(report));
  const ids = Array.from(stdout.matchAll(/Execution (\d+)/g), match => Number(match[1]));
  assert.deepEqual(report.attempts.map(row => row.id), ids);
  console.log("Verified guided retry script and simulation-only report against saved executions");
}

async function verifyClient() {
  const simulation = await workspace("/simulations", "POST", {
    name: "Local client delivery", targetUrl: "https://example.invalid", method: "GET", dashboardRequestPath: "/orders",
    forwardRequest: false, failureType: "http_503", probability: 100,
  });
  const path = "/simulations/" + simulation.id;
  const integration = path + "/integration";
  const issued = await workspace(integration + "/token", "POST");
  assert.equal((await workspace(integration)).lastRequest, null);
  const url = requestUrl(base + "/proxy" + path, "/orders");
  assert.ok(url);
  const code = clientExample("Node.js", url, "GET", false);
  const { stdout } = await promisify(execFile)(process.execPath, ["-e", code], {
    env: { FAULTLINE_TOKEN: issued.token }, timeout: 10000,
  });
  assert.ok(!stdout.includes(issued.token));
  const match = stdout.match(/^HTTP 503 FaultLine execution #(\d+)/);
  assert.ok(match, "Client should identify an injected HTTP failure by execution ID");
  const id = Number(match[1]);
  const [status, dashboard, simulations] = await Promise.all([
    workspace(integration), workspace("/dashboard"), workspace("/simulations"),
  ]);
  assert.equal(status.lastRequest.id, id);
  assert.equal(dashboard.recentRuns[0].id, id);
  assert.equal(dashboard.recentRuns[0].source, "external");
  assert.equal(dashboard.failedRequests, 1);
  assert.equal(simulations[0].id, simulation.id);
  assert.equal(simulations[0].requestCount, 1);
  console.log("Verified generated Node client delivery across integration, dashboard and list");

  const source = await workspace("/executions/" + id);
  const draft = recoveryDraft(source);
  assert.ok(draft);
  const plan = buildPlan(draft, simulations[0].forwardRequest);
  assert.equal(plan.upstreamCalls, 0);
  const result = await workspace(path + "/recovery", "POST", { workflow: plan.workflow });
  assert.equal(result.recovered, false);
  assert.equal(result.outcome, "simulated_success");
  assert.deepEqual(result.executions.map(run => run.simulatedStatus), [503, 200]);
  assert.ok(result.executions.every(run => run.id !== id && run.source === "dashboard"));
  assert.deepEqual((await workspace(path)).workflow, simulations[0].workflow);
  assert.equal((await workspace(integration)).lastRequest.id, id);
  console.log("Verified recovery draft uses new attempts and preserves saved workflow and client delivery");
}

try {
  for (const path of ["healthz", "dashboard", "simulations"]) {
    const response = await fetch(base + "/" + path, {
      headers: { authorization: "Bearer " + token },
    });
    assert.equal(response.status, trusted ? 200 : 503, path);
    const body = await response.json();
    if (!trusted) assert.equal(body.code, "database_tls", path);
    else if (path === "simulations") assert.deepEqual(body, []);
    else if (path === "dashboard") assert.equal(body.totalSimulations, 0);
    else assert.equal(body.status, "ok");
  }
  if (trusted) {
    await verifyClient();
    await verifyGuidedClient();
  }
  console.log(trusted ? "Verified trusted workspace reads" : "Verified untrusted workspace rejection");
} finally {
  server.close();
  server.closeAllConnections();
}
