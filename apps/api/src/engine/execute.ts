import { upstreamFailure } from "../lib/proxy-response.js";
import { redactBody, redactUrl } from "../lib/redaction.js";
import type { Execution, ExecutionConfigSnapshot, NewExecution, Simulation } from "@workspace/db";
import { deriveResponseBody, decideFailure } from "./decide.js";
import { evaluateConditions } from "./matchConditions.js";
import { workflowStepAt } from "./recovery.js";
import { startTimeline } from "./timeline.js";
import { upstreamResponseHeaders } from "../lib/proxy-headers.js";
import { generateSeed } from "./prng.js";
import { buildUpstreamUrl, capStoredBody, createSafeFetch, readCappedBody, redactExecutionData } from "../lib/target-url.js";
import { toFailureType, toHttpMethod, type FailureType, type HttpMethod, type RequestOverrides, type RunOverrides } from "./types.js";

export type ExecutionInsert = NewExecution;

export type EngineDatabase = {
  /** Save the execution and increment its simulation totals atomically. */
  persistExecution: (values: ExecutionInsert) => Promise<Execution>;
};

export type EngineDependencies = {
  db: EngineDatabase;
  fetch?: typeof fetch;
  sleep?: (milliseconds: number) => Promise<void>;
  now?: () => Date;
  createSeed?: () => number;
};

const defaultDependencies = {
  fetch: createSafeFetch(),
  sleep: (milliseconds: number) => new Promise<void>((resolve) => setTimeout(resolve, milliseconds)),
  createSeed: generateSeed,
};

export function buildUrl(targetUrl: string, query: Record<string, string>, requestPath = "/"): string {
  return buildUpstreamUrl(targetUrl, requestPath, query);
}

type ExecutionOptions = {
  integrationCredentialId?: number;
  clientRetry?: NonNullable<ExecutionConfigSnapshot["evaluation"]>["clientRetry"];
  preserveRawResponseHeaders?: boolean;
  offlineReplay?: {
    checks?: Record<string, boolean>;
    upstream?: Pick<Execution, "status" | "simulatedStatus" | "responseBody" | "responseHeaders">;
  };
};

function storedBody(value: string | null | undefined) {
  return capStoredBody(redactBody(value));
}

function createConfigSnapshot(
  simulation: Simulation,
  overrides: RunOverrides,
  request: RequestOverrides,
): ExecutionConfigSnapshot {
  return {
    simulation: {
      targetUrl: simulation.targetUrl,
      method: simulation.method,
      headers: simulation.headers,
      queryParams: simulation.queryParams,
      requestBody: storedBody(simulation.requestBody),
      failureType: simulation.failureType,
      statusCode: simulation.statusCode,
      responseBody: storedBody(simulation.responseBody),
      latencyMs: simulation.latencyMs,
      timeoutMs: simulation.timeoutMs,
      probability: simulation.probability,
      conditions: simulation.conditions,
      workflow: simulation.workflow,
      enabled: simulation.enabled,
      forwardRequest: simulation.forwardRequest,
      forwardTimeoutMs: simulation.forwardTimeoutMs,
      preserveHeaders: simulation.preserveHeaders,
    },
    overrides: {
      workflowAttempt: overrides.workflowAttempt,
      failureType: overrides.failureType,
      statusCode: overrides.statusCode,
      latencyMs: overrides.latencyMs,
      responseBody: overrides.responseBody === undefined ? undefined : storedBody(overrides.responseBody) ?? undefined,
      workflow: overrides.workflow,
    },
    request: { ...request, requestBody: request.requestBody === undefined ? undefined : storedBody(request.requestBody) },
  };
}

