import type { RequestHandler } from "express";
import type { AuthenticatedRequest } from "./auth.js";

// Bound local memory and CPU even when the shared ingress limiter is unavailable.
export function admission(
  limit: number,
  maxActive: number,
  clock = Date.now,
): RequestHandler {
  const buckets = new Map<string, number>();
  let resetAt = clock() + 60_000;
  let active = 0;
  return (req, res, next) => {
    const now = clock();
    if (now >= resetAt) {
      buckets.clear();
      resetAt = now + 60_000;
    }
    const identity =
      (req as AuthenticatedRequest).userId ?? req.ip ?? "anonymous";
    const used = buckets.get(identity) ?? 0;
    if (used >= limit || (!used && buckets.size >= 10000)) {
      res
        .set("Retry-After", String(Math.ceil((resetAt - now) / 1000)))
        .status(429)
        .json({ error: "Request limit reached" });
      return;
    }
    if (active >= maxActive) {
      res.set("Retry-After", "2").status(503).json({ error: "Server busy" });
      return;
    }
    buckets.set(identity, used + 1);
    active++;
    res.once("close", () => {
      active--;
    });
    next();
  };
}
