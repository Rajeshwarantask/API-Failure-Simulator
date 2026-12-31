import { Router } from "express";
import { and, desc, eq, lt, sql } from "drizzle-orm";
import { db, simulationsTable as s, executionsTable as e } from "@workspace/db";
import {
  GetOverviewResponse,
  ListActivityQueryParams,
  ListActivityResponse,
} from "@workspace/api-zod";
import { requireUserId, simulationAccess } from "../lib/workspace.js";
import type { AuthenticatedRequest } from "../middleware/auth.js";

const router = Router();

// Never fetch bodies, snapshots or headers on the polling path.
function activity(
  conn: Pick<typeof db, "select">,
  userId: string,
  before?: number,
) {
  return conn
    .select({
      id: e.id,
      method: e.method,
      url: e.url,
      failureType: e.failureType,
      source: e.source,
      simulatedStatus: e.simulatedStatus,
      actualLatencyMs: e.actualLatencyMs,
      status: e.status,
      createdAt: e.createdAt,
    })
    .from(e)
    .innerJoin(s, eq(s.id, e.simulationId))
    .where(and(simulationAccess(userId), before ? lt(e.id, before) : undefined))
    .orderBy(desc(e.id))
    .limit(32);
}

router.get("/dashboard/overview", async (req: AuthenticatedRequest, res) => {
  const userId = requireUserId(req);
  const result = await db.transaction(
    async (tx) => {
      const [totals] = await tx
        .select({
          totalSimulations: sql`count(*)`.mapWith(Number),
          activeSimulations: sql`count(*) filter (where ${s.enabled})`.mapWith(
            Number,
          ),
          requestsExecuted: sql`coalesce(sum(${s.requestCount}),0)`.mapWith(
            Number,
          ),
          successfulRequests: sql`coalesce(sum(${s.successCount}),0)`.mapWith(
            Number,
          ),
          failedRequests: sql`coalesce(sum(${s.failedCount}),0)`.mapWith(
            Number,
          ),
        })
        .from(s)
        .where(simulationAccess(userId));
      const simulations = await tx
        .select({
          id: s.id,
          name: s.name,
          method: s.method,
          enabled: s.enabled,
          probability: s.probability,
          failureType: s.failureType,
        })
        .from(s)
        .where(simulationAccess(userId))
        .orderBy(desc(s.updatedAt), desc(s.id))
        .limit(6);
      const recentRuns = await activity(tx, userId);
      return { ...totals, simulations, recentRuns };
    },
    { isolationLevel: "repeatable read", accessMode: "read only" },
  );
  res.json(GetOverviewResponse.parse(result));
});

router.get("/dashboard/activity", async (req: AuthenticatedRequest, res) => {
  const params = ListActivityQueryParams.safeParse(req.query);
  if (!params.success) {
    res.status(400).json({ error: "Invalid activity cursor" });
    return;
  }
  const rows = await activity(db, requireUserId(req), params.data.beforeId);
  res.json(ListActivityResponse.parse(rows));
});

export default router;
