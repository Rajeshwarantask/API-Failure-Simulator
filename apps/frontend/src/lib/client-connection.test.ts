import { deepStrictEqual, equal, match, ok } from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { test } from 'node:test';
import { promisify } from 'node:util';
import { browserOrigin, clientExample, requestUrl, suggestedPath } from './client-connection.ts';

test('examples stay under the simulation and never derive credentials or queries from the target', () => {
  const base = 'https://demo.invalid/api/proxy/simulations/9';
  equal(suggestedPath('https://api.invalid/orders?key=example#private'), '/orders');
  equal(requestUrl(base, '/orders/42'), base + '/orders/42');
  equal(requestUrl(base, '/'), base + '/');
  for (const input of ['https://other.example', '//other.example', '/../../1', '/%2e%2e/1', '/a%2f..%2f..', '/x?key=test', '/#test', '/%xy']) {
    equal(requestUrl(base, input), null);
  }
  equal(browserOrigin('http://localhost:3000/'), 'http://localhost:3000');
  equal(browserOrigin('https://user:pass@example.test'), null);
  equal(browserOrigin('https://example.test/path'), null);
  equal(browserOrigin('*'), null);
});

test('browser examples ask for a test token at runtime and avoid Node-only settings', () => {
  const code = clientExample('Browser', 'https://demo.invalid/orders', 'GET', false);
  match(code, /prompt\(/);
  ok(!/process\.env|body:|X-Faultline-Attempt/.test(code));
  match(code, /X-Faultline-Execution-Id/);
});

test('the generated Node.js and Bash examples deliver a real JSON request with the correct token and retry step', async () => {
  const calls: unknown[] = [];
  const server = createServer(async (req, res) => {
    let body = '';
    for await (const chunk of req) body += chunk;
    calls.push([req.method, req.url, req.headers['x-faultline-token'], req.headers['x-faultline-attempt'], body]);
    res.writeHead(503, { 'X-Faultline-Execution-Id': '42' });
    res.end('test response');
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  try {
    const address = server.address();
    ok(address && typeof address !== 'string');
    const path = "/orders/O'Hara";
    const url = requestUrl(`http://127.0.0.1:${address.port}/proxy/1`, path)!;
    const env = { PATH: process.env.PATH, FAULTLINE_TOKEN: 'test-only', FAULTLINE_BODY: '{"count":3}' };
    for (const client of ['Node.js', 'cURL'] as const) {
      const code = clientExample(client, url, 'POST', true);
      const node = client === 'Node.js';
      const { stdout } = await promisify(execFile)(node ? process.execPath : 'bash', [node ? '-e' : '-c', code], { env, timeout: 5000 });
      match(stdout, /503/);
      match(stdout, /42/);
      ok(!stdout.includes(env.FAULTLINE_TOKEN));
      deepStrictEqual(calls.pop(), ['POST', '/proxy/1' + path, 'test-only', '1', env.FAULTLINE_BODY]);
    }
  } finally {
    server.close();
    server.closeAllConnections();
  }
});
