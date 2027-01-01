import { Router } from "express";
import { sql } from "drizzle-orm";
import {
  db, executionsTable, simulationsTable, usersTable, teamsTable, teamMembersTable,
  integrationCredentialsTable, executionRequestContextsTable,
} from "@workspace/db";
import { HealthCheckResponse } from "@workspace/api-zod";

const router = Router();

router.get("/healthz", async (_req, res) => {
  res.set("Cache-Control", "no-store");
  // Force PostgreSQL to resolve the same columns and SELECT permissions as
  // the workspace without reading any user data or writing a profile.
  await db.select().from(simulationsTable)
    .leftJoin(executionsTable, sql`false`)
    .leftJoin(usersTable, sql`false`)
    .leftJoin(teamsTable, sql`false`)
    .leftJoin(teamMembersTable, sql`false`)
    .leftJoin(integrationCredentialsTable, sql`false`)
    .leftJoin(executionRequestContextsTable, sql`false`)
    .limit(0);
  res.json(HealthCheckResponse.parse({ status: "ok" }));
});

export default router;
