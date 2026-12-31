import express from "express";
import pinoHttp from "pino-http";
import { consumeAttempt } from "./routes/trials.js";
import router from "./routes/index.js";
import { logger } from "./lib/logger.js";
import { admission } from "./middleware/admission.js";
import { requireAuth } from "./middleware/auth.js";
import { db } from "@workspace/db";
import { sql } from "drizzle-orm";
import healthRouter from "./routes/health.js";
import { cleanupExpiredData } from "./lib/retention.js";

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
app.disable("x-powered-by");
app.use("/api", healthRouter);
app.get("/api/readyz", async (_req, res) => {
  try {
    await db.execute(
      sql`select 1 from execution_request_contexts, retry_trials limit 0`,
    );
    if (!process.env.SUPABASE_URL)
      throw new Error("Authentication unavailable");
    res.json({ status: "ok" });
  } catch {
    res.status(503).json({ status: "unavailable" });
  }
});
app.get("/api/internal/retention", async (req, res) => {
  if (
    !process.env.CRON_SECRET ||
    req.header("authorization") !== "Bearer " + process.env.CRON_SECRET
  ) {
    res.status(401).json({ error: "Unauthorized" });
    return;
  }
  res.json(await cleanupExpiredData());
});

app.use(
  "/api",
  (_req, res, next) => {
    res.set("Cache-Control", "private, no-store");
    next();
  },
  admission(600, 48),
);
app.use(express.json({ limit: "256kb" }));
app.use(express.urlencoded({ extended: true }));

app.post("/api/trials/:id/attempt", admission(120, 25), consumeAttempt);
app.use("/api", requireAuth);
app.use("/api/teams", admission(20, 8));
app.use("/api/simulations/:id/integration/token", admission(12, 4));
app.use("/api/proxy", admission(120, 16));
app.use("/api", router);

const onError: express.ErrorRequestHandler = (error, req, res, next) => {
  if (res.headersSent) return next(error);
  const status =
    error.status === 413
      ? 413
      : error.status === 400
        ? 400
        : error.code === "23505"
          ? 409
          : 500;
  req.log.error({ status, requestId: req.id }, "Request failed");
  res.status(status).json({
    error:
      status === 413
        ? "Payload too large"
        : status === 400
          ? "Invalid request"
          : status === 409
            ? "Resource conflict"
            : "Internal server error",
    requestId: req.id,
  });
};
app.use(onError);

export default app;