export function createSimulationExecutor(dependencies: EngineDependencies) {
  const engine = { ...defaultDependencies, ...dependencies };

  return async function executeSimulation(
    simulation: Simulation,
    overrides: RunOverrides = {},
    requestOverrides: RequestOverrides = {},
    options: ExecutionOptions = {},
  ) {
    const { startedAt, events, record } = startTimeline(engine.now);
    const seed = overrides.seed ?? engine.createSeed();
    const configSnapshot = createConfigSnapshot(simulation, overrides, requestOverrides);
    const method: HttpMethod = requestOverrides.method ?? toHttpMethod(simulation.method);
    const requestHeaders = requestOverrides.headers ?? simulation.headers;
    const requestQuery = requestOverrides.queryParams ?? simulation.queryParams;
    const requestBody = requestOverrides.requestBody === undefined ? simulation.requestBody : requestOverrides.requestBody;
    const effectiveTargetUrl = buildUpstreamUrl(
      requestOverrides.targetUrl ?? simulation.targetUrl,
      requestOverrides.pathSuffix ?? "/",
      {},
    );
    const request = { method, headers: requestHeaders, queryParams: requestQuery, requestBody };
    const checks = options.offlineReplay?.checks ?? evaluateConditions(simulation.conditions, request, effectiveTargetUrl);
    const conditionsMatch = Object.values(checks).every(Boolean);
    record(conditionsMatch ? "Request conditions matched" : "Request conditions did not match", conditionsMatch ? "success" : "warning");
    // JSONB may reorder keys between the original execution and replay.
    for (const name of Object.keys(checks).sort()) {
      const passed = checks[name];
      record(`${name} condition ${passed ? "matched" : "did not match"}`, passed ? "success" : "warning");
    }

    // Recovery supplies its own step. A one-off rule replaces the saved
    // workflow for this execution without modifying the simulation.
    const workflow = overrides.workflow ?? (overrides.failureType === undefined ? simulation.workflow : []);
    const step = workflowStepAt(workflow ?? [], overrides.workflowAttempt ?? 1);
    if (overrides.workflowAttempt !== undefined) record(`Saved workflow attempt ${overrides.workflowAttempt}`);
    const eligible = Boolean(overrides.workflow && step) || (simulation.enabled && conditionsMatch);
    const configuredFailure = step ? toFailureType(step.failureType) : overrides.failureType ?? toFailureType(simulation.failureType);
    const probability = !eligible || configuredFailure === "none" ? 0 : step ? 100 : simulation.probability;
    const explicitStatus = overrides.statusCode ?? step?.statusCode;
    const decision = decideFailure(configuredFailure, probability, seed, explicitStatus ?? simulation.statusCode);
    const failureType = decision.failureType;
    record(`Injection probability ${probability}%`);
    record(decision.injected ? "Failure injected" : "No failure injected", decision.injected ? "danger" : "neutral");
    const isTimeout = failureType === "timeout";
    const isFailure = failureType !== "none" && failureType !== "latency";
    const configuredLatency = eligible && (decision.injected || configuredFailure === "none")
      ? Math.max(0, overrides.latencyMs ?? step?.latencyMs ?? simulation.latencyMs ?? 0)
      : 0;
    const responseBody = deriveResponseBody(failureType, simulation.responseBody, overrides.responseBody);
    let responseHeaders: Record<string, string | string[]> = { "content-type": "application/json" };
    let status: "success" | "failure" | "timeout" = isTimeout ? "timeout" : isFailure ? "failure" : "success";
    let finalStatus = decision.injected ? explicitStatus ?? decision.statusCode : null;
    let finalBody = responseBody;
    let usedUpstreamResult = false;

    if (failureType === "connection_failure") {
      finalStatus = null;
      finalBody = null;
    } else if (failureType === "timeout") {
      finalStatus = null;
      finalBody = null;
      await engine.sleep(Math.max(0, simulation.timeoutMs ?? 0));
    } else if (failureType === "duplicate_response") {
      // HTTP permits one response per request, so model a duplicate write as one diagnostic 502.
      finalStatus = 502;
      finalBody = JSON.stringify({
        error: "duplicate_response",
        message: "The simulator detected an attempted duplicate response.",
        attemptedStatus: decision.statusCode ?? 200,
      });
      responseHeaders["x-faultline-duplicate-response"] = "true";
      status = "failure";
    } else {
      if (configuredLatency > 0) {
        await engine.sleep(configuredLatency);
        record("Simulated delay completed");
      }

      const canForward = failureType === "none" || failureType === "latency";
      const shouldForward = !options.offlineReplay && simulation.forwardRequest;
      const recorded = options.offlineReplay?.upstream;
      if (canForward && recorded) {
        usedUpstreamResult = true;
        status = recorded.status === "success" || recorded.status === "timeout" ? recorded.status : "failure";
        finalStatus = recorded.simulatedStatus;
        finalBody = recorded.responseBody;
        responseHeaders = recorded.responseHeaders;
        record("Recorded upstream result reused offline");
      } else if (canForward && shouldForward) {
        usedUpstreamResult = true;
        record("Upstream request started");
        const controller = new AbortController();
        const forwardTimeoutMs = simulation.forwardTimeoutMs ?? 10000;
        const timer = forwardTimeoutMs > 0
          ? setTimeout(() => controller.abort(), forwardTimeoutMs)
          : undefined;
        try {
          const upstream = await engine.fetch(buildUrl(effectiveTargetUrl, requestQuery, requestOverrides.pathSuffix ?? "/"), {
            method,
            headers: requestHeaders,
            body: ["GET", "HEAD"].includes(method) ? undefined : requestBody ?? undefined,
            signal: controller.signal,
          });
          finalStatus = upstream.status;
          const upstreamBody = await readCappedBody(upstream);
          finalBody = upstreamBody.body;
          responseHeaders = upstreamResponseHeaders(upstream.headers, simulation.preserveHeaders);
          if (upstreamBody.truncated) responseHeaders["x-simulator-truncated"] = "true";
          status = upstream.ok ? "success" : "failure";
          record(`Upstream responded with HTTP ${upstream.status}`, upstream.ok ? "success" : "warning");
        } catch (error) {
          status = controller.signal.aborted || (error instanceof Error && error.name === "AbortError") ? "timeout" : "failure";
          const gateway = upstreamFailure(status === "timeout");
          record("Upstream request failed", "danger");
          record(`Gateway returned HTTP ${gateway.status}`, "danger");
          finalStatus = gateway.status;
          finalBody = gateway.body;
        } finally {
          if (timer) clearTimeout(timer);
        }
      } else if (canForward) {
        record("Simulated response generated");
        finalStatus = 200;
        finalBody = null;
      }
    }
    // HTTP forbids a payload on these responses, even with a custom body.
    if (finalStatus === 204 || finalStatus === 205 || finalStatus === 304) finalBody = null;
    if (!usedUpstreamResult) record("Upstream not called");
    configSnapshot.evaluation = { checks, usedUpstreamResult };
    if (options.integrationCredentialId !== undefined) {
      configSnapshot.evaluation.integrationCredentialId = options.integrationCredentialId;
      if (options.clientRetry) configSnapshot.evaluation.clientRetry = options.clientRetry;
    }
    if (status === "timeout") record("Execution timed out", "warning");
    else if (status === "failure") record("Execution failed", "danger");
    else record("Execution succeeded", "success");
    const actualLatencyMs = record("Request completed");

    const proxyResponseHeaders = { ...responseHeaders, "x-simulator-rule": failureType };
    const execution = await engine.db.persistExecution({
      ownerId: simulation.ownerId,
      teamId: simulation.teamId,
      simulationId: simulation.id,
      seed,
      configSnapshot: redactExecutionData(configSnapshot),
      method,
      url: redactUrl(buildUrl(effectiveTargetUrl, requestQuery, requestOverrides.pathSuffix ?? "/")),
      requestHeaders: redactExecutionData(requestHeaders),
      requestQuery: redactExecutionData(requestQuery),
      requestBody: storedBody(requestBody),
      failureType,
      simulatedStatus: finalStatus,
      responseHeaders: redactExecutionData(proxyResponseHeaders),
      responseBody: storedBody(finalBody),
      actualLatencyMs,
      status,
      source: requestOverrides.source ?? "dashboard",
      tokenAuthenticated: requestOverrides.tokenAuthenticated ?? false,
      requestIp: requestOverrides.requestIp ?? null,
      timeline: events,
      createdAt: startedAt,
    });
    return options.preserveRawResponseHeaders
      ? { ...execution, proxyResponseHeaders, proxyResponseBody: finalBody }
      : execution;
  };
}

export type { FailureType, HttpMethod, RequestOverrides, RunOverrides } from "./types.js";
