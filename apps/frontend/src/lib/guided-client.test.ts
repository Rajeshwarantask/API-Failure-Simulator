import { deepStrictEqual, equal, match, ok, rejects } from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { test } from 'node:test';
import { promisify } from 'node:util';
import type { ClientRetryReport } from '@workspace/api-client-react';
import { guidedScenario, guidedScript, matchesGuide, supportsGuide } from './guided-client.ts';

test('the guide is limited to the enabled simulation-only GET workflow', () => {
  equal(supportsGuide(guidedScenario), true);
  equal(supportsGuide({ ...guidedScenario, method: 'POST' }), false);
  equal(supportsGuide({ ...guidedScenario, enabled: false }), false);
  equal(supportsGuide({ ...guidedScenario, forwardRequest: true }), false);
  equal(supportsGuide({ ...guidedScenario, workflow: [] }), false);
  equal(supportsGuide({ ...guidedScenario, conditions: { path: '/other' } }), false);
});

test('the guide checks recorded evidence separately from a live verdict', () => {
  const report: ClientRetryReport = {
    verdict: 'inconclusive', reason: 'Simulated success',
    attempts: [503, 503, 200].map((httpStatus, i) => ({
      id: 100 + i, attempt: i + 1, upstream: false, httpStatus,
      status: i === 2 ? 'success' : 'failure', gapMs: i === 0 ? null : 250,
    })),
  };
  equal(matchesGuide(report), true);
  equal(matchesGuide({ ...report, verdict: 'fail' }), false);
  equal(matchesGuide({ ...report, attempts: report.attempts.slice(0, 2) }), false);
  for (const change of [{ gapMs: 249 }, { attempt: 1 }, { upstream: true }, { httpStatus: 500 }]) {
    const attempts = report.attempts.map(row => row.attempt === 2 ? { ...row, ...change } : row);
    equal(matchesGuide({ ...report, attempts }), false);
  }
});

test('generated script retries only recorded 503s and never follows a redirect', async () => {
  const token = randomUUID();
  const run = randomUUID();
  const calls: unknown[] = [];
  let statuses: number[] = [];
  const server = createServer((req, res) => {
    calls.push([req.method, req.url, req.headers['x-faultline-run-id'], req.headers['x-faultline-attempt'], req.headers['x-faultline-token'] === token]);
    const status = statuses.shift();
    if (status) res.setHeader('X-Faultline-Execution-Id', String(calls.length));
    if (status === 302) res.setHeader('Location', '/redirect');
    res.writeHead(status ?? 503);
    res.end();
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  try {
    const address = server.address();
    ok(address && typeof address !== 'string');
    const script = guidedScript(`http://127.0.0.1:${address.port}/proxy/1`, run);
    ok(script);
    const execute = () => promisify(execFile)(process.execPath, ['--input-type=module', '-e', script],
      { env: { FAULTLINE_TOKEN: token }, timeout: 10000 });
    statuses = [503, 503, 200];
    const result = await execute();
    match(result.stdout, /Attempt 3 HTTP 200/);
    ok(!result.stdout.includes(token));
    deepStrictEqual(calls, ['1', '2', '3'].map(n => ['GET', '/proxy/1/orders', run, n, true]));
    for (const status of [302, 401, 200, 500]) {
      calls.length = 0;
      statuses = [status];
      await execute();
      equal(calls.length, 1);
    }
    calls.length = 0;
    statuses = [503, 503, 503, 503];
    await execute();
    equal(calls.length, 3);
    calls.length = 0;
    statuses = [];
    await rejects(execute, /Missing execution ID/);
    equal(calls.length, 1);
  } finally {
    server.close();
  }
});
