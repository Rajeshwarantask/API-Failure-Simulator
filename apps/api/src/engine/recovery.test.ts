import { describe, expect, it } from "vitest";
import { recoveryVerdict } from "./recovery.js";

describe("recovery verdict", () => {
  const failed = { status: "failure" } as const;
  const ok = { status: "success" } as const;
  const timeout = { status: "timeout" } as const;
  it.each([
    [[failed, ok], 200, "recovered"],
    [[timeout, ok], 204, "recovered"],
    [[ok, ok], 200, "no_failure"],
    [[failed, ok], null, "simulated_success"],
    [[failed, ok, timeout], null, "failed"],
    [[failed, failed], 401, "authentication_failed"],
    [[failed], null, "failed"],
    [[failed, ok], 304, "failed"],
  ] as const)("classifies %j ending with upstream %s", (attempts, status, outcome) => {
    expect(recoveryVerdict([...attempts], status)).toMatchObject({ outcome, recovered: outcome === "recovered" });
  });
});
