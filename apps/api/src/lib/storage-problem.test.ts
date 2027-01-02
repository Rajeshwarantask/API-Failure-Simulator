import { describe, expect, it } from "vitest";
import { DrizzleQueryError } from "drizzle-orm";
import { storageProblem } from "./storage-problem.js";

describe("safe database diagnostics", () => {
  it.each([
    ["42703", "database_schema"], ["42P01", "database_schema"], ["28P01", "database_access"],
    ["42501", "database_access"], ["SELF_SIGNED_CERT_IN_CHAIN", "database_tls"],
    ["ERR_TLS_CERT_ALTNAME_INVALID", "database_tls"], ["ECONNREFUSED", "database_unavailable"],
    ["53300", "database_unavailable"],
  ])("classifies wrapped %s without leaking connection details", (reason, code) => {
    const cause = Object.assign(new Error("private-host"), { code: reason });
    const problem = storageProblem(new DrizzleQueryError("private-query", ["private-key"], cause));
    expect(problem).toMatchObject({ code, reason });
    expect(JSON.stringify(problem)).not.toContain("private");
  });
  it("leaves unrelated network and unexpected errors to their original handlers", () => {
    expect(storageProblem(Object.assign(new Error(), { code: "ECONNREFUSED" }))).toBeUndefined();
    expect(storageProblem(new Error("unexpected"))).toBeUndefined();
  });
});
