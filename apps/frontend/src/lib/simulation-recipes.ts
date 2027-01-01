import type { FailureType } from '@workspace/api-client-react';
import type { FormState } from '../simulation-form-types.ts';

export type SimulationRecipe = { id: string; label: string; description: string; patch: { failureType: FailureType } & Pick<FormState, 'name' | 'statusCode' | 'probability'> &
  Partial<Pick<FormState, 'responseBody' | 'latencyMs' | 'timeoutMs'>> };

export const simulationRecipes: SimulationRecipe[] = [
  { id: 'payment-outage', label: 'Payment API outage / 503', description: 'Provider unavailable while charging a customer.', patch: { name: 'Payments · provider outage', failureType: 'http_503', statusCode: '503', responseBody: '{\n  "error": "service_unavailable",\n  "message": "payment provider unavailable"\n}', probability: '100' } },
  { id: 'rate-limit', label: 'Rate limited / 429', description: 'Test backoff with a 30-second retry hint in the JSON body.', patch: { name: 'Rate limit · 429', failureType: 'http_429', statusCode: '429', responseBody: '{\n  "error": "rate_limited",\n  "retryAfter": 30\n}', probability: '100' } },
  { id: 'expired-auth', label: 'Expired authentication / 401', description: 'Force token refresh and sign-in recovery.', patch: { name: 'Auth · expired token', failureType: 'http_401', statusCode: '401', responseBody: '{\n  "error": "invalid_token",\n  "message": "access token expired"\n}', probability: '100' } },
  { id: 'slow-upstream', label: 'Slow upstream / latency', description: 'Add controlled latency without changing status.', patch: { name: 'Upstream · slow response', failureType: 'latency', statusCode: '200', latencyMs: '2500', probability: '100' } },
  { id: 'random-500', label: 'Random 500 errors', description: 'Inject intermittent internal errors.', patch: { name: 'API · random 500', failureType: 'http_500', statusCode: '500', probability: '25' } },
  { id: 'third-party-outage', label: 'Third-party API outage', description: 'Simulate a dependency returning a gateway error.', patch: { name: 'Third-party · outage', failureType: 'http_502', statusCode: '502', probability: '100' } },
  { id: 'network-failure', label: 'Network failure', description: 'Model a connection failure before a response exists.', patch: { name: 'Network · connection failure', failureType: 'connection_failure', statusCode: '', responseBody: '', probability: '100' } },
  { id: 'empty-response', label: 'Empty response', description: 'Return a successful transport with no body.', patch: { name: 'API · empty response', failureType: 'empty_response', statusCode: '200', responseBody: '', probability: '100' } },
  { id: 'malformed-json', label: 'Malformed JSON', description: 'Return an invalid payload to test parsing failures.', patch: { name: 'API · malformed JSON', failureType: 'malformed_json', statusCode: '200', responseBody: '', probability: '100' } },
  { id: 'intermittent-503', label: 'Intermittent 503', description: 'Exercise retry behavior under partial availability.', patch: { name: 'API · intermittent 503', failureType: 'http_503', statusCode: '503', probability: '35' } },
  { id: 'timeout', label: 'Timeout', description: 'Hold the request until the client timeout path fires.', patch: { name: 'Upstream · timeout', failureType: 'timeout', statusCode: '', responseBody: '', timeoutMs: '10000', probability: '100' } },
];

// Replace only the fault settings. Keep the user's target, path, request,
// conditions and custom name. A preset never opts a user into real traffic.
export function applyRecipe(form: FormState, recipe: SimulationRecipe): FormState {
  const useSuggestedName = !form.name.trim() || simulationRecipes.some(item => item.patch.name === form.name);
  return {
    ...form, responseBody: '', latencyMs: '0', timeoutMs: '30000', forwardRequest: false,
    ...recipe.patch, name: useSuggestedName ? recipe.patch.name : form.name,
  };
}
