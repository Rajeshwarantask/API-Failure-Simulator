import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { and, eq, inArray, isNull } from "drizzle-orm";
import { SignJWT } from "jose";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

// Exercise the real middleware stack without starting the scheduled cleanup job.
vi.mock("../lib/retention.js", async importOriginal => ({
  ...await importOriginal<typeof import("../lib/retention.js")>(),
  cleanupExpiredData: vi.fn(),
}));

const target = process.env.FAULTLINE_TEST_DATABASE_URL;
const issuer = "https://identity.invalid/auth/v1";
const secret = randomUUID();
const owner = randomUUID();
const member = randomUUID();
const stranger = randomUUID();
const marker = randomUUID();

async function sign(sub: string, overrides = {}) {
  return new SignJWT({
    sub, iss: issuer, aud: "authenticated", exp: Math.floor(Date.now() / 1000) + 300,
    role: "authenticated", ...overrides,
  }).setProtectedHeader({ alg: "HS256" }).sign(new TextEncoder().encode(secret));
}

describe.skipIf(!target)("workspace access over HTTP with signed sessions", () => {
  const server = createServer();
  let base: string;
  let database: typeof import("@workspace/db");
  let simulation: string;
  let id: number;

  async function request(user: string, path: string, method = "GET", body?: unknown) {
    return fetch(base + path, {
      method, headers: { authorization: "Bearer " + await sign(user), "content-type": "application/json" },
      body: JSON.stringify(body),
    });
  }

  beforeAll(async () => {
    const url = new URL(target!);
    if (url.hostname !== "127.0.0.1" || url.pathname !== "/faultline_test") throw Error("Use a disposable local faultline_test database.");
    vi.stubEnv("DATABASE_URL", target);
    vi.stubEnv("SUPABASE_URL", "https://identity.invalid/");
    vi.stubEnv("SUPABASE_JWT_SECRET", secret);
    vi.stubEnv("FAULTLINE_CONTEXT_SECRET", randomUUID());
    database = await import("@workspace/db");
    vi.stubEnv("LOG_LEVEL", "silent");
    const app = (await import("../app.js")).default;
    server.on("request", app).listen(0, "127.0.0.1");
    await once(server, "listening");
    base = "http://127.0.0.1:" + (server.address() as AddressInfo).port + "/api";
    const code = randomUUID();
    const team = await request(owner, "/teams", "POST", { name: "Fixture team", code });
    expect(team.status).toBe(201);
    const teamId = (await team.json() as { id: number }).id;
    expect((await request(owner, "/teams", "POST", { name: "Duplicate", code })).status).toBe(409);
    expect((await request(member, "/teams/join", "POST", { code })).status).toBe(200);
    expect(await (await request(member, "/workspace")).text()).not.toContain(code);
    const [stored] = await database.db.select().from(database.teamsTable).where(eq(database.teamsTable.id, teamId));
    expect(stored.teamCode).toBe("");
    const input = {
      teamId, name: "Shared", method: "POST", targetUrl: "https://tasks.invalid/?api_key=" + marker,
      dashboardRequestPath: "/orders", headers: { "x-api-key": marker }, queryParams: { access_token: marker },
      requestBody: JSON.stringify({ user: [{ password: marker }] }), responseBody: JSON.stringify({ token: marker }),
      failureType: "http_503", forwardRequest: false,
    };
    expect((await request(stranger, "/simulations", "POST", input)).status).toBe(403);
    const created = await request(owner, "/simulations", "POST", input);
    expect(created.status).toBe(201);
    id = (await created.json() as { id: number }).id;
    simulation = "/simulations/" + id;
  });

  afterAll(async () => {
    server.close();
    server.closeAllConnections();
    try {
      if (database) await database.db.delete(database.usersTable).where(inArray(database.usersTable.id, [owner, member, stranger]));
    } finally {
      await database?.pool.end();
      vi.unstubAllEnvs();
    }
  });

  it("keeps retention off normal requests and restricts scheduled cleanup to production", async () => {
    const { cleanupExpiredData } = await import("../lib/retention.js");
    const key = randomUUID();
    const cron = (token: string, method = "GET") => fetch(base + "/cron/retention", {
      method, headers: { authorization: "Bearer " + token },
    });
    const prior = { env: process.env.VERCEL_ENV, secret: process.env.CRON_SECRET };
    try {
      vi.stubEnv("VERCEL_ENV", "production");
      vi.stubEnv("CRON_SECRET", undefined);
      expect((await cron("undefined")).status).toBe(404);
      vi.stubEnv("CRON_SECRET", key);
      expect((await request(owner, "/cron/retention")).status).toBe(401);
      expect((await cron(randomUUID())).status).toBe(401);
      expect((await cron(key, "HEAD")).status).toBe(404);
      vi.stubEnv("VERCEL_ENV", "preview");
      expect((await cron(key)).status).toBe(404);
      vi.stubEnv("VERCEL_ENV", "production");
      expect((await request(owner, "/dashboard")).status).toBe(200);
      expect(cleanupExpiredData).not.toHaveBeenCalled();
      expect((await cron(key)).status).toBe(204);
      expect(cleanupExpiredData).toHaveBeenCalledOnce();
    } finally {
      vi.stubEnv("VERCEL_ENV", prior.env);
      vi.stubEnv("CRON_SECRET", prior.secret);
    }
  });

  it("reports missing columns without exposing SQL and recovers after the schema is restored", async () => {
    expect((await request(owner, "/healthz")).status).toBe(200);
    // Pin real queries to one connection because pool.query discards the session
    // after a query fails. Only this connection sees the temporary table.
    const client = await database.pool.connect();
    const release = vi.spyOn(client, "release").mockImplementation(() => {});
    const connect = vi.spyOn(database.pool, "connect").mockImplementation(async () => client);
    const queries = vi.spyOn(database.pool, "query").mockImplementation(client.query.bind(client));
    try {
      await client.query("CREATE TEMP TABLE simulations (id int, owner_id uuid, team_id int)");
      for (const path of ["/healthz", "/dashboard", "/simulations"]) {
        const result = await request(owner, path);
        expect(result.status, path).toBe(503);
        const problem = await result.json();
        expect(problem).toMatchObject({ code: "database_schema", message: expect.stringContaining("migrations") });
        expect(JSON.stringify(problem)).not.toMatch(/select |params:|owner_id|dashboard_request_path/i);
        expect(JSON.stringify(problem)).not.toContain(owner);
      }
    } finally {
      queries.mockRestore();
      connect.mockRestore();
      release.mockRestore();
      client.release(true); // Closing the session drops its temporary table.
    }
    expect((await request(owner, "/healthz")).status).toBe(200);
  });

  it("persists a simulation and actual run across fresh dashboard and list requests", async () => {
    const fresh = randomUUID();
    try {
      const [summary, list] = await Promise.all(["/dashboard", "/simulations"].map(path => request(fresh, path)));
      expect(await summary.json()).toMatchObject({ totalSimulations: 0, requestsExecuted: 0 });
      expect(await list.json()).toEqual([]);
      expect((await database.pool.query("SELECT id FROM faultline_users WHERE id = $1", [fresh])).rowCount).toBe(0);
      const created = await request(fresh, "/simulations", "POST", {
        name: "Verification", targetUrl: "https://tasks.invalid", dashboardRequestPath: "/orders",
        method: "GET", failureType: "http_503", probability: 100, forwardRequest: false,
      });
      expect(created.status).toBe(201);
      const saved = await created.json() as { id: number };
      const execution = await request(fresh, "/simulations/" + saved.id + "/executions", "POST", { pathSuffix: "/orders", seed: 0 });
      expect(execution.status).toBe(201);
      const run = await execution.json() as { id: number };
      expect(await (await request(fresh, "/dashboard")).json()).toMatchObject({
        totalSimulations: 1, requestsExecuted: 1, failedRequests: 1, successfulRequests: 0,
        recentRuns: [{ id: run.id, simulationId: saved.id, simulatedStatus: 503, seed: 0 }],
      });
      expect(await (await request(fresh, "/simulations")).json()).toMatchObject([
        { id: saved.id, name: "Verification", requestCount: 1, failedCount: 1 },
      ]);
    } finally {
      await database.db.delete(database.usersTable).where(eq(database.usersTable.id, fresh));
    }
  });

  it("reports persisted outcomes across concurrent reads, edits and truncated history despite stale counters", async () => {
    const fresh = randomUUID();
    try {
      const created = await request(fresh, "/simulations", "POST", {
        name: "Accounting", timeoutMs: 1, targetUrl: "https://orders.invalid", dashboardRequestPath: "/orders",
        method: "GET", failureType: "http_503", probability: 100, forwardRequest: false,
      });
      expect(created.status).toBe(201);
      const { id } = await created.json() as { id: number };
      const path = "/simulations/" + id;
      // Deliberately break the compatibility counters in this disposable fixture.
      await database.pool.query(`UPDATE simulations SET request_count=300, failed_count=100,
        success_count=200, last_executed_at='2099-01-01' WHERE id=$1`, [id]);
      const empty = { requestCount: 0, failedCount: 0, successCount: 0, lastExecutedAt: null };
      expect(await (await request(fresh, path)).json()).toMatchObject(empty);
      expect(await (await request(fresh, "/simulations")).json()).toMatchObject([empty]);
      expect(await (await request(fresh, "/dashboard")).json()).toMatchObject({ requestsExecuted: 0, recentRuns: [] });

      const run = () => request(fresh, path + "/executions", "POST", { pathSuffix: "/orders" });
      const results = await Promise.all(Array.from({ length: 6 }, async () => {
        const [response, dashboard] = await Promise.all([run(), request(fresh, "/dashboard")]);
        const summary = await dashboard.json() as { recentRuns: unknown[]; requestsExecuted: number };
        expect(summary.recentRuns).toHaveLength(summary.requestsExecuted);
        return response.status;
      }));
      expect(results).toEqual(Array(6).fill(201));
      const recovery = await request(fresh, path + "/recovery", "POST", { workflow: [
        { failureType: "none", attempts: 14 }, { failureType: "timeout", attempts: 1 },
      ] });
      expect(recovery.status).toBe(201);
      const { rows: [actual] } = await database.pool.query(`SELECT count(*)::int AS total,
        count(*) FILTER (WHERE status='success')::int AS successes, max(created_at) AS latest
        FROM executions WHERE simulation_id=$1`, [id]);
      expect(actual).toMatchObject({ total: 21, successes: 14 });
      const totals = { requestCount: 21, failedCount: 7, successCount: 14, lastExecutedAt: actual.latest.toISOString() };
      const detail = await (await request(fresh, path)).json() as { executions: unknown[] };
      expect(detail).toMatchObject(totals);
      expect(detail.executions).toHaveLength(20);
      expect(await (await request(fresh, path, "PATCH", { name: "Updated" })).json()).toMatchObject(totals);
      expect(await (await request(fresh, "/simulations")).json()).toMatchObject([totals]);
      const summary = await (await request(fresh, "/dashboard")).json() as { recentRuns: unknown[] };
      expect(summary).toMatchObject({ requestsExecuted: 21, failedRequests: 7, successfulRequests: 14 });
      expect(summary.recentRuns).toHaveLength(8);
      expect((await request(stranger, path)).status).toBe(404);
    } finally {
      await database.db.delete(database.usersTable).where(eq(database.usersTable.id, fresh));
    }
  }, 20000);

  it("returns safe, machine-readable errors for parser failures and unknown routes", async () => {
    for (const [body, status, code] of [
      ['{"password":"' + marker, 400, "invalid_json"],
      [JSON.stringify({ password: marker, value: "x".repeat(256 * 1024) }), 413, "payload_too_large"],
    ] as const) {
      const result = await fetch(base + "/simulations", { method: "POST", headers: { "content-type": "application/json" }, body });
      expect(result.status).toBe(status);
      const error = await result.json();
      expect(error).toMatchObject({ code, error: expect.any(String), message: expect.any(String) });
      expect(JSON.stringify(error)).not.toContain(marker);
    }
    expect(await (await request(owner, "/unknown")).json()).toMatchObject({ code: "route_not_found" });
  });

  it("rejects invalid IDs before lookup", async () => {
    for (const path of ["/simulations/1e2", "/executions/2147483648", "/auth-contexts?simulationId=0",
      "/dashboard/executions?beforeId=2147483648", "/proxy/simulations/9999999999/orders"]) {
      const result = await request(owner, path);
      expect(result.status, path).toBe(400);
      expect(await result.json()).toMatchObject({ field: expect.any(String), code: expect.any(String) });
    }
  });

  it("applies the same validation on create and edit without echoing header names or data", async () => {
    const input = { name: "Test", targetUrl: "https://tasks.invalid", method: "GET" };
    for (const [field, patch] of [
      ["name", { name: "  " }],
      ["headers", { headers: { [marker]: 42 } }],
      ["headers", { headers: { Custom: marker, custom: marker } }],
      ["conditions", { conditions: { typo: marker } }],
      ["conditions.method", { conditions: { method: 42 } }],
      ["conditions.headers", { conditions: { headers: { foo: marker + "\r\n" } } }],
      ["conditions.path", { conditions: { path: "/%2e%2e/orders" } }],
      ["dashboardRequestPath", { dashboardRequestPath: "//other.invalid" }],
      ["workflow[0].statusCode", { workflow: [{ failureType: "http_503", statusCode: 101 }] }],
      ["workflow", { workflow: [{ failureType: "none", attempts: 100 }, { failureType: "none" }] }],
    ] as const) {
      for (const result of [await request(owner, "/simulations", "POST", { ...input, ...patch }),
        await request(owner, simulation, "PATCH", patch)]) {
        expect(result.status, field).toBe(400);
        const body = await result.json();
        expect(body).toMatchObject({ field, code: "invalid_field", message: expect.any(String) });
        expect(JSON.stringify(body)).not.toContain(marker);
      }
    }
    expect(await (await request(owner, simulation)).json()).toMatchObject({ name: "Shared", dashboardRequestPath: "/orders" });
  });

  it("distinguishes omitted and cleared settings and uses matching rules and the default fault body", async () => {
    const result = await request(owner, "/simulations", "POST", {
      name: "  Example  ", targetUrl: "https://tasks.invalid", method: "GET", forwardRequest: false,
      dashboardRequestPath: "/orders", responseBody: "custom", failureType: "http_503",
      headers: { "X-Client": "CaseSensitive" }, conditions: { headers: { "x-client": "CaseSensitive" } },
    });
    expect(result.status).toBe(201);
    const path = "/simulations/" + (await result.json() as { id: number }).id;
    const edited = await request(owner, path, "PATCH", { failureType: "http_401" });
    expect(await edited.json()).toMatchObject({ name: "Example", dashboardRequestPath: "/orders", responseBody: "custom", statusCode: 401 });
    const cleared = await request(owner, path, "PATCH", { dashboardRequestPath: null, responseBody: null });
    expect(await cleared.json()).toMatchObject({ dashboardRequestPath: null, responseBody: null });
    for (const input of [{ pathSuffix: "/orders?secret=" + marker }, { pathSuffix: "/orders", sourceExecutionId: 1 }]) {
      expect((await request(owner, path + "/executions", "POST", input)).status).toBe(400);
    }
    expect(await (await request(owner, path)).json()).toMatchObject({ requestCount: 0 });
    const run = await request(owner, path + "/executions", "POST", { pathSuffix: "/orders" });
    expect(run.status).toBe(201);
    const execution = await run.json() as { responseBody: string; simulatedStatus: number };
    expect(execution.simulatedStatus).toBe(401);
    expect(JSON.parse(execution.responseBody)).toEqual({ error: "unauthorized", message: "Authentication required" });
  });

  it("blocks malformed legacy conditions until the owner repairs them", async () => {
    const created = await request(owner, "/simulations", "POST", {
      name: "Legacy", targetUrl: "https://tasks.invalid", method: "GET", forwardRequest: false,
    });
    const legacyId = (await created.json() as { id: number }).id;
    const path = "/simulations/" + legacyId;
    await database.pool.query("UPDATE simulations SET conditions = $1 WHERE id = $2", [{ method: 42 }, legacyId]);
    const run = () => request(owner, path + "/executions", "POST", { pathSuffix: "/orders" });
    const blocked = await run();
    expect(blocked.status).toBe(422);
    expect(await blocked.json()).toMatchObject({ field: "conditions", code: "invalid_saved_conditions" });
    expect(await (await request(owner, path)).json()).toMatchObject({ requestCount: 0 });
    expect((await request(owner, path, "PATCH", { conditions: { method: "GET" } })).status).toBe(200);
    expect((await run()).status).toBe(201);
  });

  it("rejects signed tokens for other projects, audiences, roles and invalid sessions", async () => {
    for (const claims of [{ iss: "https://other.invalid" }, { aud: "anon" }, { role: "service_role" },
      { exp: undefined }, { exp: 1 }, { sub: "not-a-user" }]) {
      const token = await sign(owner, claims);
      expect((await fetch(base + "/workspace", { headers: { authorization: "Bearer " + token } })).status).toBe(401);
    }
  });

  it("enforces server-only table access after migration", async () => {
    const names = ["faultline_users", "teams", "team_members", "simulations", "executions", "integration_credentials", "execution_request_contexts"];
    const result = await database.pool.query(`
      SELECT relrowsecurity AS rls,
        has_table_privilege('anon', oid, 'SELECT,INSERT,UPDATE,DELETE') AS anon,
        has_table_privilege('authenticated', oid, 'SELECT,INSERT,UPDATE,DELETE') AS signed_in
      FROM pg_class WHERE relnamespace = 'public'::regnamespace AND relname = ANY($1)`, [names]);
    expect(result.rows).toHaveLength(names.length);
    for (const row of result.rows) expect(row).toEqual({ rls: true, anon: false, signed_in: false });
  });

  it("allows team runs and offline replay without handing over configuration or live control", async () => {
    expect((await request(stranger, simulation)).status).toBe(404);
    const report = simulation + "/integration/retries/" + randomUUID() + "?maxRetries=2&minGapMs=0";
    expect((await request(stranger, report)).status).toBe(404);
    expect((await request(member, report)).status).toBe(403);
    expect(await (await request(member, simulation)).json()).toMatchObject({ canManage: false });
    expect(await (await request(owner, simulation)).json()).toMatchObject({ canManage: true });
    for (const [method, path] of [["DELETE", ""], ["PATCH", ""], ["GET", "/integration"], ["GET", "/captured-requests"],
      ["POST", "/integration/token"], ["POST", "/integration/token/regenerate"], ["POST", "/integration/token/revoke"],
      ["PUT", "/integration/origins"]]) {
      expect((await request(member, simulation + path, method, method === "GET" ? undefined : {})).status).toBe(403);
    }
    expect((await request(member, simulation + "/executions", "POST", { pathSuffix: "/other" })).status).toBe(403);
    const run = await request(member, simulation + "/executions", "POST", { pathSuffix: "/orders" });
    expect(run.status).toBe(201);
    const execution = await run.json() as { id: number };
    const path = "/executions/" + execution.id;
    expect(JSON.stringify(execution)).not.toContain(marker);
    const [row] = await database.db.select().from(database.executionsTable).where(eq(database.executionsTable.id, execution.id));
    expect(JSON.stringify(row)).not.toContain(marker);
    expect((await request(stranger, path)).status).toBe(404);
    expect((await request(member, path + "/replay", "POST", { mode: "reexecute" })).status).toBe(403);
    expect((await request(owner, path + "/replay", "POST", { mode: "reexecute" })).status).toBe(409);
    expect((await request(member, path + "/replay", "POST", { mode: "reproduce" })).status).toBe(201);
    // Simulate an older row stored before request body masking.
    await database.db.update(database.executionsTable).set({ requestBody: JSON.stringify({ password: marker }) })
      .where(eq(database.executionsTable.id, execution.id));
    for (const endpoint of ["/dashboard", path, simulation, simulation + "/executions", "/simulations"]) {
      const result = await request(member, endpoint);
      expect(result.status).toBe(200);
      expect(await result.text()).not.toContain(marker);
    }
  });

  it("serializes token rotations and confines live captures to the original owner and origin", async () => {
    const route = simulation + "/integration/token";
    const issues = await Promise.all([request(owner, route, "POST"), request(owner, route + "/regenerate", "POST")]);
    const keys = new Map<number, string>();
    for (const result of issues) {
      expect(result.status).toBe(201);
      const { token, credential } = await result.json() as { token: string; credential: { id: number } };
      keys.set(credential.id, token);
    }
    const { db, integrationCredentialsTable: credentials } = database;
    const active = await db.select().from(credentials).where(and(eq(credentials.simulationId, id), isNull(credentials.revokedAt)));
    expect(active).toHaveLength(1);
    // Force the timestamp inversion possible when the first transaction
    // waits on the simulation lock and inserts its token second.
    await db.update(credentials).set({ createdAt: new Date(Date.now() - 60_000) })
      .where(eq(credentials.id, active[0].id));
    const status = await request(owner, simulation + "/integration");
    expect(await status.json()).toMatchObject({ credential: { id: active[0].id } });
    const liveToken = keys.get(active[0].id)!;
    const proxy = (token: string) => fetch(base + "/proxy" + simulation + "/orders", {
      method: "POST", headers: { "x-faultline-token": token, cookie: "session=" + marker },
    });
    expect((await proxy([...keys.values()].find(value => value !== liveToken)!)).status).toBe(401);
    const wire = await proxy(liveToken);
    expect(wire.status).toBe(503);
    expect(await wire.json()).toEqual({ token: marker });
    expect(await (await request(member, "/auth-contexts")).json()).toEqual([]);
    const contexts = await (await request(owner, "/auth-contexts?simulationId=" + id)).json() as { id: number }[];
    expect(contexts).toHaveLength(1);
    const sourceExecutionId = contexts[0].id;
    const attach = { attachCapturedAuthentication: true, authSourceExecutionId: sourceExecutionId, pathSuffix: "/orders" };
    expect((await request(member, simulation + "/executions", "POST", attach)).status).toBe(403);
    const personal = await request(member, "/simulations", "POST", {
      name: "Personal", method: "POST", targetUrl: "https://tasks.invalid", dashboardRequestPath: "/orders",
    });
    expect(personal.status).toBe(201);
    const memberId = (await personal.json() as { id: number }).id;
    expect((await request(member, "/simulations/" + memberId + "/executions", "POST", attach)).status).toBe(404);
    expect((await request(owner, simulation + "/executions", "POST", attach)).status).toBe(201);
    expect((await request(owner, simulation, "PATCH", { targetUrl: "https://tasks.invalid:9443" })).status).toBe(200);
    expect((await request(owner, simulation + "/executions", "POST", attach)).status).toBe(403);
    expect((await request(owner, simulation + "/executions", "POST", { sourceExecutionId })).status).toBe(403);
    expect((await request(owner, simulation + "/recovery", "POST", { ...attach, workflow: [{ failureType: "none" }] })).status).toBe(403);
    expect((await request(owner, "/executions/" + sourceExecutionId + "/replay", "POST", { mode: "reexecute" })).status).toBe(403);
    expect((await request(owner, route + "/revoke", "POST")).status).toBe(204);
    expect((await proxy(liveToken)).status).toBe(401);
  }, 15000);
});
