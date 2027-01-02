import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { gzipSync } from "node:zlib";
import express from "express";
import { eq } from "drizzle-orm";
import { CreateSimulationResponse, CreateRecoveryWorkflowResponse } from "@workspace/api-zod";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

const target = process.env.FAULTLINE_TEST_DATABASE_URL;

async function listen(server: Server) {
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

describe.skipIf(!target)("proxy and recovery over HTTP", () => {
  const ownerId = randomUUID();
  const origin = "https://client.example";
  const calls: string[] = [];
  const upstream = createServer((req, res) => {
    calls.push(req.url!);
    if (req.url === "/slow") return;
    res.writeHead(200, {
      "content-type": "application/json",
      "content-encoding": "gzip",
      "access-control-allow-origin": "*",
      "connection": "close, x-local",
      "x-local": "one-hop",
      "x-faultline-execution-id": "forged",
      "retry-after": "10",
      "set-cookie": ["first=test", "second=test"],
    });
    res.end(gzipSync(JSON.stringify({ live: true, hasToken: Boolean(req.headers["x-faultline-token"] || req.headers["x-faultline-attempt"] || req.headers["x-faultline-run-id"]) })));
  });
  const api = createServer();
  let database: typeof import("@workspace/db") | undefined;
  let base: string;
  let simulation: string;
  let headers: Record<string, string>;

  async function configure(values: Record<string, unknown>) {
    const response = await fetch(base + simulation, {
      method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify(values),
    });
    expect(response.status).toBe(200);
  }

  beforeAll(async () => {
    const url = new URL(target!);
    if (url.hostname !== "127.0.0.1" || url.pathname !== "/faultline_test") throw Error("Use a disposable local faultline_test database.");
    vi.stubEnv("DATABASE_URL", target);
    vi.stubEnv("NODE_ENV", "development");
    vi.stubEnv("ALLOW_PRIVATE_TARGETS", "true");
    vi.stubEnv("SUPABASE_JWT_SECRET", randomUUID());
    database = await import("@workspace/db");
    await database.db.insert(database.usersTable).values({ id: ownerId, email: ownerId + "@example.invalid" });
    const app = express();
    app.use(express.json());
    // Only the dashboard fixture has a session. The proxy must verify a real integration token.
    app.use((req, _res, next) => {
      if (!req.path.startsWith("/proxy/")) Object.assign(req, { userId: ownerId });
      next();
    });
    app.use((await import("./simulations.js")).default);
    api.on("request", app);
    base = await listen(api);
    const targetUrl = await listen(upstream);
    const create = await fetch(base + "/simulations", {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ name: "HTTP fixture", method: "GET", targetUrl, dashboardRequestPath: "/orders",
        allowedOrigins: [origin], failureType: "none", forwardRequest: false }),
    });
    expect(create.status).toBe(201);
    simulation = "/simulations/" + CreateSimulationResponse.parse(await create.json()).id;
    const issue = await fetch(base + simulation + "/integration/token", { method: "POST" });
    expect(issue.status).toBe(201);
    const issued = await issue.json() as { token: string };
    headers = { "x-faultline-token": issued.token };
  });

  afterAll(async () => {
    for (const server of [api, upstream]) {
      server.close();
      server.closeAllConnections();
    }
    try {
      if (database) await database.db.delete(database.usersTable).where(eq(database.usersTable.id, ownerId));
    } finally {
      await database?.pool.end();
      vi.unstubAllEnvs();
    }
  });

  it("rejects invalid integration IDs before querying PostgreSQL", async () => {
    for (const id of ["abc", "0", "-1", "2147483648"]) {
      const response = await fetch(base + "/simulations/" + id + "/integration");
      expect(response.status).toBe(400);
      expect(await response.json()).toMatchObject({ error: "invalid_simulation_id" });
    }
  });

  it("confirms only a persisted client request for the current token, even on an injected 503", async () => {
    const integration = base + simulation + "/integration";
    const status = async () => {
      const response = await fetch(integration);
      expect(response.status).toBe(200);
      expect(response.headers.get("cache-control")).toBe("no-store");
      return await response.json() as { lastRequest: { id: number } | null };
    };
    const proxy = base + "/proxy" + simulation + "/orders";
    await configure({ forwardRequest: false, failureType: "http_503" });
    expect((await fetch(integration + "/token", { method: "POST", headers: { "If-None-Match": "*" } })).status).toBe(412);
    const invalid = await fetch(proxy, { headers: { ...headers, "x-faultline-attempt": "0" } });
    expect(invalid.status).toBe(400);
    expect(invalid.headers.has("x-faultline-execution-id")).toBe(false);
    expect((await status()).lastRequest).toBeNull();
    const external = await fetch(proxy, { headers: { ...headers, origin } });
    expect(external.status).toBe(503);
    const id = Number(external.headers.get("x-faultline-execution-id"));
    expect(id).toBeGreaterThan(0);
    expect(external.headers.get("access-control-expose-headers")).toContain("x-faultline-execution-id");
    expect((await status()).lastRequest).toMatchObject({ id, method: "GET", status: "failure", simulatedStatus: 503 });
    for (const mode of ["reproduce", "reexecute"]) {
      const replay = await fetch(base + "/executions/" + id + "/replay", {
        method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ mode }),
      });
      expect(replay.status).toBe(201);
      const result = await replay.json() as { id: number; source: string };
      expect(result.source).toBe("dashboard");
      const { db, executionsTable } = database!;
      const [saved] = await db.select().from(executionsTable).where(eq(executionsTable.id, result.id));
      expect(saved.tokenAuthenticated).toBe(false);
      expect((await status()).lastRequest?.id).toBe(id);
    }
    const issued = await fetch(integration + "/token/regenerate", { method: "POST" });
    expect(issued.status).toBe(201);
    expect((await fetch(proxy, { headers })).status).toBe(401);
    expect((await status()).lastRequest).toBeNull();
    headers = { "x-faultline-token": (await issued.json() as { token: string }).token };
    await configure({ failureType: "none" });
  }, 10000);

  it("honors forwarding off even with a token, including the base endpoint", async () => {
    await configure({ forwardRequest: false, preserveHeaders: false, failureType: "none" });
    calls.length = 0;
    for (const path of ["/orders", "", "/"]) {
      const response = await fetch(base + "/proxy" + simulation + path, { headers });
      expect(response.status).toBe(200);
      expect(await response.text()).toBe("");
    }
    expect(calls).toEqual([]);
    const simulated = await fetch(base + simulation + "/recovery", {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ workflow: [{ failureType: "http_503" }, { failureType: "none" }] }),
    });
    expect(await simulated.json()).toMatchObject({ recovered: false, outcome: "simulated_success" });
    expect(calls).toEqual([]);
  });

  it("delivers decoded chunked responses with safe headers and independent cookies", async () => {
    await configure({ forwardRequest: true, preserveHeaders: true });
    const response = await fetch(base + "/proxy" + simulation + "/orders", { headers });
    expect(await response.json()).toEqual({ live: true, hasToken: false });
    expect(response.headers.get("x-faultline-execution-id")).toMatch(/^[1-9]\d*$/);
    expect(response.headers.has("content-encoding")).toBe(false);
    expect(response.headers.has("x-local")).toBe(false);
    expect(response.headers.has("access-control-allow-origin")).toBe(false);
    expect(response.headers.get("retry-after")).toBe("10");
    expect(response.headers.getSetCookie()).toEqual(["first=test", "second=test"]);
  });

  it("honors saved browser origins and protects FaultLine's CORS decision", async () => {
    await configure({ forwardRequest: true, preserveHeaders: true });
    const url = base + "/proxy" + simulation + "/orders";
    const preflight = await fetch(url, { method: "OPTIONS", headers: {
      origin, "access-control-request-method": "GET", "access-control-request-headers": "authorization,x-faultline-token",
    } });
    expect(preflight.status).toBe(204);
    expect(preflight.headers.get("access-control-allow-headers")?.toLowerCase()).toContain("authorization");
    const allowed = await fetch(url, { headers: { ...headers, origin } });
    expect(allowed.headers.get("access-control-allow-origin")).toBe(origin);
    expect((await fetch(url, { headers: { ...headers, origin: "https://other.example" } })).status).toBe(403);
    expect((await fetch(url)).status).toBe(401);
    expect((await fetch(url, { headers, method: "HEAD" })).status).toBe(405);
  });

  it("reports an upstream timeout after latency injection as an HTTP 504", async () => {
    await configure({ forwardRequest: true, failureType: "latency", latencyMs: 2, forwardTimeoutMs: 80 });
    const response = await fetch(base + "/proxy" + simulation + "/slow", { headers, signal: AbortSignal.timeout(2500) });
    expect(response.status).toBe(504);
    expect(response.headers.get("x-simulator-rule")).toBe("latency");
    expect(await response.json()).toEqual({ error: "upstream_timeout" });
  });

  it("selects independent workflow attempts and never forwards the control header", async () => {
    await configure({ forwardRequest: true, forwardTimeoutMs: 2000, latencyMs: 0, workflow: [
      { failureType: "http_429", attempts: 2 }, { failureType: "none" },
    ] });
    calls.length = 0;
    const url = base + "/proxy" + simulation + "/orders";
    const request = (attempt: string) => fetch(url, { headers: { ...headers, "x-faultline-attempt": attempt } });
    const responses = await Promise.all(["3", "1", "2", "4"].map(request));
    expect(responses.map(row => row.status)).toEqual([200, 429, 429, 400]);
    expect(await responses[0].json()).toEqual({ live: true, hasToken: false });
    expect(calls).toEqual(["/orders"]);
    const run = await fetch(base + simulation + "/executions", {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ pathSuffix: "/orders", workflowAttempt: 3, seed: 0 }),
    });
    expect(run.status).toBe(201);
    const original = await run.json() as { id: number; simulatedStatus: number };
    expect(original.simulatedStatus).toBe(200);
    await configure({ workflow: [{ failureType: "http_500" }] });
    const replay = await fetch(base + "/executions/" + original.id + "/replay", {
      method: "POST", headers: { "content-type": "application/json" }, body: '{"mode":"reproduce"}',
    });
    expect(await replay.json()).toMatchObject({ simulatedStatus: 200, seed: 0 });
    expect(calls).toHaveLength(2);
  }, 10000);

  it("measures only completed requests from one client run and active credential", async () => {
    await configure({ forwardRequest: true, failureType: "none", workflow: [
      { failureType: "http_503", attempts: 2 }, { failureType: "none" },
    ] });
    calls.length = 0;
    const run = randomUUID();
    const url = base + "/proxy" + simulation + "/orders";
    const integration = base + simulation + "/integration";
    const report = integration + "/retries/" + run;
    const check = async (max = 2, gap = 0) => {
      const response = await fetch(report + "?maxRetries=" + max + "&minGapMs=" + gap);
      expect(response.status).toBe(200);
      return response.json() as Promise<{ verdict: string; attempts: { id: number; httpStatus: number }[] }>;
    };
    const send = (n: number, id: string = run) => fetch(url, { headers: {
      ...headers, "x-faultline-run-id": id, "x-faultline-attempt": String(n),
    } });
    const preflight = await fetch(url, { method: "OPTIONS", headers: {
      origin, "access-control-request-method": "GET", "access-control-request-headers": "x-faultline-run-id,x-faultline-attempt",
    } });
    expect(preflight.headers.get("access-control-allow-headers")).toContain("x-faultline-run-id");
    expect((await fetch(report + "?maxRetries=&minGapMs=0")).status).toBe(400);
    expect((await send(1, "invalid")).status).toBe(400);
    expect((await fetch(url, { headers: { ...headers, "x-faultline-run-id": run } })).status).toBe(400);
    expect((await send(1, run.toUpperCase())).status).toBe(503);
    expect((await send(1, randomUUID())).status).toBe(503);
    expect((await send(2)).status).toBe(503);
    expect(await (await send(3)).json()).toEqual({ live: true, hasToken: false });
    expect(calls).toEqual(["/orders"]);
    const result = await check();
    expect(result.attempts.map(a => a.httpStatus)).toEqual([503, 503, 200]);
    expect(result.verdict).toBe("pass");
    expect((await check(1)).verdict).toBe("fail");
    expect((await check(2, 120000)).verdict).toBe("fail");
    const replay = await fetch(base + "/executions/" + result.attempts[0].id + "/replay", {
      method: "POST", headers: { "content-type": "application/json" }, body: '{"mode":"reproduce"}',
    });
    expect(replay.status).toBe(201);
    expect(await check()).toEqual(result);
    const issued = await fetch(integration + "/token/regenerate", { method: "POST" });
    expect(issued.status).toBe(201);
    headers = { "x-faultline-token": (await issued.json() as { token: string }).token };
    expect(await check()).toMatchObject({ verdict: "inconclusive", attempts: [] });
    await configure({ workflow: [], forwardRequest: false, failureType: "http_503" });
    expect((await send(1)).status).toBe(503);
    expect((await check()).attempts).toHaveLength(1);
  }, 30000);

  it("runs saved steps from the beginning on each recovery invocation", async () => {
    await configure({ forwardRequest: true, forwardTimeoutMs: 2000, latencyMs: 0, workflow: [
      { failureType: "http_503", attempts: 2 }, { failureType: "none" },
    ] });
    calls.length = 0;
    for (let i = 0; i < 2; i++) {
      const response = await fetch(base + simulation + "/recovery", {
        method: "POST", headers: { "content-type": "application/json" }, body: '{"seed":0}',
      });
      expect(response.status).toBe(201);
      const result = CreateRecoveryWorkflowResponse.parse(await response.json());
      expect(result).toMatchObject({ recovered: true, outcome: "recovered", seed: 0 });
      expect(result.executions.map(row => row.simulatedStatus)).toEqual([503, 503, 200]);
    }
    expect(calls).toEqual(["/orders", "/orders"]);
  });
});
