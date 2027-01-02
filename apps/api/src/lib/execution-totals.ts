import { desc, eq, sql } from "drizzle-orm";
import { db, executionsTable, simulationsTable } from "@workspace/db";
import { simulationAccess } from "./workspace.js";
import { StorageTransactionError } from "./storage-problem.js";

type Reader = Pick<typeof db, "select">;

// Count only persisted attempts. The left join keeps simulations with no runs.
// Outcome comes from the engine (a malformed HTTP 200 can still be a failure).
function counts() {
  return {
    requestCount: sql<number>`count(${executionsTable.id})`.mapWith(Number),
    failedCount: sql<number>`count(*) filter (where ${executionsTable.status} in ('failure', 'timeout'))`.mapWith(Number),
    successCount: sql<number>`count(*) filter (where ${executionsTable.status} = 'success')`.mapWith(Number),
    lastExecutedAt: sql<Date | null>`max(${executionsTable.createdAt})`.mapWith(executionsTable.createdAt),
  };
}

export async function measuredSimulations(userId: string, id?: number, reader: Reader = db) {
  const rows = await reader.select({ simulation: simulationsTable, ...counts() })
    .from(simulationsTable)
    .leftJoin(executionsTable, eq(executionsTable.simulationId, simulationsTable.id))
    .where(simulationAccess(userId, id))
    .groupBy(simulationsTable.id)
    .orderBy(desc(simulationsTable.updatedAt), desc(simulationsTable.id));
  return rows.map(({ simulation, ...totals }) => ({ ...simulation, ...totals }));
}

// One snapshot keeps recent history and counts consistent during concurrent runs.
async function snapshot<T>(read: (reader: Reader) => Promise<T>) {
  try {
    return await db.transaction(read, { isolationLevel: "repeatable read", accessMode: "read only" });
  } catch (cause) {
    // Pool acquisition can fail before Drizzle wraps a query.
    throw new StorageTransactionError("Workspace read failed", { cause });
  }
}

export function dashboardSnapshot(userId: string) {
  return snapshot(async reader => {
    const simulations = await reader.select({ enabled: simulationsTable.enabled, ...counts() })
      .from(simulationsTable)
      .leftJoin(executionsTable, eq(executionsTable.simulationId, simulationsTable.id))
      .where(simulationAccess(userId))
      .groupBy(simulationsTable.id);
    const recent = await reader.select({ execution: executionsTable }).from(executionsTable)
      .innerJoin(simulationsTable, eq(executionsTable.simulationId, simulationsTable.id))
      .where(simulationAccess(userId))
      .orderBy(desc(executionsTable.createdAt), desc(executionsTable.id)).limit(8);
    return { simulations, recent: recent.map(row => row.execution) };
  });
}

export function simulationSnapshot(userId: string, id: number) {
  return snapshot(async reader => {
    const [simulation] = await measuredSimulations(userId, id, reader);
    if (!simulation) return null;
    const executions = await reader.select().from(executionsTable)
      .where(eq(executionsTable.simulationId, id))
      .orderBy(desc(executionsTable.createdAt), desc(executionsTable.id)).limit(20);
    return { simulation, executions };
  });
}
