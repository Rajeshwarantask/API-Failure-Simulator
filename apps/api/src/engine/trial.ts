import type { TrialPlan } from "@workspace/db";

export function responseAt(plan: TrialPlan, index: number) {
  return plan.statuses[Math.min(index, plan.statuses.length - 1)];
}

// Measure request admissions at the server. These intervals include network time.
export function evaluateTrial(
  plan: TrialPlan,
  arrivals: number[],
  closed: boolean,
) {
  const attempts = arrivals.map((time, index) => ({
    status: responseAt(plan, index),
    elapsedMs: time - arrivals[0],
    gapMs: index ? time - arrivals[index - 1] : null,
  }));
  const success = attempts.find((a) => a.status === 200);
  const gaps = attempts.slice(1).map((a) => a.gapMs!);
  const shortest = gaps.length ? Math.min(...gaps) : null;
  const count = attempts.length;
  const extra = Math.max(0, count - plan.statuses.length);
  function check(
    label: string,
    observed: string,
    passed: boolean,
    decided = closed || !passed,
  ) {
    return {
      label,
      observed,
      result: !decided ? "pending" : passed ? "pass" : "fail",
    };
  }
  const checks = [
    check(
      "Reach HTTP 200",
      success ? "Attempt " + plan.statuses.length : "No success",
      Boolean(success),
      closed || Boolean(success),
    ),
    check(
      "At most " + plan.maxAttempts + " attempts",
      String(count),
      count <= plan.maxAttempts,
    ),
    check(
      "Minimum gap · " + plan.minGapMs + " ms",
      shortest === null ? "No retries" : shortest + " ms",
      shortest === null || shortest >= plan.minGapMs,
    ),
    check(
      "Recover within " + plan.deadlineMs + " ms",
      success ? success.elapsedMs + " ms" : "No success",
      Boolean(success && success.elapsedMs <= plan.deadlineMs),
      closed || Boolean(success),
    ),
    check("Stop after success", extra + " extra", extra === 0),
  ];
  const verdict = !closed
    ? "running"
    : checks.every((c) => c.result === "pass")
      ? "passed"
      : "failed";
  return { attempts, checks, verdict };
}
