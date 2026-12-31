import { describe, it, expect } from "vitest";
import { evaluateTrial } from "./trial.js";
const plan = {
  statuses: [503, 429, 200],
  maxAttempts: 3,
  minGapMs: 250,
  deadlineMs: 1000,
};
describe("retry assertions", () => {
  it("keeps an open trial provisional even after success", () => {
    const report = evaluateTrial(plan, [100, 350, 600], false);
    expect(report.verdict).toBe("running");
    expect(report.checks.at(-1)?.result).toBe("pending");
  });
  it("counts only time since the first admitted request and includes boundaries", () => {
    const report = evaluateTrial(plan, [50000, 50250, 51000], true);
    expect(report.verdict).toBe("passed");
    expect(report.attempts.map((a) => a.gapMs)).toEqual([null, 250, 750]);
  });
  it.each([[], [0], [0, 249, 750], [0, 250, 1001], [0, 300, 600, 900]])(
    "rejects incomplete, fast, slow or extra requests %#",
    (...times) => {
      expect(evaluateTrial(plan, times, true).verdict).toBe("failed");
    },
  );
});
