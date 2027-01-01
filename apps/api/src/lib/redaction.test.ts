import { expect, it } from "vitest";
import { redactBody, redactExecutionData, redactUrl } from "./redaction.js";

it("masks repeated, encoded and nested credential names without losing safe fields", () => {
  const query = new URL(redactUrl("https://example.test/?api%5Fkey=one&api_key=two&limit=3")).searchParams;
  expect(query.getAll("api_key")).toEqual(["[REDACTED]"]);
  expect(query.get("limit")).toBe("3");
  expect(redactBody("username=demo&client_secret=fixture")).toBe("username=demo&client_secret=%5BREDACTED%5D");
  expect(redactBody('{"password":"fixture"')).toBe("[REDACTED]");
  const date = new Date();
  const row = { date, responseBody: '[{"accessToken":"fixture","value":2}]', headers: { "X-API-Key": "fixture" } };
  const safe = redactExecutionData(row);
  expect(safe.date).toBe(date);
  expect(JSON.parse(safe.responseBody)).toEqual([{ accessToken: "[REDACTED]", value: 2 }]);
  expect(safe.headers["X-API-Key"]).toBe("[REDACTED]");
  expect(row.headers["X-API-Key"]).toBe("fixture");
});
