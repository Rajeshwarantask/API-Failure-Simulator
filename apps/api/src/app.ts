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

// Error messages from parsers and database drivers can include request data.
const handleError: express.ErrorRequestHandler = (error, req, res, _next) => {
  if (res.headersSent) { res.destroy(); return; }
  const status = error?.status === 413 ? 413 : error?.status === 400 ? 400 : 500;
  if (status === 500) req.log.error({ requestId: req.id }, "API request failed");
  res.status(status).json({ error: status === 413 ? "Payload too large" : status === 400 ? "Invalid request" : "Internal server error" });
};
app.use(handleError);

export default app;
