import { describe, expect, it } from "vitest";
import { ListExecutionsResponse, RunSimulationResponse } from "@workspace/api-zod";
import type { Execution, Simulation } from "@workspace/db";
import { compareExecutions } from "./compare.js";
import { decideFailure } from "./decide.js";
import { createSimulationExecutor, type EngineDatabase } from "./execute.js";
import { legacySeededRandom } from "./legacySeededRandom.test-helper.js";
import { deriveSeed, mulberry32 } from "./prng.js";
import { isHttpMethod } from "./types.js";
import { reproduceExecution } from "./replay.js";
import { proxyHeaders } from "../lib/proxy-headers.js";
import { createSafeFetch, MAX_UPSTREAM_BODY_BYTES } from "../lib/target-url.js";

// At p=50%, 1,000 trials have a 1.58pp standard error; a 5pp bound is about 3.2 standard errors.
const INJECTION_RATE_TOLERANCE = 0.05;
const EXECUTIONS_PER_RATE = 1000;

function injectionCount(id: number, probability: number, useNewEngine: boolean): number {
  return Array.from({ length: EXECUTIONS_PER_RATE }, (_, iteration) => {
    const random = useNewEngine
      ? mulberry32(deriveSeed(id, iteration))()
      : legacySeededRandom(id)();
    return random * 100 < probability ? 1 : 0;
  }).reduce((total, injected) => total + injected, 0);
}

function fixtureSimulation(id: number): Simulation {
  const now = new Date("2026-01-01T00:00:00.000Z");
  return {
    id,
    ownerId: "00000000-0000-4000-8000-000000000001",
    teamId: null,
    name: `scenario-${id}`,
    description: null,
    targetUrl: "https://upstream.example.test/resource",
    dashboardRequestPath: null,
    method: "POST",
    headers: {},
    queryParams: {},
    requestBody: null,
    failureType: "http_503",
    statusCode: 503,
    responseBody: '{"error":"frozen"}',
    latencyMs: 0,
    timeoutMs: 5000,
    probability: 100,
    conditions: {},
    workflow: [],
    forwardRequest: true,
    forwardTimeoutMs: 10000,
    preserveHeaders: true,
    executionToken: null,
    allowedOrigins: [],
    enabled: true,
    requestCount: 0,
    failedCount: 0,
    successCount: 0,
    lastExecutedAt: null,
    createdAt: now,
    updatedAt: now,
  };
}

function fakeDatabase() {
  let nextId = 1;
  const db: EngineDatabase = {
    async persistExecution(values) {
      const execution: Execution = {
        id: nextId++,
        ownerId: values.ownerId,
        teamId: values.teamId ?? null,
        simulationId: values.simulationId,
        seed: values.seed ?? null,
        configSnapshot: values.configSnapshot ?? null,
        method: values.method,
        url: values.url,
        requestHeaders: values.requestHeaders ?? {},
        requestQuery: values.requestQuery ?? {},
        requestBody: values.requestBody ?? null,
        source: values.source ?? "dashboard",
        tokenAuthenticated: values.tokenAuthenticated ?? false,
        requestIp: values.requestIp ?? null,
        failureType: values.failureType,
        simulatedStatus: values.simulatedStatus ?? null,
        responseHeaders: values.responseHeaders ?? {},
        responseBody: values.responseBody ?? null,
        actualLatencyMs: values.actualLatencyMs ?? 0,
        status: values.status,
        timeline: values.timeline ?? [],
        createdAt: values.createdAt ?? new Date("2026-01-01T00:00:00.000Z"),
      };
      return execution;
    },
  };
  return db;
}

