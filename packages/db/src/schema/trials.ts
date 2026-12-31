import {
  index,
  jsonb,
  pgTable,
  text,
  timestamp,
  uuid,
} from "drizzle-orm/pg-core";
import { usersTable } from "./simulations.js";

export type TrialPlan = {
  statuses: number[];
  maxAttempts: number;
  minGapMs: number;
  deadlineMs: number;
};

export const trials = pgTable(
  "retry_trials",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    ownerId: uuid("owner_id")
      .notNull()
      .references(() => usersTable.id, { onDelete: "cascade" }),
    tokenHash: text("token_hash").notNull(),
    plan: jsonb("plan").$type<TrialPlan>().notNull(),
    arrivals: jsonb("arrivals").$type<number[]>().notNull().default([]),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    finishedAt: timestamp("finished_at", { withTimezone: true }),
  },
  (t) => [
    index("trial_owner_idx").on(t.ownerId, t.createdAt.desc()),
    index("trial_expiry_idx").on(t.expiresAt),
  ],
);
