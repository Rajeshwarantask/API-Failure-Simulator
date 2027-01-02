import { apiError, handleApiError } from "./lib/api-problem.js";
import express from "express";
import pinoHttp from "pino-http";
import router from "./routes/index.js";
import { logger } from "./lib/logger.js";
import { requireAuth } from "./middleware/auth.js";
import { cleanupExpiredData } from "./lib/retention.js";
import { timingSafeEqual } from "node:crypto";

const app = express();

app.use(
  pinoHttp({
    logger,
    serializers: {
      req(req) {
        return {
          id: req.id,
          method: req.method,
          url: req.url?.split("?")[0],
        };
      },
      res(res) {
        return {
          statusCode: res.statusCode,
        };
      },
    },
  }),
);
app.use(express.json({ limit: "256kb" }));
app.use(express.urlencoded({ extended: true }));

// A serverless cold start must never run destructive maintenance. Vercel
// sends the deployment's CRON_SECRET only with its scheduled request.
app.get("/api/cron/retention", async (req, res) => {
  res.set("Cache-Control", "no-store");
  const secret = process.env.CRON_SECRET;
  if (process.env.VERCEL_ENV !== "production" || !secret || req.method !== "GET") {
    return res.sendStatus(404);
  }
  const expected = Buffer.from("Bearer " + secret);
  const supplied = Buffer.from(req.header("authorization") ?? "");
  if (expected.length !== supplied.length || !timingSafeEqual(expected, supplied)) {
    return res.sendStatus(401);
  }
  await cleanupExpiredData();
  return res.sendStatus(204);
});

app.use("/api", requireAuth, router);

app.use("/api", (_req, res) => apiError(res, 404, { error: "route_not_found", message: "Unknown API route." }));
app.use(handleApiError);

export default app;
