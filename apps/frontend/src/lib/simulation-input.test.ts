import { deepStrictEqual, strictEqual, throws } from 'node:assert';
import { test } from 'node:test';
import type { FormState } from '../simulation-form-types.ts';
import { simulationInput } from './simulation-input.ts';
import { applyRecipe, simulationRecipes } from './simulation-recipes.ts';

const form: FormState = {
  name: '  Checkout  ', description: '', targetUrl: 'https://orders.invalid', dashboardRequestPath: '',
  method: 'GET', headers: '{}', queryParams: '{}', requestBody: '', failureType: 'http_503',
  statusCode: '503', responseBody: '', latencyMs: '0', timeoutMs: '30000', probability: '100',
  conditionMethod: '', conditionPath: '', conditionHeaders: '{}', conditionQueryParams: '{}',
  conditionBodyContains: '', forwardRequest: false, forwardTimeoutMs: '10000', preserveHeaders: false,
  allowedOrigins: '', enabled: true,
};

test('clearing optional fields sends null and the selected HTTP fault determines the status', () => {
  const input = simulationInput(form, 'http_401');
  strictEqual(input.name, 'Checkout');
  strictEqual(input.dashboardRequestPath, null);
  strictEqual(input.responseBody, null);
  strictEqual(input.statusCode, 401);
  const custom = '{"error":"busy"}';
  strictEqual(simulationInput({ ...form, responseBody: custom }, 'http_503').responseBody, custom);
});

test('preserves string map values and normalizes paths, origins and zero probability', () => {
  const input = simulationInput({ ...form, dashboardRequestPath: ' /orders ', probability: '0',
    allowedOrigins: 'https://app.example/, https://app.example', conditionHeaders: '{"x-client":"123"}',
    conditionMethod: 'POST', conditionPath: ' /orders ', queryParams: '{"page":"1"}' }, 'http_503');
  strictEqual(input.dashboardRequestPath, '/orders');
  strictEqual(input.probability, 0);
  deepStrictEqual(input.allowedOrigins, ['https://app.example']);
  deepStrictEqual(input.queryParams, { page: '1' });
  deepStrictEqual(input.conditions?.headers, { 'x-client': '123' });
  strictEqual(input.conditions?.path, '/orders');
  strictEqual(input.conditions?.method, 'POST');
});

test('reports the invalid field without displaying untrusted input', () => {
  for (const [patch, hint] of [
    [{ headers: '{"private":123}' }, 'Headers'], [{ conditionHeaders: '["private"]' }, 'Matching headers'],
    [{ queryParams: 'null' }, 'Query parameters'], [{ requestBody: 'private' }, 'Request body'],
    [{ responseBody: 'private' }, 'Response body'], [{ conditionPath: '/%2E%2E/private' }, 'Match path'],
    [{ dashboardRequestPath: '//private' }, 'Dashboard request path'], [{ latencyMs: '1.5' }, 'Latency'],
    [{ timeoutMs: '120001' }, 'Timeout'], [{ probability: '' }, 'Probability'],
    [{ allowedOrigins: 'https://app.invalid/private' }, 'Allowed origins'],
    [{ targetUrl: 'https://private@upstream.invalid' }, 'HTTP or HTTPS'],
  ] as const) {
    throws(() => simulationInput({ ...form, ...patch }, 'http_503'),
      (e: Error) => e.message.includes(hint) && !e.message.includes('private'));
  }
});

test('all recipes preserve the client request and replace the previous fault settings', () => {
  for (const recipe of simulationRecipes) {
    const previous = { ...form, name: 'Cart', dashboardRequestPath: '/cart', forwardRequest: true,
      headers: '{"X-Request-Id":"42"}', latencyMs: '905', timeoutMs: '850', responseBody: '{"old":true}' };
    const next = applyRecipe(previous, recipe);
    const input = simulationInput(next, recipe.patch.failureType);
    strictEqual(input.name, 'Cart');
    strictEqual(input.targetUrl, 'https://orders.invalid/');
    strictEqual(input.dashboardRequestPath, '/cart');
    strictEqual(input.headers?.['X-Request-Id'], '42');
    strictEqual(input.forwardRequest, false);
    strictEqual(input.latencyMs, Number(recipe.patch.latencyMs ?? 0));
    strictEqual(input.timeoutMs, Number(recipe.patch.timeoutMs ?? 30000));
    strictEqual(input.responseBody, recipe.patch.responseBody || null);
    if (['empty_response', 'malformed_json'].includes(input.failureType!)) strictEqual(input.statusCode, 200);
  }
});
