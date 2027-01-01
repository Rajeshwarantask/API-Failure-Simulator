import type { Execution, RecoveryWorkflowResult } from "@workspace/api-zod";

// This is a verdict on the ordered attempts FaultLine observed. It says
// nothing about an external client's retry policy.
export function recoveryVerdict(
  attempts: Pick<Execution, "status">[],
  finalUpstreamStatus: number | null,
): Pick<RecoveryWorkflowResult, "recovered" | "outcome" | "message" | "authenticationFailure"> {
  if (finalUpstreamStatus === 401) {
    return {
      recovered: false, outcome: "authentication_failed", authenticationFailure: true,
      message: "The upstream rejected the selected credentials (HTTP 401). Check the configured or captured credentials.",
    };
  }
  if (attempts.at(-1)?.status !== "success") {
    return { recovered: false, outcome: "failed", message: "The final attempt failed or timed out." };
  }
  if (finalUpstreamStatus === null) {
    return {
      recovered: false, outcome: "simulated_success",
      message: "The last response was simulated. Enable forwarding to check the upstream service.",
    };
  }
  if (finalUpstreamStatus < 200 || finalUpstreamStatus >= 300) {
    return { recovered: false, outcome: "failed", message: "The last upstream response was outside the 2xx range." };
  }
  if (!attempts.slice(0, -1).some(attempt => attempt.status === "failure" || attempt.status === "timeout")) {
    return { recovered: false, outcome: "no_failure", message: "The upstream succeeded. No earlier attempt failed." };
  }
  return { recovered: true, outcome: "recovered", message: "An earlier attempt failed, then the final upstream request succeeded." };
}

// The caller identifies its own attempt. A shared mutable counter would
// advance the wrong workflow when two clients retry concurrently.
export function workflowStepAt<T extends { attempts?: number }>(workflow: readonly T[], attempt: number): T | undefined {
  if (!Number.isInteger(attempt) || attempt < 1 || attempt > 100) return undefined;
  let remaining = attempt;
  for (const step of workflow) {
    remaining -= step.attempts ?? 1;
    if (remaining <= 0) return step;
  }
  return undefined;
}
