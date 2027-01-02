import type { ClientRetryReport } from "@workspace/api-zod";

export type Observation = {
  id: number;
  attempt: number;
  arrival: number;
  createdAt: Date;
  actualLatencyMs: number;
  method: string;
  url: string;
  status: string;
  simulatedStatus: number | null;
  upstream: boolean;
};

export function assessRetries(rows: Observation[], limits: { maxRetries: number; minGapMs: number }): ClientRetryReport {
  // Arrival precedes token verification. The gap includes response persistence
  // and the round trip, so it cannot prove how long the client slept.
  const ordered = [...rows].sort((a, b) => a.arrival - b.arrival || a.id - b.id);
  const attempts = ordered.map((row, index) => {
    const previous = ordered[index - 1];
    return {
      id: row.id, attempt: row.attempt, status: row.status, httpStatus: row.simulatedStatus,
      upstream: row.upstream,
      gapMs: previous ? row.arrival - previous.createdAt.getTime() - previous.actualLatencyMs : null,
    };
  });
  const result = (verdict: ClientRetryReport["verdict"], reason: string) => ({ verdict, reason, attempts });
  if (!ordered.length) return result("inconclusive", "No saved client attempts for this run and token.");
  if (ordered.length > 100) return result("fail", "More than 100 attempts. Showing a limited sample.");
  if (ordered.some(row => row.method !== ordered[0].method || row.url !== ordered[0].url)) {
    return result("inconclusive", "Different requests shared a run ID. Use a new ID per operation.");
  }
  if (ordered.length - 1 > limits.maxRetries) return result("fail", "Observed retry count exceeds the limit.");
  if (attempts.some((row, i) => row.attempt !== i + 1)) {
    return result("inconclusive", "Attempt numbers are missing, repeated or out of order.");
  }
  if (ordered.some((row, i) => i > 0 && row.arrival === ordered[i - 1].arrival)) {
    return result("inconclusive", "Simultaneous arrivals cannot establish retry order.");
  }
  if (attempts.some(row => row.gapMs !== null && row.gapMs < 0)) {
    return result("inconclusive", "Attempts overlap or server clocks disagree. Sequential gaps cannot be verified.");
  }
  if (attempts.some(row => row.gapMs !== null && row.gapMs < limits.minGapMs)) {
    return result("fail", "An observed gap was shorter than the minimum.");
  }
  if (attempts.slice(0, -1).some(row => row.status === "success")) {
    return result("fail", "Another attempt followed a successful response.");
  }
  const last = attempts[attempts.length - 1];
  if (last.status !== "success") {
    return attempts.length - 1 >= limits.maxRetries
      ? result("fail", "No success within the retry limit.")
      : result("inconclusive", "No success yet. Check again when the client finishes.");
  }
  if (attempts.length === 1) return result("inconclusive", "The first attempt succeeded. No retry was observed.");
  if (!last.upstream) return result("inconclusive", "Simulated success. Live upstream recovery is unverified.");
  if (last.httpStatus === null || last.httpStatus < 200 || last.httpStatus >= 300) {
    return result("inconclusive", "The final response was not a confirmed upstream 2xx.");
  }
  return result("pass", "A failure was followed by a live upstream 2xx within the observed limits.");
}
