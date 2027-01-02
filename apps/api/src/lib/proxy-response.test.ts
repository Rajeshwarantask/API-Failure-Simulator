import { expect, it } from "vitest";
import { upstreamFailure } from "./proxy-response.js";

it("preserves the gateway error contracts without upstream exception details", () => {
  const timeout = upstreamFailure(true);
  expect(timeout.status).toBe(504);
  expect(JSON.parse(timeout.body)).toEqual({ error: "upstream_timeout" });
  const unavailable = upstreamFailure(false);
  expect(unavailable.status).toBe(502);
  expect(JSON.parse(unavailable.body)).toEqual({
    error: "upstream_request_failed", code: "upstream_request_failed",
    message: "The upstream request failed.",
  });
});
