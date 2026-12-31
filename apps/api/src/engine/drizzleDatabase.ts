import { eq, sql } from "drizzle-orm";
import {
  executionsTable,
  simulationsTable as simulations,
} from "@workspace/db/schema";
import type { db } from "@workspace/db";
import type { EngineDatabase } from "./execute.js";

export function createDrizzleEngineDatabase(
  database: typeof db,
): EngineDatabase {
  return {
    persistExecution(values) {
      return database.transaction(async (tx) => {
        const succeeded = values.status === "success";
        // Update the parent before inserting the FK child. No upstream I/O in this transaction.
        const [parent] = await tx
          .update(simulations)
          .set({
            requestCount: sql`${simulations.requestCount} + 1`,
            successCount: sql`${simulations.successCount} + ${Number(succeeded)}`,
            failedCount: sql`${simulations.failedCount} + ${Number(!succeeded)}`,
            lastExecutedAt: sql`greatest(${simulations.lastExecutedAt}, ${values.createdAt?.toISOString()}::timestamptz)`,
            updatedAt: sql`now()`,
          })
          .where(eq(simulations.id, values.simulationId))
          .returning({ id: simulations.id });
        if (!parent) throw new Error("Simulation no longer exists");
        const [execution] = await tx
          .insert(executionsTable)
          .values(values)
          .returning();
        return execution;
      });
    },
  };
}