describe("deterministic execution engine", () => {
  it.each(["dashboard", "external"] as const)("preserves the %s source in execution responses", async (source) => {
    const execute = createSimulationExecutor({ db: fakeDatabase() });
    const execution = await execute(fixtureSimulation(100), {}, { source });
    expect(RunSimulationResponse.parse(execution).source).toBe(source);
    expect(ListExecutionsResponse.parse([execution])[0].source).toBe(source);
  });

  it("forwards a captured dashboard request when forwarding is enabled with its authentication and payload", async () => {
    let forwardedUrl = "";
    let forwardedInit: RequestInit | undefined;
    const execute = createSimulationExecutor({
      db: fakeDatabase(),
      fetch: async (input, init) => {
        forwardedUrl = String(input);
        forwardedInit = init;
        return new Response('[{"id":1}]', { status: 200, headers: { "content-type": "application/json" } });
      },
      createSeed: () => 7,
    });
    const result = await execute({ ...fixtureSimulation(101), failureType: "none", forwardRequest: true }, {}, {
      method: "POST",
      pathSuffix: "/api/task/send/alltask",
      queryParams: { include: "open" },
      headers: { cookie: "session=secret", "content-type": "application/json" },
      requestBody: '{"task":"saved"}',
      source: "dashboard",
    });

    expect(forwardedUrl).toContain("/api/task/send/alltask");
    expect(forwardedUrl).toContain("include=open");
    expect(forwardedInit?.method).toBe("POST");
    expect(new Headers(forwardedInit?.headers).get("cookie")).toBe("session=secret");
    expect(forwardedInit?.body).toBe('{"task":"saved"}');
    expect(result.simulatedStatus).toBe(200);
    expect(JSON.stringify(result.requestHeaders)).not.toContain("session=secret");
  });

  it("keeps simulation failure injection authoritative and short-circuits upstream", async () => {
    let upstreamCalls = 0;
    const execute = createSimulationExecutor({
      db: fakeDatabase(),
      fetch: async () => { upstreamCalls += 1; return new Response("unexpected"); },
      createSeed: () => 7,
    });
    const result = await execute({ ...fixtureSimulation(102), failureType: "http_400", statusCode: 400 }, {}, {
      method: "GET", pathSuffix: "/api/task/send/alltask", headers: { cookie: "session=secret" }, source: "dashboard",
    });

    expect(result.failureType).toBe("http_400");
    expect(result.simulatedStatus).toBe(400);
    expect(upstreamCalls).toBe(0);
  });

  it("rejects unsupported methods instead of converting them to writes", () => {
    expect(isHttpMethod("HEAD")).toBe(false);
    expect(isHttpMethod("GET")).toBe(true);
  });

  it("does not resolve target hosts when forwarding is disabled", async () => {
    let resolutions = 0;
    const fetch = createSafeFetch({
      resolver: async () => {
        resolutions += 1;
        return [{ address: "8.8.8.8", family: 4 }];
      },
      fetch: async () => new Response("upstream"),
      allowPrivate: false,
    });
    const execute = createSimulationExecutor({
      db: fakeDatabase(),
      fetch,
      createSeed: () => 7,
    });

    await execute({ ...fixtureSimulation(1), failureType: "none", forwardRequest: false });

    expect(resolutions).toBe(0);
  });

  it("documents the old simulation-id seed bug", () => {
    expect(injectionCount(1, 30, false)).toBe(1000);
    expect(injectionCount(1, 20, false)).toBe(0);
  });

  it("keeps the new engine rate within five percentage points and prints a before/after table", () => {
    const ids = [1, 100, 1000];
    const probabilities = [10, 30, 50, 75];
    const rows = ["id probability old_rate new_rate"];

    for (const id of ids) {
      for (const probability of probabilities) {
        const oldRate = injectionCount(id, probability, false) / EXECUTIONS_PER_RATE;
        const newRate = injectionCount(id, probability, true) / EXECUTIONS_PER_RATE;
        rows.push(`${id} ${probability}% ${(oldRate * 100).toFixed(1)}% ${(newRate * 100).toFixed(1)}%`);
        expect(Math.abs(newRate - probability / 100)).toBeLessThanOrEqual(INJECTION_RATE_TOLERANCE);
      }
    }

    process.stdout.write(`\nBefore/after empirical injection rates (1,000 runs per cell; ±5pp tolerance):\n${rows.join("\n")}\n`);
  });

  it("never injects at zero percent and always injects at one hundred percent", () => {
    for (const seed of [0, 1, 100, 1000, 0xffffffff]) {
      expect(decideFailure("http_503", 0, seed).injected).toBe(false);
      expect(decideFailure("http_503", 100, seed).injected).toBe(true);
    }
  });

  it("repeats the same random sequence for one seed and changes it for another", () => {
    const sequence = (seed: number) => {
      const random = mulberry32(seed);
      return Array.from({ length: 8 }, () => random());
    };

    expect(sequence(123)).toEqual(sequence(123));
    expect(sequence(123)).not.toEqual(sequence(124));
  });

  it("redacts persisted headers and snapshots while retaining raw proxy response headers", async () => {
    let outgoingHeaders: Record<string, string> = {};
    const execute = createSimulationExecutor({
      db: fakeDatabase(),
      fetch: async (_input, init) => {
        outgoingHeaders = Object.fromEntries(new Headers(init?.headers).entries());
        return new Response("upstream", {
          status: 200,
          headers: {
            "set-cookie": "session=response-secret",
            "x-faultline-debug": "internal-secret",
            "content-type": "application/json",
          },
        });
      },
      sleep: async () => {},
      createSeed: () => 456,
    });
    const simulation: Simulation = {
      ...fixtureSimulation(102),
      failureType: "none",
      headers: {
        authorization: "Bearer config-secret",
        cookie: "session=config-secret",
        "x-faultline-key": "internal-secret",
      },
    };
    const execution = await execute(
      simulation,
      {},
      {
        source: "external",
        headers: proxyHeaders(simulation.headers, {
          authorization: "Bearer caller-secret",
          cookie: "session=caller-secret",
          "x-faultline-token": "caller-token",
          accept: "application/json",
        }),
      },
      { preserveRawResponseHeaders: true },
    );

    expect(outgoingHeaders.authorization).toBe("Bearer caller-secret");
    expect(outgoingHeaders.cookie).toBe("session=caller-secret");
    expect(outgoingHeaders["x-faultline-key"]).toBe("internal-secret");
    expect(outgoingHeaders["x-faultline-token"]).toBeUndefined();
    expect(execution.requestHeaders).toMatchObject({
      authorization: "[REDACTED]",
      cookie: "[REDACTED]",
      accept: "application/json",
    });
    expect(execution.requestHeaders).not.toHaveProperty("x-faultline-token");
    expect(execution.responseHeaders).toMatchObject({
      "set-cookie": "[REDACTED]",
      "x-faultline-debug": "[REDACTED]",
    });
    expect(execution.configSnapshot?.simulation.headers).toMatchObject({
      authorization: "[REDACTED]",
      cookie: "[REDACTED]",
      "x-faultline-key": "[REDACTED]",
    });
    expect(execution.configSnapshot?.request.headers).toMatchObject({
      authorization: "[REDACTED]",
      cookie: "[REDACTED]",
    });
    expect(execution.configSnapshot?.request.headers).not.toHaveProperty("x-faultline-token");
    const rawProxyResponseHeaders = (execution as typeof execution & {
      proxyResponseHeaders?: Record<string, string | string[]>;
    }).proxyResponseHeaders;
    expect(rawProxyResponseHeaders?.["set-cookie"]).toEqual(["session=response-secret"]);
  });

  it("forwards cookies on GET and POST and passes upstream status and response through", async () => {
    const calls: Array<{ method?: string; cookie: string | null; body?: string }> = [];
    const execute = createSimulationExecutor({
      db: fakeDatabase(),
      fetch: async (_input, init) => {
        const headers = new Headers(init?.headers);
        calls.push({
          method: init?.method,
          cookie: headers.get("cookie"),
          body: typeof init?.body === "string" ? init.body : undefined,
        });
        return new Response(`upstream-${init?.method}`, { status: 201 });
      },
      sleep: async () => {},
      createSeed: () => 456,
    });
    const simulation: Simulation = { ...fixtureSimulation(104), failureType: "none" };
    const incomingHeaders = proxyHeaders(null, {
      cookie: ["accessToken=abc", "refreshToken=xyz"],
      authorization: "Bearer configured-by-caller",
      "x-custom-header": "retained-by-config-only",
    });

    const getExecution = await execute(simulation, {}, {
      method: "GET",
      source: "external",
      headers: incomingHeaders,
    });
    const postExecution = await execute(simulation, {}, {
      method: "POST",
      source: "external",
      headers: incomingHeaders,
      requestBody: '{"task":"new"}',
    });

    expect(calls).toEqual([
      { method: "GET", cookie: "accessToken=abc; refreshToken=xyz", body: undefined },
      { method: "POST", cookie: "accessToken=abc; refreshToken=xyz", body: '{"task":"new"}' },
    ]);
    expect(getExecution.simulatedStatus).toBe(201);
    expect(getExecution.responseBody).toBe("upstream-GET");
    expect(postExecution.simulatedStatus).toBe(201);
    expect(postExecution.responseBody).toBe("upstream-POST");
    expect(getExecution.requestHeaders.cookie).toBe("[REDACTED]");
  });

  it("replays one saved non-root request across injected failure and upstream recovery attempts", async () => {
    const calls: Array<{ url: string; method: string; cookie: string | null }> = [];
    const execute = createSimulationExecutor({
      db: fakeDatabase(),
      fetch: async (input, init) => {
        calls.push({
          url: String(input),
          method: String(init?.method),
          cookie: new Headers(init?.headers).get("cookie"),
        });
        return new Response('[{"id":1,"task":"Complete React frontend"},{"id":2,"task":"Connect Express backend"},{"id":3,"task":"Test Vercel proxy"}]', { status: 200 });
      },
      sleep: async () => {},
      createSeed: () => 123,
    });
    const simulation = {
      ...fixtureSimulation(108),
      targetUrl: "https://backend.example.com/",
      method: "GET",
      headers: { cookie: "session=saved-secret" },
      queryParams: { page: "3" },
      requestBody: null,
      failureType: "none",
      forwardRequest: true,
    } satisfies Simulation;
    const context = {
      method: "GET" as const,
      pathSuffix: "api/task/send/alltask/",
      targetUrl: "https://backend.example.com/",
      headers: { cookie: "session=incoming-secret" },
      queryParams: { page: "3", filter: "ready" },
      source: "external" as const,
      tokenAuthenticated: true,
      requestIp: "192.0.2.15",
    };
    const first = await execute(simulation, {
      failureType: "http_400",
      statusCode: 400,
      workflow: [{ failureType: "http_400", attempts: 1 }],
      seed: 1,
    }, context);
    const second = await execute(simulation, {
      failureType: "none",
      workflow: [{ failureType: "none", attempts: 1 }],
      seed: 2,
    }, context);

    expect(first.simulatedStatus).toBe(400);
    expect(first.failureType).toBe("http_400");
    expect(first.responseHeaders["x-simulator-rule"]).toBe("http_400");
    expect(first.status).toBe("failure");
    expect(second.simulatedStatus).toBe(200);
    expect(second.responseHeaders["x-simulator-rule"]).toBe("none");
    expect(second.status).toBe("success");
    expect(calls).toEqual([{
      url: "https://backend.example.com/api/task/send/alltask?page=3&filter=ready",
      method: "GET",
      cookie: "session=incoming-secret",
    }]);
    expect(first.url).toBe("https://backend.example.com/api/task/send/alltask?page=3&filter=ready");
    expect(second.url).toBe(first.url);
    expect(first.method).toBe("GET");
    expect(second.method).toBe(first.method);
    expect(first.requestHeaders.cookie).toBe("[REDACTED]");
    expect(second.requestHeaders.cookie).toBe("[REDACTED]");
    expect(first.requestQuery).toEqual(second.requestQuery);
    expect(first.timeline.map(({ label }) => label)).toEqual(expect.arrayContaining([
      "Request conditions matched",
      "Failure injected",
      "Upstream not called",
      "Execution failed",
    ]));
    expect(second.responseBody).toContain('"Complete React frontend"');
    expect(second.timeline.map(({ label }) => label)).toEqual(expect.arrayContaining([
      "Request conditions matched",
      "No failure injected",
      "Upstream responded with HTTP 200",
      "Execution succeeded",
    ]));
  });

  it("does not append an API path twice when the target already ends with it", async () => {
    const requestedUrls: string[] = [];
    const execute = createSimulationExecutor({
      db: fakeDatabase(),
      fetch: async (input) => {
        requestedUrls.push(String(input));
        return new Response("[]", { status: 200 });
      },
      sleep: async () => {},
      createSeed: () => 456,
    });
    const simulation = { ...fixtureSimulation(109), forwardRequest: true } satisfies Simulation;

    const execution = await execute(simulation, {
      failureType: "none",
      workflow: [{ failureType: "none", attempts: 1 }],
    }, {
      method: "GET",
      targetUrl: "https://backend.example.com/api/task/send/alltask/",
      pathSuffix: "/api/task/send/alltask/",
      source: "external",
      headers: { cookie: "accessToken=valid-test-cookie" },
    });

    expect(requestedUrls).toEqual(["https://backend.example.com/api/task/send/alltask"]);
    expect(execution.url).toBe("https://backend.example.com/api/task/send/alltask");
  });

  it("does not abort a slow upstream request when forwarding timeout is zero", async () => {
    const execute = createSimulationExecutor({
      db: fakeDatabase(),
      fetch: async (_input, init) => new Promise<Response>((resolve, reject) => {
        const timer = setTimeout(() => resolve(new Response("slow upstream")), 1100);
        init?.signal?.addEventListener("abort", () => {
          clearTimeout(timer);
          reject(new DOMException("Aborted", "AbortError"));
        }, { once: true });
      }),
      sleep: async () => {},
      createSeed: () => 456,
    });
    const execution = await execute({
      ...fixtureSimulation(105),
      failureType: "none",
      forwardTimeoutMs: 0,
    }, {}, { source: "external" });

    expect(execution.status).toBe("success");
    expect(execution.simulatedStatus).toBe(200);
    expect(execution.responseBody).toBe("slow upstream");
  });

  it("still aborts upstream requests when a positive forwarding timeout is configured", async () => {
    const execute = createSimulationExecutor({
      db: fakeDatabase(),
      fetch: async (_input, init) => new Promise<Response>((resolve, reject) => {
        const timer = setTimeout(() => resolve(new Response("too late")), 100);
        init?.signal?.addEventListener("abort", () => {
          clearTimeout(timer);
          reject(new DOMException("Aborted", "AbortError"));
        }, { once: true });
      }),
      sleep: async () => {},
      createSeed: () => 456,
    });
    const execution = await execute({
      ...fixtureSimulation(106),
      failureType: "none",
      forwardTimeoutMs: 10,
    }, {}, { source: "external" });

    expect(execution.status).toBe("timeout");
    expect(execution.failureType).toBe("none");
    expect(execution.simulatedStatus).toBe(504);
    expect(execution.responseBody).toBe('{"error":"upstream_timeout"}');
  });

  it("caps upstream response bytes and persists a truncation marker", async () => {
    const body = new Uint8Array(MAX_UPSTREAM_BODY_BYTES + 8).fill(97);
    const execute = createSimulationExecutor({
      db: fakeDatabase(),
      fetch: async () => new Response(body),
      sleep: async () => {},
      createSeed: () => 456,
    });
    const simulation: Simulation = { ...fixtureSimulation(103), failureType: "none" };
    const execution = await execute(simulation);

    expect(new TextEncoder().encode(execution.responseBody ?? "").byteLength).toBe(MAX_UPSTREAM_BODY_BYTES);
    expect(execution.responseHeaders).toMatchObject({ "x-simulator-truncated": "true" });
  });

  it("reproduces the stored decision and response after live config changes without upstream calls", async () => {
    let upstreamCalls = 0;
    const fetch: typeof globalThis.fetch = async () => {
      upstreamCalls += 1;
      return new Response("upstream", { status: 200 });
    };
    const execute = createSimulationExecutor({
      db: fakeDatabase(),
      fetch,
      sleep: async () => {},
      now: () => new Date("2026-01-01T00:00:00.000Z"),
      createSeed: () => 456,
    });
    const original = await execute(fixtureSimulation(100), { seed: 987654321 });
    const changedSimulation: Simulation = {
      ...fixtureSimulation(100),
      failureType: "none",
      probability: 0,
      responseBody: "changed response",
    };
    const reproduced = await reproduceExecution(original, changedSimulation, {}, execute);

    expect(reproduced.seed).toBe(original.seed);
    expect(reproduced.failureType).toBe(original.failureType);
    expect(reproduced.responseBody).toBe(original.responseBody);
    expect(reproduced.simulatedStatus).toBe(original.simulatedStatus);
    expect(upstreamCalls).toBe(0);
  });
});

