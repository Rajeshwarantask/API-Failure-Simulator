import type { NextFunction, Request, Response } from "express";
import { createRemoteJWKSet, decodeProtectedHeader, jwtVerify } from "jose";

const supabaseJwks = process.env.SUPABASE_URL
  ? createRemoteJWKSet(
      new URL(
        `${process.env.SUPABASE_URL.replace(/\/$/, "")}/auth/v1/.well-known/jwks.json`,
      ),
    )
  : null;

export type AuthenticatedRequest = Request & {
  userId: string;
  userEmail?: string;
  userName?: string;
};

async function attachUser(
  request: AuthenticatedRequest,
  token: string,
): Promise<boolean> {
  const secret = process.env.SUPABASE_JWT_SECRET;
  if (!process.env.SUPABASE_URL) return false;
  try {
    const { alg } = decodeProtectedHeader(token);
    const key =
      alg === "HS256" && secret
        ? new TextEncoder().encode(secret)
        : supabaseJwks;
    if (!key) return false;
    const { payload } = await jwtVerify(token, key, {
      issuer: process.env.SUPABASE_URL.replace(/\/$/, "") + "/auth/v1",
      audience: "authenticated",
      requiredClaims: ["exp", "sub"],
      algorithms: alg === "HS256" ? ["HS256"] : ["ES256", "RS256"],
    });
    if (
      typeof payload.sub !== "string" ||
      !/^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(payload.sub)
    )
      return false;
    request.userId = payload.sub;
    request.userEmail =
      typeof payload.email === "string" ? payload.email : undefined;
    const metadata = payload.user_metadata;
    request.userName =
      metadata &&
      typeof metadata === "object" &&
      typeof (metadata as Record<string, unknown>).display_name === "string"
        ? ((metadata as Record<string, unknown>).display_name as string)
        : undefined;
    return true;
  } catch {
    return false;
  }
}

export async function requireAuth(
  request: AuthenticatedRequest,
  response: Response,
  next: NextFunction,
) {
  const header = request.header("authorization");
  const token = header?.startsWith("Bearer ") ? header.slice(7) : null;

  // Proxy requests accept either a valid dashboard session or a FaultLine integration token.
  // Invalid bearer values fall through so the proxy can return its precise token error.
  if (request.path.startsWith("/proxy/simulations/")) {
    if (token) await attachUser(request, token);
    next();
    return;
  }

  if (!token || !(await attachUser(request, token)))
    return response
      .status(401)
      .json({ message: "Invalid or expired authentication token." });
  return next();
}
