import { deepStrictEqual, strictEqual } from 'node:assert';
import { test } from 'node:test';
import { dashboardRun, parseRunSeed } from './dashboard-run.ts';

test('run and open replay use the saved API path, including an explicit root', () => {
  for (const pathSuffix of ['/', '/orders/23']) {
    deepStrictEqual(dashboardRun({ id: 17, dashboardRequestPath: ` ${pathSuffix} ` }), {
      id: 17, data: { pathSuffix },
    });
  }
});

test('block missing and invalid paths before creating a run', () => {
  for (const dashboardRequestPath of [
    undefined, null, '', '  ', 'orders', 'https://example.invalid', '//example.invalid',
    '/orders?key=1', '/orders#hash', '/orders\\item',
  ]) {
    strictEqual(dashboardRun({ id: 17, dashboardRequestPath }), null);
  }
});

test('distinguishes a generated seed from zero and rejects invalid unsigned values', () => {
  strictEqual(parseRunSeed('   '), undefined);
  strictEqual(parseRunSeed(' 0 '), 0);
  strictEqual(parseRunSeed('4294967295'), 4294967295);
  for (const value of ['-1', '4294967296', '1.5', '2e5', 'abc']) {
    strictEqual(parseRunSeed(value), null);
  }
});