describe("measured execution and offline replay", () => {
  it("compares outcomes and event sequences separately from timing, excluding private columns", async () => {
    const execute = createSimulationExecutor({ db: fakeDatabase() });
    const run = await execute(fixtureSimulation(1), {}, { requestIp: "192.0.2.10" });
    const later = {
      ...run,
      actualLatencyMs: run.actualLatencyMs + 75,
      timeline: run.timeline.map(event => ({ ...event, timestamp: new Date(1000).toISOString(), elapsedMs: 75 })),
    };
    const result = compareExecutions(run, later);
    expect(result.differences).toMatchObject({ timeline: false, latencyMs: 75, status: false });
    expect(result.original).not.toHaveProperty("configSnapshot");
    expect(result.replay).not.toHaveProperty("requestIp");
    expect(compareExecutions(run, { ...later, simulatedStatus: 502, timeline: [] }).differences)
      .toMatchObject({ status: true, timeline: true });
  });

  it("keeps a failed condition failed when two different credentials redact to the same value", async () => {
    const simulation = {
      ...fixtureSimulation(1), forwardRequest: false,
      conditions: { headers: { authorization: "expected" }, method: "POST" },
    };
    const execute = createSimulationExecutor({ db: fakeDatabase() });
    const original = await execute(simulation, {}, { headers: { authorization: "different" } });
    const replay = await reproduceExecution(original, simulation, {}, execute);
    expect(original.simulatedStatus).toBe(200);
    expect(replay.simulatedStatus).toBe(200);
    expect(replay.timeline.map(event => event.label)).toContain("Headers condition did not match");
    expect(compareExecutions(original, replay).differences.timeline).toBe(false);
  });

  it("can replay a legacy upstream failure with redacted headers and no evaluation metadata", async () => {
    const simulation = {
      ...fixtureSimulation(1), conditions: { headers: { authorization: "expected" } },
    };
    let calls = 0;
    const execute = createSimulationExecutor({
      db: fakeDatabase(),
      fetch: async () => { calls++; return new Response("busy", { status: 502 }); },
    });
    const original = await execute(simulation, {}, { headers: { authorization: "different" } });
    delete original.configSnapshot!.evaluation;
    original.timeline = original.timeline.filter(event => [
      "Request conditions did not match", "Upstream responded with HTTP 502",
    ].includes(event.label));
    const replay = await reproduceExecution(original, simulation, {}, execute);
    expect(replay).toMatchObject({ simulatedStatus: 502, responseBody: "busy", failureType: "none" });
    expect(calls).toBe(1);
  });

  it("measures actual delay and upstream time separately, including timer overshoot", async () => {
    let elapsed = 0;
    const execute = createSimulationExecutor({
      db: fakeDatabase(),
      now: () => new Date(1_000 + elapsed),
      sleep: async (ms) => { elapsed += ms + 5; },
      fetch: async () => { elapsed += 40; return new Response("busy", { status: 503 }); },
    });
    const run = await execute({ ...fixtureSimulation(1), failureType: "latency", latencyMs: 120 });
    expect(run.actualLatencyMs).toBe(165);
    expect(run.timeline[0].timestamp).toBe(new Date(1_000).toISOString());
    expect(run.timeline.find(event => event.label === "Upstream request started")?.timestamp)
      .toBe(new Date(1_125).toISOString());
    expect(run.timeline.at(-1)?.timestamp).toBe(new Date(1_165).toISOString());
    expect(run.timeline.map(event => event.label)).toContain("Execution failed");
  });

  it("does not substitute the configured timeout for measured elapsed time", async () => {
    const execute = createSimulationExecutor({ db: fakeDatabase(), now: () => new Date(0), sleep: async () => {} });
    const run = await execute(fixtureSimulation(1), { failureType: "timeout" });
    expect(run.status).toBe("timeout");
    expect(run.actualLatencyMs).toBe(0);
    expect(run.timeline.every(event => event.timestamp === new Date(0).toISOString())).toBe(true);
  });

  it("skips injected delay when the rule misses", async () => {
    let slept = 0;
    const execute = createSimulationExecutor({ db: fakeDatabase(), sleep: async ms => { slept += ms; } });
    const simulation = { ...fixtureSimulation(1), latencyMs: 80, forwardRequest: false };
    await execute({ ...simulation, conditions: { path: "/other" } });
    await execute({ ...simulation, probability: 0 });
    await execute({ ...simulation, enabled: false });
    expect(slept).toBe(0);
  });

  it("preserves zero and explicit overrides over saved defaults and a saved workflow", async () => {
    const execute = createSimulationExecutor({ db: fakeDatabase(), sleep: async () => { throw Error("Unexpected delay"); } });
    const run = await execute({
      ...fixtureSimulation(1), workflow: [{ failureType: "http_500" }], latencyMs: 10,
    }, { failureType: "http_429", seed: 0, latencyMs: 0, responseBody: "", statusCode: 418 });
    expect(run).toMatchObject({ seed: 0, failureType: "http_429", simulatedStatus: 418, responseBody: "" });
  });

  it("reproduces a condition on an inherited request body after a JSON round trip", async () => {
    const simulation = { ...fixtureSimulation(1), conditions: { bodyContains: "item" }, requestBody: '{"item":1}' };
    const execute = createSimulationExecutor({ db: fakeDatabase(), fetch: async () => new Response() });
    const run = await execute(simulation, { seed: 0 });
    const copy = await reproduceExecution(JSON.parse(JSON.stringify(run)), { ...simulation, requestBody: null }, {}, execute);
    expect(copy).toMatchObject({ seed: 0, requestBody: simulation.requestBody, simulatedStatus: 503 });
    const empty = await execute(simulation, {}, { requestBody: null });
    expect((await reproduceExecution(empty, simulation, {}, execute)).requestBody).toBeNull();
  });

  it.each(["response", "timeout", "network"])("reuses the recorded upstream %s offline, including nested replay", async kind => {
    let calls = 0;
    const execute = createSimulationExecutor({
      db: fakeDatabase(),
      fetch: async () => {
        calls++;
        if (kind === "timeout") throw new DOMException("timeout", "AbortError");
        if (kind === "network") throw new Error("offline");
        return new Response("busy", { status: 503, headers: { "retry-after": "10" } });
      },
    });
    const simulation = { ...fixtureSimulation(1), failureType: "none" };
    const run = await execute(simulation);
    const replay = await reproduceExecution(run, simulation, {}, execute);
    const repeated = await reproduceExecution(replay, simulation, {}, execute);
    for (const copy of [replay, repeated]) {
      expect(copy).toMatchObject({
        status: run.status, simulatedStatus: run.simulatedStatus, responseBody: run.responseBody,
        responseHeaders: run.responseHeaders,
      });
      expect(copy.timeline.map(event => event.label)).toContain("Recorded upstream result reused offline");
    }
    expect(calls).toBe(1);
  });
});
