import type { Execution } from "@workspace/db";
import { CompareExecutionsResponse } from "@workspace/api-zod";

export function compareExecutions(original: Execution, replay: Execution) {
  // Compare the order and meaning of trace events. Timing is a separate metric.
  const timelineChanged = original.timeline.length !== replay.timeline.length ||
    original.timeline.some(({ label, tone }, index) => {
      const event = replay.timeline[index];
      return label !== event.label || tone !== event.tone;
    });

  // The public contract excludes private configuration snapshots and request IPs.
  return CompareExecutionsResponse.parse({
    original,
    replay,
    differences: {
      status: original.status !== replay.status || original.simulatedStatus !== replay.simulatedStatus,
      latencyMs: replay.actualLatencyMs - original.actualLatencyMs,
      failureType: original.failureType !== replay.failureType,
      response: original.responseBody !== replay.responseBody,
      timeline: timelineChanged,
    },
  });
}
