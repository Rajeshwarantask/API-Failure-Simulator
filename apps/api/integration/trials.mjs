import { execFile } from "node:child_process";
import { promisify } from "node:util";
import assert from "node:assert/strict";
export async function checkTrials(base, request, owner, stranger, pool) {
  await checkRunner(base, owner);
  const plan = {
    statuses: [503, 429, 200],
    minGapMs: 0,
    deadlineMs: 30000,
    maxAttempts: 3,
  };
  const create = () => request("/trials", 201, owner, plan);
  await request("/trials", 400, owner, { ...plan, statuses: [200, 503] });
  const { trial, key } = await create();
  const path = "/trials/" + trial.id;
  const attempt = (id, secret) =>
    fetch(base + "/trials/" + id + "/attempt", {
      method: "POST",
      headers: { "X-Faultline-Trial": secret },
    });
  await request(path, 404, stranger);
  await request(path + "/finish", 404, stranger, {});
  assert.equal((await attempt(trial.id, "x".repeat(43))).status, 404);
  for (const status of plan.statuses)
    assert.equal((await attempt(trial.id, key)).status, status);
  const result = await request(path + "/finish", 200, owner, {});
  assert.equal(result.verdict, "passed");
  assert.equal((await attempt(trial.id, key)).status, 410);
  assert.ok(
    !JSON.stringify(await request("/trials", 200, owner)).includes(key),
  );
  assert.deepEqual(await request(path + "/finish", 200, owner, {}), result);
  const expired = await create();
  await pool.query(
    "UPDATE retry_trials SET expires_at=now()-interval '2 days' WHERE id=$1",
    [expired.trial.id],
  );
  assert.equal((await attempt(expired.trial.id, expired.key)).status, 410);
  assert.equal(
    (await request("/trials/" + expired.trial.id, 200, owner)).verdict,
    "failed",
  );
  const other = await create();
  assert.equal((await attempt(other.trial.id, key)).status, 404);
  const start = performance.now();
  const burst = await Promise.all(
    Array.from({ length: 20 }, () => attempt(other.trial.id, other.key)),
  );
  const duration = performance.now() - start;
  assert.deepEqual(
    burst
      .map((r) => Number(r.headers.get("x-faultline-attempt")))
      .sort((a, b) => a - b),
    Array.from({ length: 20 }, (_, i) => i + 1),
  );
  for (let i = 0; i < 5; i++)
    assert.equal((await attempt(other.trial.id, other.key)).status, 200);
  assert.equal((await attempt(other.trial.id, other.key)).status, 410);
  const report = await request(
    "/trials/" + other.trial.id + "/finish",
    200,
    owner,
    {},
  );
  assert.equal(report.verdict, "failed");
  assert.equal(report.attempts.length, 25);
  assert.deepEqual(
    report.attempts.slice(0, 3).map((a) => a.status),
    plan.statuses,
  );
  console.log(
    "Trial isolation, closure and 20 parallel attempts passed in " +
      Math.round(duration) +
      "ms",
  );
  return expired.trial.id;
}

async function checkRunner(base, owner) {
  const env = {
    ...process.env,
    FAULTLINE_SESSION: owner,
    FAULTLINE_URL: new URL(base).origin,
  };
  const run = (...args) =>
    promisify(execFile)(
      process.execPath,
      [
        "tooling/scripts/trial.mjs",
        "examples/retry/plan.json",
        "--",
        process.execPath,
        ...args,
      ],
      { env, timeout: 20000 },
    );
  const { stdout } = await run("examples/retry/client.mjs");
  assert.equal(JSON.parse(stdout).verdict, "passed");
  assert.ok(!stdout.includes(owner));
  assert.deepEqual(Object.keys(JSON.parse(stdout)).sort(), [
    "attempts",
    "checks",
    "plan",
    "verdict",
    "version",
  ]);
  await assert.rejects(
    run(
      "-e",
      "if(process.env.FAULTLINE_SESSION || !process.env.FAULTLINE_TRIAL_KEY) throw Error('scope')",
    ),
    (e) =>
      e.code === 1 && !e.stderr && JSON.parse(e.stdout).verdict === "failed",
  );
  console.log("CLI retry recovery and missing-traffic failure passed");
}
