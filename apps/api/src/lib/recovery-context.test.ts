import { afterEach, describe, expect, it, vi } from "vitest";
import { capturedProxyPath, capturedUpstreamQuery, decryptRequestContext, encryptRequestContext, requestContextExpiry } from "./recovery-context.js";

const originalSecret = process.env.SUPABASE_JWT_SECRET;

afterEach(() => {
  vi.unstubAllEnvs();
  if (originalSecret === undefined) delete process.env.SUPABASE_JWT_SECRET;
  else process.env.SUPABASE_JWT_SECRET = originalSecret;
});

describe("encrypted captured request contexts", () => {
  it("round-trips authenticated request data without persisting the cookie in plaintext", () => {
    process.env.SUPABASE_JWT_SECRET = "test-only-encryption-key";
    const context = {
      method: "GET" as const,
      targetUrl: "https://tasks.example.test/",
      pathSuffix: "/api/task/send/alltask",
      queryParams: { page: "3" },
      headers: { cookie: "session=do-not-store-in-plaintext" },
      requestBody: null,
      source: "external" as const,
    };

    const encrypted = encryptRequestContext(642, context);

    expect(encrypted).not.toContain("session=do-not-store-in-plaintext");
    expect(decryptRequestContext(642, encrypted)).toEqual(context);
    expect(() => decryptRequestContext(643, encrypted)).toThrow();
  });

  it("supports a dedicated context key without a JWT secret and reads legacy captures during rollout", () => {
    const context = { targetUrl: "https://example.test", headers: { authorization: "fixture" } };
    vi.stubEnv("FAULTLINE_CONTEXT_SECRET", undefined);
    vi.stubEnv("SUPABASE_JWT_SECRET", "legacy-fixture");
    const old = encryptRequestContext(1, context);
    vi.stubEnv("FAULTLINE_CONTEXT_SECRET", "a".repeat(32));
    expect(decryptRequestContext(1, old)).toEqual(context);
    vi.stubEnv("SUPABASE_JWT_SECRET", undefined);
    const current = encryptRequestContext(2, context);
    expect(decryptRequestContext(2, current)).toEqual(context);
    vi.stubEnv("FAULTLINE_CONTEXT_SECRET", "b".repeat(32));
    expect(() => decryptRequestContext(2, current)).toThrow();
    vi.stubEnv("FAULTLINE_CONTEXT_SECRET", "short");
    expect(() => encryptRequestContext(2, context)).toThrow();
  });

  it("expires captured contexts after the short replay window", () => {
    expect(requestContextExpiry(1000).getTime()).toBe(901000);
  });

  it("recovers the upstream API path from proxy-routing metadata without forwarding that metadata", () => {
    const routingPath = "proxy/simulations/20/api/task/send/alltask";
    expect(capturedProxyPath("/", undefined, 20)).toBe("/");
    expect(capturedProxyPath("/", routingPath, 20)).toBe("/api/task/send/alltask");
    expect(capturedProxyPath(undefined, routingPath, 20)).toBe("/api/task/send/alltask");
    expect(capturedProxyPath("/api/task/send/alltask", routingPath, 20)).toBe("/api/task/send/alltask");
    expect(capturedUpstreamQuery({ path: routingPath, page: "3" }, 20)).toEqual({ page: "3" });
  });

  it("keeps legitimate query parameters named path", () => {
    expect(capturedUpstreamQuery({ path: "/task/search", page: "3" }, 20)).toEqual({ path: "/task/search", page: "3" });
    expect(capturedProxyPath(undefined, "/task/search", 20)).toBeUndefined();
  });
});
