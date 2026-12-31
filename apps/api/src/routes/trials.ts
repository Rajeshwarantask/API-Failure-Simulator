import { createHash, randomBytes } from "node:crypto";
import { Router, type RequestHandler } from "express";
import { and, desc, eq, sql } from "drizzle-orm";
import { db, trials } from "@workspace/db";
import { CreateTrialBody, GetTrialParams } from "@workspace/api-zod";
import { ensureUser, requireUserId } from "../lib/workspace.js";
import type { AuthenticatedRequest } from "../middleware/auth.js";
import { evaluateTrial, responseAt } from "../engine/trial.js";
import { admission } from "../middleware/admission.js";

const router = Router();
const digest = (key: string) => createHash("sha256").update(key).digest("hex");
type Trial = typeof trials.$inferSelect;
function report({
  id,
  plan,
  arrivals,
  createdAt,
  expiresAt,
  finishedAt,
}: Trial) {
  return {
    id,
    plan,
    createdAt,
    expiresAt,
    ...evaluateTrial(
      plan,
      arrivals,
      Boolean(finishedAt) || expiresAt.getTime() <= Date.now(),
    ),
  };
}

router.post(
  "/trials",
  admission(30, 4),
  async (req: AuthenticatedRequest, res) => {
    const input = CreateTrialBody.strict().safeParse(req.body);
    if (
      !input.success ||
      input.data.statuses.at(-1) !== 200 ||
      input.data.statuses.slice(0, -1).includes(200)
    ) {
      res
        .status(400)
        .json({
          error:
            "Choose 1–9 retryable HTTP errors followed by one 200 and valid assertion limits.",
        });
      return;
    }
    const ownerId = requireUserId(req);
    await ensureUser(ownerId, req.userEmail);
    const key = randomBytes(32).toString("base64url");
    const [trial] = await db
      .insert(trials)
      .values({
        ownerId,
        tokenHash: digest(key),
        plan: input.data,
        expiresAt: sql`now() + interval '10 minutes'`,
      })
      .returning();
    res.status(201).json({ trial: report(trial), key });
  },
);
router.get("/trials", async (req: AuthenticatedRequest, res) => {
  const recent = await db
    .select()
    .from(trials)
    .where(eq(trials.ownerId, requireUserId(req)))
    .orderBy(desc(trials.createdAt))
    .limit(20);
  res.json(recent.map(report));
});
router.get("/trials/:id", async (req: AuthenticatedRequest, res) => {
  const params = GetTrialParams.safeParse(req.params);
  const [trial] = params.success
    ? await db
        .select()
        .from(trials)
        .where(
          and(
            eq(trials.id, params.data.id),
            eq(trials.ownerId, requireUserId(req)),
          ),
        )
    : [];
  if (!trial) {
    res.status(404).json({ error: "Unknown trial" });
    return;
  }
  res.json(report(trial));
});
router.post("/trials/:id/finish", async (req: AuthenticatedRequest, res) => {
  const params = GetTrialParams.safeParse(req.params);
  const [trial] = params.success
    ? await db
        .update(trials)
        .set({ finishedAt: sql`coalesce(finished_at,now())` })
        .where(
          and(
            eq(trials.id, params.data.id),
            eq(trials.ownerId, requireUserId(req)),
          ),
        )
        .returning()
    : [];
  if (!trial) {
    res.status(404).json({ error: "Unknown trial" });
    return;
  }
  res.json(report(trial));
});

// A scoped key only consumes steps. No dashboard access, target resolution or forwarding.
export const consumeAttempt: RequestHandler = async (req, res) => {
  const key = req.header("X-Faultline-Trial");
  const params = GetTrialParams.safeParse(req.params);
  if (!params.success || !key || key.length !== 43) {
    res.status(404).json({ error: "Unknown trial" });
    return;
  }
  const result = await db.transaction(async (tx) => {
    const [row] = await tx
      .select()
      .from(trials)
      .where(
        and(eq(trials.id, params.data.id), eq(trials.tokenHash, digest(key))),
      )
      .for("update");
    if (!row) return { error: 404 } as const;
    const [stamp] = await tx
      .select({
        ms: sql<number>`extract(epoch from clock_timestamp()) * 1000`.mapWith(
          Number,
        ),
      })
      .from(trials)
      .where(eq(trials.id, row.id));
    const now = Math.max(Math.floor(stamp.ms), row.arrivals.at(-1) ?? 0);
    if (
      row.finishedAt ||
      now >= row.expiresAt.getTime() ||
      row.arrivals.length >= 25
    )
      return { error: 410 } as const;
    const arrivals = [...row.arrivals, now];
    await tx
      .update(trials)
      .set({
        arrivals,
        finishedAt: arrivals.length === 25 ? new Date(now) : null,
      })
      .where(eq(trials.id, row.id));
    return {
      status: responseAt(row.plan, row.arrivals.length),
      attempt: arrivals.length,
      gap: row.plan.minGapMs,
    };
  });
  if (result.error) {
    res
      .status(result.error)
      .json({ error: result.error === 404 ? "Unknown trial" : "Trial closed" });
    return;
  }
  res.set("X-Faultline-Attempt", String(result.attempt));
  if (result.status === 429)
    res.set("Retry-After", String(Math.ceil(result.gap / 1000)));
  res
    .status(result.status)
    .json({ attempt: result.attempt, status: result.status });
};
export default router;
