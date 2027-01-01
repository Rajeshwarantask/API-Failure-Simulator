import type { Response } from "express";

export function sendUpstreamTimeout(res: Response, rule = "none"): void {
  res.status(504);
  res.setHeader("x-simulator-rule", rule);
  res.json({ error: "upstream_timeout" });
}
