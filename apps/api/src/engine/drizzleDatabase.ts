import { eq, sql } from "drizzle-orm";
import { executionsTable, simulationsTable } from "@workspace/db/schema";
import type { db } from "@workspace/db";
import type { EngineDatabase } from "./execute.js";

export function createDrizzleEngineDatabase(database: typeof db): EngineDatabase {
  return {
    async persistExecution(values) {
      return database.transaction(async (tx) => {
        const [execution] = await tx.insert(executionsTable).values(values).returning();
        const startedAt = execution.createdAt.toISOString();

        // Each attempt may share a stale simulation snapshot. Increment the current
        // row and keep the latest timestamp even when runs finish out of order.
        const [updated] = await tx.update(simulationsTable).set({
          requestCount: sql`${simulationsTable.requestCount} + 1`,
          ...(execution.status === "success"
            ? { successCount: sql`${simulationsTable.successCount} + 1` }
            : { failedCount: sql`${simulationsTable.failedCount} + 1` }),
          lastExecutedAt: sql`greatest(${simulationsTable.lastExecutedAt}, ${startedAt}::timestamptz)`,
          updatedAt: sql`greatest(${simulationsTable.updatedAt}, ${startedAt}::timestamptz)`,
        }).where(eq(simulationsTable.id, execution.simulationId)).returning({ id: simulationsTable.id });
        if (!updated) throw new Error("Simulation unavailable while recording execution");
        return execution;
      });
    },
  };
}
