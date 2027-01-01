import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { and, eq, inArray, isNull } from "drizzle-orm";
import express from "express";
import { SignJWT } from "jose";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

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
    const app = express();
    app.use(express.json());
    app.use((await import("../middleware/auth.js")).requireAuth);
    app.use((await import("./workspace.js")).default);
    app.use((await import("./simulations.js")).default);
    server.on("request", app).listen(0, "127.0.0.1");
    await once(server, "listening");
    base = "http://127.0.0.1:" + (server.address() as AddressInfo).port;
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
