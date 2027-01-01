import type { Execution } from "@workspace/db";

type Tone = "neutral" | "success" | "warning" | "danger";

// Anchor the monotonic clock to one wall-clock timestamp. Production elapsed
// times remain stable if the system clock changes while an upstream call waits.
export function startTimeline(now?: () => Date) {
  const startedAt = now ? now() : new Date();
  const start = performance.now();
  const events: Execution["timeline"] = [];
  let elapsedMs = 0;

  function record(label: string, tone: Tone = "neutral") {
    const elapsed = now ? now().getTime() - startedAt.getTime() : performance.now() - start;
    elapsedMs = Math.max(elapsedMs, Math.round(elapsed));
    const timestamp = new Date(startedAt.getTime() + elapsedMs).toISOString();
    events.push({ label, tone, timestamp, elapsedMs });
    return elapsedMs;
  }

  events.push({ label: "Request received", tone: "neutral", timestamp: startedAt.toISOString(), elapsedMs });
  return { startedAt, events, record };
}
