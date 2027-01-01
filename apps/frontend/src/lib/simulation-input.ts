import type { FailureType, HttpMethod, SimulationInput } from '@workspace/api-client-react';
import type { FormState } from '../simulation-form-types.ts';
import { validDashboardPath } from './dashboard-run.ts';
import { browserOrigin } from './client-connection.ts';

export const methods = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'] as const satisfies readonly HttpMethod[];

function parseMethod(value: string) {
  const method = methods.find(item => item === value);
  if (!method) throw new Error('Choose a supported HTTP method.');
  return method;
}

function parseJson(text: string, field: string): unknown {
  try { return JSON.parse(text); }
  catch { throw new Error(field + ' must contain valid JSON.'); }
}

function stringMap(text: string, field: string) {
  const parsed = parseJson(text.trim() || '{}', field);
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed) ||
      Object.values(parsed).some(value => typeof value !== 'string')) {
    throw new Error(field + ' must be a JSON object with string values.');
  }
  return Object.fromEntries<string>(Object.entries(parsed));
}

function milliseconds(value: string, field: string) {
  const amount = Number(value);
  if (!value.trim() || !Number.isInteger(amount) || amount < 0 || amount > 120000) {
    throw new Error(field + ' must be a whole number from 0 to 120000 ms.');
  }
  return amount;
}

function optionalPath(value: string, label: string) {
  const path = value.trim();
  if (path && !validDashboardPath(path)) throw new Error(label + ' must begin with / and contain no query, fragment or dot segments.');
  return path;
}

export function simulationInput(form: FormState, failureType: FailureType): SimulationInput {
  const name = form.name.trim();
  if (!name) throw new Error('A simulation name is required.');
  let target: URL;
  try { target = new URL(form.targetUrl.trim()); }
  catch { throw new Error('Enter a valid HTTP or HTTPS target URL.'); }
  if (!['http:', 'https:'].includes(target.protocol) || target.username || target.password) {
    throw new Error('Use HTTP or HTTPS without credentials in the target URL.');
  }

  const probability = Number(form.probability);
  if (!form.probability.trim() || !Number.isFinite(probability) || probability < 0 || probability > 100) {
    throw new Error('Probability must be between 0 and 100.');
  }
  const allowedOrigins = form.allowedOrigins.split(/[\n,]/).filter(item => item.trim()).map(item => {
    const origin = browserOrigin(item);
    if (!origin) throw new Error('Allowed origins must be HTTP or HTTPS origins without paths.');
    return origin;
  });
  if (form.requestBody.trim()) parseJson(form.requestBody, 'Request body');
  const isHttpFault = failureType.startsWith('http_');
  const responseShape = failureType === 'empty_response' || failureType === 'malformed_json';
  const statusCode = isHttpFault ? Number(failureType.slice(5)) : responseShape ? Number(form.statusCode || 200) : undefined;
  const responseBody = form.responseBody.trim() ? form.responseBody : null;
  if (isHttpFault && responseBody) parseJson(responseBody, 'Response body');

  return {
    name, description: form.description, targetUrl: target.href,
    dashboardRequestPath: optionalPath(form.dashboardRequestPath, 'Dashboard request path') || null,
    method: parseMethod(form.method), headers: stringMap(form.headers, 'Headers'),
    queryParams: stringMap(form.queryParams, 'Query parameters'), requestBody: form.requestBody,
    conditions: {
      method: form.conditionMethod ? parseMethod(form.conditionMethod) : undefined,
      path: optionalPath(form.conditionPath, 'Match path') || undefined,
      headers: stringMap(form.conditionHeaders, 'Matching headers'),
      queryParams: stringMap(form.conditionQueryParams, 'Matching query parameters'),
      bodyContains: form.conditionBodyContains || undefined,
    },
    failureType, statusCode,
    responseBody, probability, latencyMs: milliseconds(form.latencyMs, 'Latency'),
    timeoutMs: milliseconds(form.timeoutMs, 'Timeout'),
    forwardRequest: form.forwardRequest, forwardTimeoutMs: milliseconds(form.forwardTimeoutMs, 'Forward timeout'),
    preserveHeaders: form.preserveHeaders, allowedOrigins: [...new Set(allowedOrigins)], enabled: form.enabled,
  };
}
