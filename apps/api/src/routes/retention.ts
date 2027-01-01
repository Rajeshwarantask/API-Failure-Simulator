import { databaseId } from "../lib/request-validation.js";
import { apiError } from "../lib/api-problem.js";
import { Router } from "express";
import { and, eq } from "drizzle-orm";
import { db, teamMembersTable, teamsTable, usersTable } from "@workspace/db";
import { ensureUser, requireUserId } from "../lib/workspace.js";
import { getRetentionCutoff } from "../lib/retention.js";
import type { AuthenticatedRequest } from "../middleware/auth.js";

const router = Router();

router.patch("/workspace/retention", async (req: AuthenticatedRequest, res) => {
  const userId = requireUserId(req);
  const weeks = req.body?.weeks;
  const teamId = databaseId(req.body?.teamId);
  if (req.body?.teamId != null && teamId === null) {
    apiError(res, 400, { field: "teamId", error: "invalid_team_id", message: "Use a valid team ID." }); return;
  }
  if (![1, 2].includes(weeks)) {
    apiError(res, 400, { error: "Retention must be exactly 1 or 2 weeks." }); return;
  }
  await ensureUser(userId, req.userEmail);
  if (teamId === null) {
    await db.update(usersTable).set({ retentionWeeks: weeks, updatedAt: new Date() }).where(eq(usersTable.id, userId));
    res.json({ weeks, deletionDate: getRetentionCutoff(weeks) }); return;
  }
  const [team] = await db.select({ ownerId: teamsTable.ownerId }).from(teamsTable).innerJoin(teamMembersTable, eq(teamMembersTable.teamId, teamsTable.id)).where(and(eq(teamsTable.id, teamId), eq(teamMembersTable.userId, userId))).limit(1);
  if (!team) { apiError(res, 403, { error: "You are not a member of that team." }); return; }
  if (team.ownerId !== userId) { apiError(res, 403, { error: "Only the team owner can change shared retention." }); return; }
  await db.update(teamsTable).set({ retentionWeeks: weeks }).where(eq(teamsTable.id, teamId));
  res.json({ weeks, deletionDate: getRetentionCutoff(weeks) });
});

export default router;
