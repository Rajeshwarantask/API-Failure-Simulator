import { describe, expect, it } from "vitest";
import { assessRetries, type Observation } from "./client-retries.js";

const first: Observation = {
  id: 1, attempt: 1, arrival: 100, createdAt: new Date(110), actualLatencyMs: 40,
  method: "GET", url: "/orders", status: "failure", simulatedStatus: 503, upstream: false,
};
const last = {
  ...first, id: 2, attempt: 2, arrival: 250, createdAt: new Date(260),
  status: "success", simulatedStatus: 200, upstream: true,
};
const limits = { maxRetries: 1, minGapMs: 100 };

describe("client retry evidence", () => {
  it("orders by arrival and subtracts engine time before checking the inclusive minimum", () => {
    const report = assessRetries([last, first], limits);
    expect(report.verdict).toBe("pass");
    expect(report.attempts.map(a => a.gapMs)).toEqual([null, 100]);
    expect(assessRetries([first, { ...last, arrival: 249 }], limits).verdict).toBe("fail");
  });

  it.each([
    { upstream: false }, { simulatedStatus: null }, { simulatedStatus: 302 },
    { arrival: 140 }, { arrival: 100 }, { attempt: 1 }, { attempt: 3 },
    { method: "POST" }, { url: "/other" },
  ])("withholds a pass for ambiguous evidence %o", change => {
    expect(assessRetries([first, { ...last, ...change }], limits).verdict).toBe("inconclusive");
  });

  it("distinguishes pending, first success, exhausted and unnecessary retries", () => {
    expect(assessRetries([], limits).verdict).toBe("inconclusive");
    expect(assessRetries([first], limits).verdict).toBe("inconclusive");
    const success = { ...first, status: "success", upstream: true, simulatedStatus: 200 };
    expect(assessRetries([success], limits).verdict).toBe("inconclusive");
    expect(assessRetries([success, last], limits).verdict).toBe("fail");
    expect(assessRetries([first, { ...last, status: "timeout", simulatedStatus: null }], limits).verdict).toBe("fail");
    expect(assessRetries([first, last], { ...limits, maxRetries: 0 }).verdict).toBe("fail");
  });
});
