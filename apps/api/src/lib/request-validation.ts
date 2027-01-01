import { validateHeaderName, validateHeaderValue } from "node:http";
import type { Response } from "express";
import { UpdateSimulationBody, type SimulationUpdate } from "@workspace/api-zod";
import { invalidField } from "./api-problem.js";
import { validateTargetUrl } from "./target-url.js";
import { normalizeOrigins } from "./proxy-cors.js";

export function databaseId(value: unknown): number | null {
  if (typeof value !== "string" && typeof value !== "number") return null;
  if (!/^[1-9]\d{0,9}$/.test(String(value))) return null;
  const id = Number(value);
  return id <= 2147483647 ? id : null;
}

export function validRequestPath(path: string) {
  if (!path.startsWith("/") || path.startsWith("//") || path.length > 2048) return false;
  try {
    const decoded = decodeURIComponent(path);
    return !decoded.startsWith("//") && !/[?#\\\u0000-\u001f\u007f]/.test(decoded)
      && !decoded.split("/").some(segment => segment === "." || segment === "..");
  } catch {
    return false;
  }
}

function validHeaders(values: Record<string, string>) {
  const names = new Set<string>();
  for (const [name, value] of Object.entries(values)) {
    const normalized = name.toLowerCase();
    if (names.has(normalized)) return false;
    names.add(normalized);
    try {
      validateHeaderName(name);
      validateHeaderValue(name, value);
    } catch {
      return false;
    }
  }
  return true;
}

export const pathHint = "Enter a path like /orders without a query, fragment or dot segments.";

function unknownConditions(raw: unknown) {
  return raw && typeof raw === "object" && Object.keys(raw).some(key =>
    !["method", "path", "headers", "queryParams", "bodyContains"].includes(key));
}

// Old JSONB records predate typed matching rules. Do not turn a malformed
// condition into a non-match, since a non-match can forward a real request.
export function validStoredConditions(raw: unknown) {
  if (unknownConditions(raw)) return false;
  const parsed = UpdateSimulationBody.shape.conditions.safeParse(raw);
  if (!parsed.success) return false;
  const conditions = parsed.data;
  return (!conditions?.headers || validHeaders(conditions.headers)) &&
    (conditions?.path === undefined || validRequestPath(conditions.path.trim()));
}

// Both create and patch pass their parsed copy through the same normalization.
// Never write omitted PATCH fields. Null explicitly clears a saved path.
export async function validateSettings(res: Response, data: SimulationUpdate, rawConditions: unknown) {
  function fail(field: string, hint: string) {
    invalidField(res, field, hint);
    return false;
  }
  if (data.name !== undefined) {
    data.name = data.name.trim();
    if (!data.name) return fail("name", "Enter a simulation name.");
  }
  if (data.targetUrl !== undefined) {
    try { await validateTargetUrl(data.targetUrl); }
    catch { return fail("targetUrl", "Use an allowed HTTP or HTTPS target without embedded credentials."); }
  }
  if (data.dashboardRequestPath != null) {
    data.dashboardRequestPath = data.dashboardRequestPath.trim();
    if (!validRequestPath(data.dashboardRequestPath)) return fail("dashboardRequestPath", pathHint);
  }
  if (data.headers && !validHeaders(data.headers)) return fail("headers", "Use valid, unique HTTP headers without line breaks.");
  if (unknownConditions(rawConditions)) {
    return fail("conditions", "Only method, path, headers, queryParams and bodyContains are supported.");
  }
  const conditions = data.conditions;
  if (conditions?.headers && !validHeaders(conditions.headers)) return fail("conditions.headers", "Use valid, unique HTTP headers without line breaks.");
  if (conditions?.path !== undefined) {
    conditions.path = conditions.path.trim();
    if (!validRequestPath(conditions.path)) return fail("conditions.path", pathHint);
  }
  if (data.allowedOrigins !== undefined) {
    const origins = normalizeOrigins(data.allowedOrigins);
    if (!origins) return fail("allowedOrigins", "Use exact HTTP or HTTPS origins without paths or wildcards.");
    data.allowedOrigins = origins;
  }
  if (data.workflow && data.workflow.reduce((total, step) => total + (step.attempts ?? 1), 0) > 100) {
    return fail("workflow", "Use at most 100 attempts across all steps.");
  }
  return true;
}
