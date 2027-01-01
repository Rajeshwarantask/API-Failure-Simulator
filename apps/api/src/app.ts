import { apiError, handleApiError } from "./lib/api-problem.js";
import express from "express";
import pinoHttp from "pino-http";
import router from "./routes/index.js";
import { logger } from "./lib/logger.js";
import { requireAuth } from "./middleware/auth.js";
import { startRetentionCleanup } from "./lib/retention.js";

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

startRetentionCleanup();
app.use("/api", requireAuth, router);

app.use("/api", (_req, res) => apiError(res, 404, { error: "route_not_found", message: "Unknown API route." }));
app.use(handleApiError);

export default app;
