import { createCipheriv, createDecipheriv, createHmac, randomBytes } from "node:crypto";
import type { RequestOverrides } from "../engine/types.js";

const CONTEXT_TTL_MS = 15 * 60 * 1000;

type CapturedRequestContext = RequestOverrides & { targetUrl: string };

function encryptionKey(version: string): Buffer {
  const secret = version === "v2" ? process.env.FAULTLINE_CONTEXT_SECRET : process.env.SUPABASE_JWT_SECRET;
  if (version === "v2" && (!secret || Buffer.byteLength(secret) < 32)) throw new Error("recovery_context_invalid_key");
  if (!secret) throw new Error("recovery_context_encryption_unavailable");
  return createHmac("sha256", secret).update("faultline:recovery-request-context:" + version).digest();
}

export function encryptRequestContext(executionId: number, context: CapturedRequestContext): string {
  const version = process.env.FAULTLINE_CONTEXT_SECRET === undefined ? "v1" : "v2";
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", encryptionKey(version), iv);
  cipher.setAAD(Buffer.from(`execution:${executionId}:${version}`));
  const encrypted = Buffer.concat([cipher.update(JSON.stringify(context), "utf8"), cipher.final()]);
  return [version, iv.toString("base64url"), cipher.getAuthTag().toString("base64url"), encrypted.toString("base64url")].join(".");
}

export function decryptRequestContext(executionId: number, value: string): CapturedRequestContext {
  const [version, encodedIv, encodedTag, encodedPayload] = value.split(".");
  if ((version !== "v1" && version !== "v2") || !encodedIv || !encodedTag || !encodedPayload) {
    throw new Error("recovery_context_invalid");
  }
  const decipher = createDecipheriv("aes-256-gcm", encryptionKey(version), Buffer.from(encodedIv, "base64url"));
  decipher.setAAD(Buffer.from(`execution:${executionId}:${version}`));
  decipher.setAuthTag(Buffer.from(encodedTag, "base64url"));
  const decrypted = Buffer.concat([decipher.update(Buffer.from(encodedPayload, "base64url")), decipher.final()]);
  return JSON.parse(decrypted.toString("utf8")) as CapturedRequestContext;
}

export function requestContextExpiry(now = Date.now()): Date {
  return new Date(now + CONTEXT_TTL_MS);
}

function isProxyRoutingPath(value: string | undefined, simulationId: number): boolean {
  if (!value) return false;
  return new RegExp(`^/?(?:api/)?proxy/simulations/${simulationId}(?:/|$)`).test(value);
}

export function capturedProxyPath(
  routePath: string | undefined,
  routingPath: string | undefined,
  simulationId: number,
): string | undefined {
  if (routePath && routePath !== "/") return routePath.startsWith("/") ? routePath : `/${routePath}`;
  if (!isProxyRoutingPath(routingPath, simulationId)) return routePath === "/" ? "/" : undefined;
  const suffix = routingPath!.replace(new RegExp(`^/?(?:api/)?proxy/simulations/${simulationId}`), "");
  return suffix ? (suffix.startsWith("/") ? suffix : `/${suffix}`) : undefined;
}

export function capturedUpstreamQuery(
  query: Record<string, string>,
  simulationId: number,
): Record<string, string> {
  if (!isProxyRoutingPath(query.path, simulationId)) return { ...query };
  const { path: _routingPath, ...upstreamQuery } = query;
  return upstreamQuery;
}
