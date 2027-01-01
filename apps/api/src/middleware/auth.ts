import { apiError } from "../lib/api-problem.js";
import type { NextFunction, Request, Response } from "express";
import { createRemoteJWKSet, decodeJwt, decodeProtectedHeader, jwtVerify } from "jose";

const project = process.env.SUPABASE_URL?.replace(/\/+$/, "");
const issuer = project ? project + "/auth/v1" : undefined;
const supabaseJwks = issuer
  ? createRemoteJWKSet(new URL(`${issuer}/.well-known/jwks.json`))
  : null;

export type AuthenticatedRequest = Request & { userId: string; userEmail?: string; userName?: string };

async function attachUser(request: AuthenticatedRequest, token: string): Promise<boolean> {
  const secret = process.env.SUPABASE_JWT_SECRET;
  if (!supabaseJwks) return false;
  try {
    const { alg } = decodeProtectedHeader(token);
    const options = { issuer, audience: "authenticated", requiredClaims: ["sub", "exp"] };
    if (alg === "HS256" && !secret) return false;
    const { payload } = alg === "HS256"
      ? await jwtVerify(token, new TextEncoder().encode(secret), { ...options, algorithms: ["HS256"] })
      : await jwtVerify(token, supabaseJwks, { ...options, algorithms: ["ES256", "RS256"] });
    if (typeof payload.sub !== "string" || !/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(payload.sub)) return false;
    if (payload.role !== undefined && payload.role !== "authenticated") return false;
    request.userId = payload.sub;
    request.userEmail = typeof payload.email === "string" ? payload.email : undefined;
    const metadata = payload.user_metadata;
    request.userName = metadata && typeof metadata === "object" && typeof (metadata as Record<string, unknown>).display_name === "string"
      ? (metadata as Record<string, unknown>).display_name as string
      : undefined;
    return true;
  } catch {
    return false;
  }
}

export async function requireAuth(request: AuthenticatedRequest, response: Response, next: NextFunction) {
  const header = request.header("authorization");
  const token = header?.match(/^Bearer +([^\s]+)$/i)?.[1];

  // A proxy bearer token can belong to the upstream API. Never forward
  // a failed session for this project, even with a valid integration key.
  if (request.path.startsWith("/proxy/simulations/")) {
    if (token && !(await attachUser(request, token))) {
      try {
        // Decoding can only reject a request. Authentication requires jwtVerify.
        if (issuer && decodeJwt(token).iss === issuer) {
          return apiError(response, 401, { error: "invalid_session", message: "Invalid or expired authentication token." });
        }
      } catch {
        // Opaque upstream tokens still require a FaultLine integration key.
      }
    }
    next();
    return;
  }

  if (!token || !(await attachUser(request, token))) return apiError(response, 401, { error: "invalid_session", message: "Invalid or expired authentication token." });
  return next();
}
