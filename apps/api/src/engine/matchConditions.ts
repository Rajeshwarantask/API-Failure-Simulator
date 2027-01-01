import type { Conditions, RequestOverrides } from "./types.js";

// Keep only the outcome of each configured check. Redacted headers and capped
// request bodies cannot safely or reliably be matched again during replay.
export function evaluateConditions(
  conditions: Conditions,
  request: Pick<RequestOverrides, "method" | "headers" | "queryParams" | "requestBody">,
  targetUrl: string,
): Record<string, boolean> {
  const checks: Record<string, boolean> = {};
  if (conditions.method) checks.Method = conditions.method.toUpperCase() === request.method;
  if (conditions.path) {
    const configuredPath = conditions.path.trim().replace(/\/$/, "") || "/";
    const requestPath = new URL(targetUrl).pathname.replace(/\/$/, "") || "/";
    checks.Path = requestPath === configuredPath;
  }
  if (conditions.headers && Object.keys(conditions.headers).length) {
    const headers = new Map(Object.entries(request.headers ?? {}).map(([name, value]) => [name.toLowerCase(), value]));
    checks.Headers = Object.entries(conditions.headers).every(([key, value]) => headers.get(key.toLowerCase()) === value);
  }
  if (conditions.queryParams && Object.keys(conditions.queryParams).length) {
    checks.Query = Object.entries(conditions.queryParams).every(([key, value]) => request.queryParams?.[key] === value);
  }
  if (conditions.bodyContains) checks.Body = (request.requestBody ?? "").includes(conditions.bodyContains);
  return checks;
}
