import { sql } from "drizzle-orm";
import { db } from "@workspace/db";

export function getRetentionCutoff(weeks: number) {
  return new Date(Date.now() - weeks * 7 * 86400000);
}

export async function cleanupExpiredData() {
  return db.transaction(async (tx) => {
    await tx.execute(sql`DELETE FROM retry_trials WHERE id IN (SELECT id FROM retry_trials WHERE expires_at < now() - interval '24 hours' ORDER BY expires_at LIMIT 1000 FOR UPDATE SKIP LOCKED)`);
    const contexts = await tx.execute(sql`
      DELETE FROM execution_request_contexts WHERE execution_id IN (
        SELECT execution_id FROM execution_request_contexts WHERE expires_at <= now()
        ORDER BY expires_at LIMIT 1000 FOR UPDATE SKIP LOCKED
      )`);
    const history = await tx.execute(sql`
      DELETE FROM executions WHERE id IN (
        SELECT e.id FROM executions e
        JOIN faultline_users u ON u.id = e.owner_id
        LEFT JOIN teams t ON t.id = e.team_id
        WHERE e.created_at < now() - make_interval(weeks => greatest(1, coalesce(t.retention_weeks, u.retention_weeks)))
        ORDER BY e.created_at LIMIT 1000 FOR UPDATE OF e SKIP LOCKED
      )`);
    return { contexts: contexts.rowCount, executions: history.rowCount };
  });
}
