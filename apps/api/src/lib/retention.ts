import { storageProblem } from "./storage-problem.js";
import { logger } from "./logger.js";
import { and, eq, isNull, lt } from "drizzle-orm";
import { db, executionRequestContextsTable, simulationsTable, teamsTable, usersTable } from "@workspace/db";

export function retentionCutoff(weeks: number) {
  const cutoff = new Date();
  cutoff.setDate(cutoff.getDate() - weeks * 7);
  return cutoff;
}

export async function cleanupExpiredData() {
  await db.delete(executionRequestContextsTable).where(lt(executionRequestContextsTable.expiresAt, new Date()));
  if (process.env.FAULTLINE_PAUSE_SIMULATION_RETENTION === "true") return;
  const users = await db.select({ id: usersTable.id, retentionWeeks: usersTable.retentionWeeks }).from(usersTable);
  for (const user of users) {
    await db.delete(simulationsTable).where(and(eq(simulationsTable.ownerId, user.id), isNull(simulationsTable.teamId), lt(simulationsTable.createdAt, retentionCutoff(user.retentionWeeks))));
  }
  const teams = await db.select({ id: teamsTable.id, retentionWeeks: teamsTable.retentionWeeks }).from(teamsTable);
  for (const team of teams) {
    await db.delete(simulationsTable).where(and(eq(simulationsTable.teamId, team.id), lt(simulationsTable.createdAt, retentionCutoff(team.retentionWeeks))));
  }
}

export function startRetentionCleanup() {
  // Preview functions may share the production database. They must not start
  // a second destructive retention job when someone opens a pull request.
  if (process.env.VERCEL_ENV === "preview") return;
  const run = () => void cleanupExpiredData().catch(error => {
    const problem = storageProblem(error);
    logger.error({ code: problem?.code ?? "cleanup_failed", reason: problem?.reason }, "Retention cleanup failed");
  });
  run();
  return setInterval(run, 60 * 60 * 1000).unref();
}

export { retentionCutoff as getRetentionCutoff };
