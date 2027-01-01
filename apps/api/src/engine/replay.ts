import type { Execution, Simulation } from "@workspace/db";
import type { createSimulationExecutor } from "./execute.js";
import { toFailureType, toHttpMethod, type RequestOverrides, type RunOverrides } from "./types.js";

export type SimulationExecutor = ReturnType<typeof createSimulationExecutor>;

// Pre-existing traces have no structured decision metadata. Prefer their
// recorded aggregate result over rechecking credentials after redaction.
function legacyChecks(execution: Execution) {
  const condition = execution.timeline.find(({ label }) =>
    label === "Request conditions matched" || label === "Request conditions did not match");
  return condition ? { "Original request": condition.label === "Request conditions matched" } : undefined;
}

export function reproduceExecution(
  execution: Execution,
  currentSimulation: Simulation,
  overrides: RunOverrides,
  execute: SimulationExecutor,
) {
  if (execution.seed === null || execution.configSnapshot === null) {
    throw new Error("This execution predates deterministic replay. Select reexecute mode instead.");
  }

  const snapshot = execution.configSnapshot;
  const simulation: Simulation = { ...currentSimulation, ...snapshot.simulation };
  const savedWorkflow = snapshot.overrides.workflow?.map(({ failureType, ...step }) => ({
    ...step,
    failureType: toFailureType(failureType),
  }));
  const savedOverrides: RunOverrides = {
    ...snapshot.overrides,
    failureType: snapshot.overrides.failureType ? toFailureType(snapshot.overrides.failureType) : undefined,
    workflow: savedWorkflow,
  };
  const request: RequestOverrides = {
    ...snapshot.request,
    // A replay is a dashboard action even when its source was an external client.
    source: "dashboard",
    tokenAuthenticated: false,
    requestIp: null,
    // Older snapshots wrote null for inherited bodies. The execution stored
    // the effective value, including an explicitly empty request.
    requestBody: execution.requestBody,
    method: snapshot.request.method ? toHttpMethod(snapshot.request.method) : undefined,
  };

  const usedUpstream = snapshot.evaluation?.usedUpstreamResult ?? execution.timeline.some(event =>
    event.label.startsWith("Upstream responded with HTTP ") || event.label === "Upstream request failed");

  return execute(
    simulation,
    { ...savedOverrides, ...overrides, seed: execution.seed },
    request,
    {
      offlineReplay: {
        checks: snapshot.evaluation?.checks ?? legacyChecks(execution),
        upstream: usedUpstream ? execution : undefined,
      },
    },
  );
}
