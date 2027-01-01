import { storageProblem } from "./storage-problem.js";
import type { Response, ErrorRequestHandler } from "express";
import type { ApiProblem } from "@workspace/api-zod";

const categories: Record<number, string> = {
  400: "invalid_request", 401: "unauthorized", 403: "forbidden", 404: "not_found",
  405: "method_not_allowed", 409: "conflict", 410: "expired", 412: "precondition_failed",
  413: "payload_too_large", 415: "unsupported_media_type", 422: "unprocessable_request",
  429: "too_many_requests", 500: "internal_error", 502: "upstream_request_failed", 504: "upstream_timeout",
};

// Only FaultLine-generated problems go through this helper. The proxy must
// preserve the application's own error body, even if its HTTP status is 4xx.
type ProblemInput = Pick<ApiProblem, "error"> & Partial<ApiProblem> & { executions?: unknown[] };

export function apiError(res: Response, status: number, details: ProblemInput) {
  const body: ApiProblem = {
    ...details,
    code: details.code ?? (details.message ? details.error : categories[status] ?? "api_error"),
    message: details.message ?? details.error,
  };
  res.status(status).json(body);
}

const hints: Record<string, string> = {
  id: "Use a positive integer ID up to 2147483647.",
  name: "Enter a simulation name.",
  targetUrl: "Enter a valid HTTP or HTTPS target URL.",
  method: "Choose GET, POST, PUT, PATCH or DELETE.",
  failureType: "Choose a supported failure mode.",
  statusCode: "Enter a final HTTP status from 200 to 599.",
  seed: "Enter a whole number from 0 to 4294967295.",
  latencyMs: "Enter a whole number of milliseconds from 0 to 120000.",
  timeoutMs: "Enter a whole number of milliseconds from 0 to 120000.",
  forwardTimeoutMs: "Enter a whole number of milliseconds from 0 to 120000.",
  attempts: "Enter a whole number of attempts from 1 to 100.",
  workflowAttempt: "Select a saved attempt from 1 to 100.",
  probability: "Enter a probability from 0 to 100.",
  workflow: "Provide up to 100 valid workflow steps.",
  headers: "Provide a JSON object whose header values are strings.",
  queryParams: "Provide a JSON object whose query values are strings.",
  allowedOrigins: "Provide up to 100 exact browser origins.",
  dashboardRequestPath: "Enter a relative path up to 2048 characters or null to clear it.",
  pathSuffix: "Enter a relative path up to 2048 characters.",
  conditions: "Use method, path, headers, queryParams or bodyContains for matching.",
};

export function invalidField(res: Response, field: string, hint: string) {
  apiError(res, 400, { code: "invalid_field", field, error: field + ": " + hint });
}

export function invalidInput(res: Response, error: { issues: { path: PropertyKey[] }[] }) {
  // Never include raw parser messages, submitted values or user-defined map keys.
  const [root, item, nested] = error.issues[0]?.path ?? [];
  const field = typeof root === "string" ? root : "body";
  let name = field;
  let key = field;
  if (field === "workflow" && typeof item === "number") {
    name += "[" + item + "]";
    if (typeof nested === "string") { key = nested; name += "." + key; }
  } else if (field === "conditions" && typeof item === "string") {
    key = item;
    name += "." + key;
  }
  const hint = key.endsWith("Id") ? hints.id : hints[key];
  invalidField(res, name, hint ?? "Check this field's type and permitted values.");
}

export class InvalidStoredConditions extends Error {}

export const handleApiError: ErrorRequestHandler = (error, req, res, _next) => {
  if (res.headersSent) { res.destroy(); return; }
  if (error instanceof InvalidStoredConditions) {
    return apiError(res, 422, { field: "conditions", error: "invalid_saved_conditions",
      message: "Edit the simulation and correct its matching rules before running it." });
  }
  if (error?.status === 413) return apiError(res, 413, { error: "Payload too large" });
  if (error?.status === 415) return apiError(res, 415, { error: "Unsupported request encoding or content type." });
  if (error?.type === "entity.parse.failed") return apiError(res, 400, { code: "invalid_json", error: "Send a valid JSON body." });
  if (error?.status === 400) return apiError(res, 400, { error: "Invalid request" });
  const database = storageProblem(error);
  if (database) {
    req.log?.error({ requestId: req.id, code: database.code, reason: database.reason }, "Workspace storage failed");
    res.set("Cache-Control", "no-store");
    return apiError(res, 503, { error: database.code, message: database.message });
  }
  req.log?.error({ requestId: req.id }, "API request failed");
  apiError(res, 500, { error: "Internal server error" });
};
