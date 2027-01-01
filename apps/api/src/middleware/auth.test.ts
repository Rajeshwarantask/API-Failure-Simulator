import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import express from "express";
import { exportJWK, generateKeyPair, SignJWT } from "jose";
import { afterEach, expect, it, vi } from "vitest";

afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetModules();
});

it("verifies a project JWKS session locally and keeps expired sessions out of the upstream proxy", async () => {
  const { publicKey, privateKey } = await generateKeyPair("ES256");
  const jwk = await exportJWK(publicKey);
  const id = randomUUID();
  const app = express();
  const server = createServer(app).listen(0, "127.0.0.1");
  await once(server, "listening");
  try {
    const base = "http://127.0.0.1:" + (server.address() as AddressInfo).port;
    vi.stubEnv("SUPABASE_URL", base);
    vi.stubEnv("SUPABASE_JWT_SECRET", undefined);
    app.get("/auth/v1/.well-known/jwks.json", (_req, res) => res.json({ keys: [{ ...jwk, kid: "fixture" }] }));
    const { requireAuth } = await import("./auth.js");
    app.use(requireAuth);
    app.use((req, res) => res.json({ id: "userId" in req ? req.userId : null }));
    const sign = (expiry: number) => new SignJWT({ sub: id, iss: base + "/auth/v1", aud: "authenticated", exp: expiry })
      .setProtectedHeader({ alg: "ES256", kid: "fixture" }).sign(privateKey);
    const get = (token: string, path = "/workspace") =>
      fetch(base + path, { headers: { authorization: "Bearer " + token } });
    const active = await sign(Math.floor(Date.now() / 1000) + 60);
    expect(await (await get(active)).json()).toEqual({ id });
    expect((await get(await sign(1), "/proxy/simulations/1")).status).toBe(401);
    expect(await (await get("opaque", "/proxy/simulations/1")).json()).toEqual({ id: null });
    expect((await get("opaque")).status).toBe(401);
  } finally {
    server.close();
    server.closeAllConnections();
  }
});
