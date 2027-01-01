import type { RecoveryWorkflowResult, WorkflowStep } from '@workspace/api-client-react';

export const outcomeLabels: Record<RecoveryWorkflowResult['outcome'], string> = {
  recovered: 'Recovered',
  simulated_success: 'Simulated success',
  no_failure: 'No failure observed',
  authentication_failed: 'Authentication failed',
  failed: 'Not recovered',
};

export function draftStep(step: WorkflowStep) {
  return {
    failureType: step.failureType,
    attempts: String(step.attempts ?? 1),
    latencyMs: step.latencyMs === undefined ? '' : String(step.latencyMs),
    statusCode: step.statusCode,
  };
}

export function buildPlan(steps: ReturnType<typeof draftStep>[], forwarding: boolean) {
  let attempts = 0;
  let upstreamCalls = 0;
  const workflow: WorkflowStep[] = [];
  for (const step of steps) {
    const count = Number(step.attempts);
    const latencyMs = step.latencyMs === '' ? undefined : Number(step.latencyMs);
    if (!Number.isInteger(count) || count < 1 || count > 100) return null;
    if (latencyMs !== undefined && (!Number.isInteger(latencyMs) || latencyMs < 0 || latencyMs > 120000)) return null;
    attempts += count;
    if (forwarding && (step.failureType === 'none' || step.failureType === 'latency')) upstreamCalls += count;
    workflow.push({ ...step, attempts: count, latencyMs });
  }
  return attempts > 0 && attempts <= 100 ? { workflow, attempts, upstreamCalls } : null;
}
