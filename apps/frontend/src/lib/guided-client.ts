import type { ClientRetryReport, Simulation, SimulationInput } from '@workspace/api-client-react';
import { requestUrl } from './client-connection.ts';

export const guidedScenario = {
  name: 'Orders · client retries', method: 'GET', targetUrl: 'https://orders.invalid',
  dashboardRequestPath: '/orders', failureType: 'http_503', statusCode: 503,
  probability: 100, enabled: true, forwardRequest: false, teamId: null,
  workflow: [{ failureType: 'http_503', attempts: 2 }, { failureType: 'none', attempts: 1 }],
} satisfies SimulationInput;

export const guidedLimits = { maxRetries: 2, minGapMs: 250 };

export function supportsGuide(sim: Pick<Simulation, 'enabled' | 'method' | 'forwardRequest' | 'dashboardRequestPath' | 'workflow' | 'conditions' | 'targetUrl'>) {
  const [fault, clean, extra] = sim.workflow ?? [];
  return sim.enabled && sim.method === 'GET' && !sim.forwardRequest &&
    sim.targetUrl === guidedScenario.targetUrl && sim.dashboardRequestPath === guidedScenario.dashboardRequestPath &&
    !Object.keys(sim.conditions ?? {}).length && !extra &&
    fault?.failureType === 'http_503' && (fault.statusCode ?? 503) === 503 && fault.attempts === 2 &&
    clean?.failureType === 'none' && (clean.attempts ?? 1) === 1;
}

export function guidedScript(base: string, runId: string) {
  const url = requestUrl(base, guidedScenario.dashboardRequestPath);
  if (!url) return null;
  return `const token = process.env.FAULTLINE_TOKEN;
if (!token) throw new Error("Set FAULTLINE_TOKEN first");
const runId = ${JSON.stringify(runId)};
console.log("Run ID", runId);
for (let attempt = 1; attempt <= ${guidedLimits.maxRetries + 1}; attempt++) {
  const response = await fetch(${JSON.stringify(url)}, {
    redirect: "manual",
    signal: AbortSignal.timeout(30000),
    headers: {
      "X-Faultline-Token": token,
      "X-Faultline-Run-Id": runId,
      "X-Faultline-Attempt": String(attempt),
    },
  });
  const id = response.headers.get("X-Faultline-Execution-Id");
  console.log("Attempt", attempt, "HTTP", response.status, "Execution", id);
  await response.body?.cancel();
  if (!id) throw new Error("Missing execution ID. Check your token and proxy.");
  if (response.status !== 503 || attempt === ${guidedLimits.maxRetries + 1}) break;
  await new Promise(resolve => setTimeout(resolve, ${guidedLimits.minGapMs} * attempt));
}`;
}

// Keep the sample's expected sequence separate from a live recovery verdict.
export function matchesGuide(report: ClientRetryReport) {
  return report.verdict === 'inconclusive' && report.attempts.length === 3 &&
    report.attempts.every((row, index) =>
      row.attempt === index + 1 && !row.upstream &&
      row.status === (index === 2 ? 'success' : 'failure') &&
      row.httpStatus === (index === 2 ? 200 : 503) &&
      (index === 0 || (row.gapMs !== null && row.gapMs >= guidedLimits.minGapMs)));
}
