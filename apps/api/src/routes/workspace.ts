import { apiError } from "../lib/api-problem.js";
import { Router } from "express";
import { and, eq } from "drizzle-orm";
import { db, teamMembersTable, teamsTable, usersTable } from "@workspace/db";
import { getRetentionCutoff } from "../lib/retention.js";
import { requireUserId, ensureUser, hashTeamCodeValue } from "../lib/workspace.js";
import type { AuthenticatedRequest } from "../middleware/auth.js";

const router = Router();

router.get("/workspace", async (req: AuthenticatedRequest, res) => {
  const userId = requireUserId(req);
  await ensureUser(userId, req.userEmail, req.userName);
  const [user] = await db.select({ displayName: usersTable.displayName, email: usersTable.email, retentionWeeks: usersTable.retentionWeeks }).from(usersTable).where(eq(usersTable.id, userId)).limit(1);
  const memberships = await db.select({ id: teamsTable.id, name: teamsTable.name, ownerId: teamsTable.ownerId, retentionWeeks: teamsTable.retentionWeeks, createdAt: teamsTable.createdAt }).from(teamMembersTable).innerJoin(teamsTable, eq(teamsTable.id, teamMembersTable.teamId)).where(eq(teamMembersTable.userId, userId));
  res.json({ userId, name: user?.displayName ?? null, email: user?.email ?? req.userEmail ?? null, retentionWeeks: user?.retentionWeeks ?? 2, personalDeletionDate: getRetentionCutoff(user?.retentionWeeks ?? 2), teams: memberships.map(team => ({ ...team, deletionDate: getRetentionCutoff(team.retentionWeeks) })) });
});

router.post("/teams", async (req: AuthenticatedRequest, res) => {
  const userId = requireUserId(req);
  const name = typeof req.body?.name === "string" ? req.body.name.trim() : "";
  const code = typeof req.body?.code === "string" ? req.body.code.trim() : "";
  if (name.length < 2 || code.length < 6) { apiError(res, 400, { error: "Team name and a team code of at least 6 characters are required." }); return; }
  await ensureUser(userId, req.userEmail);
  const codeHash = await hashTeamCodeValue(code);
  const team = await db.transaction(async tx => {
    // Keep the non-null legacy column compatible without saving a second copy of the key.
    const [created] = await tx.insert(teamsTable).values({ name, teamCode: "", codeHash, ownerId: userId })
      .onConflictDoNothing({ target: teamsTable.codeHash })
      .returning({ id: teamsTable.id, name: teamsTable.name, ownerId: teamsTable.ownerId, createdAt: teamsTable.createdAt });
    if (created) await tx.insert(teamMembersTable).values({ teamId: created.id, userId });
    return created;
  });
  if (!team) { apiError(res, 409, { error: "Choose a different team key." }); return; }
  res.status(201).json(team);
});

router.post("/teams/join", async (req: AuthenticatedRequest, res) => {
  const userId = requireUserId(req);
  const code = typeof req.body?.code === "string" ? req.body.code.trim() : "";
  if (code.length < 6) { apiError(res, 400, { error: "A valid team code is required." }); return; }
  await ensureUser(userId, req.userEmail);
  const [team] = await db.select({ id: teamsTable.id, name: teamsTable.name, ownerId: teamsTable.ownerId, createdAt: teamsTable.createdAt }).from(teamsTable).where(eq(teamsTable.codeHash, await hashTeamCodeValue(code))).limit(1);
  if (!team) { apiError(res, 404, { error: "Team not found." }); return; }
  await db.insert(teamMembersTable).values({ teamId: team.id, userId }).onConflictDoNothing();
  res.json(team);
});

export default router;
