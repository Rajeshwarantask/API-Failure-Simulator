import { apiError } from "./api-problem.js";
import type { Request, Response } from "express";

import { httpMethods as methods, isHttpMethod } from "../engine/types.js";

const allowedHeaders = ["accept", "authorization", "content-type", "user-agent", "x-request-id", "x-faultline-token", "x-execution-token", "x-faultline-attempt", "x-faultline-run-id"];

export function normalizeOrigins(values: unknown): string[] | null {
  if (!Array.isArray(values) || values.length > 100) return null;
  const origins = new Set<string>();
  for (const value of values) {
    if (typeof value !== "string" || value.length > 2048) return null;
    try {
      const url = new URL(value.trim());
      if (!["http:", "https:"].includes(url.protocol) || url.username || url.password ||
          url.pathname !== "/" || url.search || url.hash) return null;
      origins.add(url.origin);
    } catch {
      return null;
    }
  }
  return [...origins];
}

export function applyProxyCors(req: Request, res: Response, allowedOrigins: string[]): req is Request & { method: typeof methods[number] } {
  res.vary("Origin");
  const origin = req.header("origin");
  if (origin) {
    const localDev = process.env.NODE_ENV === "development" && origin === "http://localhost:5173";
    if (!localDev && !allowedOrigins.includes(origin)) {
      apiError(res, 403, { error: "cors_origin_not_allowed", message: "Add the exact browser origin in Connect your app." });
      return false;
    }
    res.setHeader("Access-Control-Allow-Origin", origin);
    res.setHeader("Access-Control-Allow-Credentials", "true");
    res.setHeader("Access-Control-Expose-Headers", "x-simulator-rule, x-simulator-truncated, x-faultline-execution-id, retry-after");
  }
  if (req.method === "OPTIONS") {
    const method = req.header("access-control-request-method");
    const requested = (req.header("access-control-request-headers") ?? "").toLowerCase().split(",").map(name => name.trim()).filter(Boolean);
    if ((method && !isHttpMethod(method.toUpperCase())) || requested.some(name => !allowedHeaders.includes(name))) {
      apiError(res, 405, { error: "cors_preflight_not_allowed", message: "Check the requested method and browser headers." });
      return false;
    }
    res.setHeader("Access-Control-Allow-Methods", methods.join(", "));
    res.setHeader("Access-Control-Allow-Headers", allowedHeaders.join(", "));
    res.status(204).end();
    return false;
  }
  if (!isHttpMethod(req.method)) {
    res.setHeader("Allow", [...methods, "OPTIONS"].join(", "));
    apiError(res, 405, { error: "method_not_allowed", message: "Choose GET, POST, PUT, PATCH or DELETE." });
    return false;
  }
  return true;
}
