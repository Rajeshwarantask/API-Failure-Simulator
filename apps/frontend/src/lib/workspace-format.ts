export const failureOptions = [
  ["none", "No failure"],
  ["http_400", "400 Bad Request"],
  ["http_401", "401 Unauthorized"],
  ["http_403", "403 Forbidden"],
  ["http_404", "404 Not Found"],
  ["http_429", "429 Rate Limited"],
  ["http_500", "500 Internal Error"],
  ["http_502", "502 Bad Gateway"],
  ["http_503", "503 Service Unavailable"],
  ["timeout", "Timeout"],
  ["latency", "Added latency"],
  ["connection_failure", "Connection failure"],
  ["malformed_json", "Malformed JSON"],
  ["empty_response", "Empty response"],
  ["duplicate_response", "Duplicate response"],
] as const;
export function formatDate(value?: string | null) {
  if (!value) return "—";
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? value
    : new Intl.DateTimeFormat("en", {
        month: "short",
        day: "numeric",
        hour: "2-digit",
        minute: "2-digit",
      }).format(date);
}
export function formatNumber(value = 0) {
  return new Intl.NumberFormat("en-US").format(
    Number.isFinite(value) ? value : 0,
  );
}
export function pct(failed: number, total: number) {
  return Number.isFinite(failed) && Number.isFinite(total) && total > 0
    ? `${((failed / total) * 100).toFixed(1)}%`
    : "0.0%";
}
export function errorText(error: unknown) {
  return error instanceof Error
    ? error.message
    : "The API returned an unexpected response.";
}
