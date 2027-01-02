import type { Execution, RecoveryWorkflowResult, WorkflowStep } from '@workspace/api-client-react';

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

// Start a new experiment with the saved simulation. Never copy captured
// credentials, payloads or the original execution's seed into the draft.
export function recoveryDraft(source: Pick<Execution, 'failureType' | 'status' | 'simulatedStatus'>) {
  if (source.status === 'success') return null;
  const fault = source.failureType;
  const code = source.simulatedStatus;
  // An upstream failure with no injected fault needs a clean retry only.
  // Repeating it as a fault would misrepresent what was observed.
  if (fault === 'none') return [draftStep({ failureType: 'none' })];
  return [
    draftStep({ failureType: fault, statusCode: code ?? undefined }),
    draftStep({ failureType: 'none' }),
  ];
}
