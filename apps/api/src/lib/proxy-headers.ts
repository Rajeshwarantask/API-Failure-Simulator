const allowedIncomingHeaders = [
  "accept",
  "content-type",
  "cookie",
  "authorization",
  "user-agent",
  "x-request-id",
] as const;

export function proxyHeaders(
  configured: Record<string, string> | null | undefined,
  incoming: Record<string, unknown>,
): Record<string, string> {
  const outgoing = new Headers(configured ?? {});
  outgoing.delete("x-faultline-run-id");
  outgoing.delete("x-faultline-attempt");
  const received = new Headers();

  for (const [key, value] of Object.entries(incoming)) {
    if (
      allowedIncomingHeaders.includes(
        key.toLowerCase() as (typeof allowedIncomingHeaders)[number],
      ) &&
      (typeof value === "string" || (key.toLowerCase() === "cookie" && Array.isArray(value)))
    ) {
      received.set(key, Array.isArray(value) ? value.join("; ") : value);
    }
  }

  for (const name of allowedIncomingHeaders) {
    const value = received.get(name);
    if (value !== null) outgoing.set(name, value);
  }

  return Object.fromEntries(outgoing.entries());
}

// Fetch has already decoded the body. Express owns framing for the new
// connection and FaultLine owns the browser origin policy.
const excludedResponseHeaders = new Set([
  "connection", "keep-alive", "proxy-authenticate", "proxy-authorization",
  "proxy-connection", "te", "trailer", "transfer-encoding", "upgrade",
  "content-length", "content-encoding", "content-md5", "digest", "content-digest",
  "etag", "set-cookie",
]);

export function upstreamResponseHeaders(headers: Headers, preserve: boolean) {
  const output: Record<string, string | string[]> = {};
  const nominated = new Set((headers.get("connection") ?? "").toLowerCase().split(",").map(name => name.trim()));
  headers.forEach((value, name) => {
    if (nominated.has(name) || excludedResponseHeaders.has(name) ||
        name.startsWith("access-control-") || name === "x-faultline-execution-id" || name.startsWith("x-simulator-")) return;
    if (preserve || name === "content-type") output[name] = value;
  });
  // A comma can occur inside a cookie expiry date. Keep each field separate.
  if (preserve && !nominated.has("set-cookie")) {
    const cookies = headers.getSetCookie();
    if (cookies.length) output["set-cookie"] = cookies;
  }
  return output;
}
