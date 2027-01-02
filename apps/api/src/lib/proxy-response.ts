// Produce the gateway response before persistence. A local timeout or
// connection drop never calls this helper and has no HTTP status.
export function upstreamFailure(timedOut: boolean) {
  return timedOut
    ? { status: 504, body: JSON.stringify({ error: "upstream_timeout" }) }
    : {
        status: 502,
        body: JSON.stringify({
          error: "upstream_request_failed",
          message: "The upstream request failed.",
          code: "upstream_request_failed",
        }),
      };
}
