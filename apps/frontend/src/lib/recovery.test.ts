import { deepStrictEqual, strictEqual } from 'node:assert';
import { test } from 'node:test';
import { buildPlan, draftStep, recoveryDraft } from './recovery.ts';

test('previews only forwardable attempts and preserves saved overrides', () => {
  const steps = [
    draftStep({ failureType: 'http_503', attempts: 2, statusCode: 503 }),
    draftStep({ failureType: 'latency', latencyMs: 0 }),
    draftStep({ failureType: 'none', attempts: 3 }),
  ];
  const plan = buildPlan(steps, true);
  strictEqual(plan?.attempts, 6);
  strictEqual(plan?.upstreamCalls, 4);
  strictEqual(buildPlan(steps, false)?.upstreamCalls, 0);
  strictEqual(plan?.workflow[1].latencyMs, 0);
  deepStrictEqual(plan?.workflow[0], { failureType: 'http_503', statusCode: 503, attempts: 2, latencyMs: undefined });
});

test('prevents invalid or excessive recovery attempts', () => {
  const step = draftStep({ failureType: 'none' });
  strictEqual(buildPlan([], true), null);
  strictEqual(buildPlan([{ ...step, attempts: '100' }, step], true), null);
  strictEqual(buildPlan([{ ...step, attempts: '1.5' }], true), null);
  strictEqual(buildPlan([{ ...step, latencyMs: '120001' }], true), null);
});

test('recovery drafts preserve the observed HTTP fault and end with a clean attempt', () => {
  const source = { status: 'failure', failureType: 'http_503', simulatedStatus: 503 } as const;
  const steps = recoveryDraft(source)!;
  deepStrictEqual(steps, [draftStep({ failureType: 'http_503', statusCode: 503 }), draftStep({ failureType: 'none' })]);
  strictEqual(buildPlan(steps, false)?.upstreamCalls, 0);
  strictEqual(buildPlan(steps, true)?.upstreamCalls, 1);
  strictEqual(recoveryDraft({ ...source, status: 'success' }), null);
  deepStrictEqual(recoveryDraft({ ...source, failureType: 'none' }), [draftStep({ failureType: 'none' })]);
  deepStrictEqual(recoveryDraft({ status: 'timeout', failureType: 'timeout', simulatedStatus: null }),
    [draftStep({ failureType: 'timeout' }), draftStep({ failureType: 'none' })]);
});
