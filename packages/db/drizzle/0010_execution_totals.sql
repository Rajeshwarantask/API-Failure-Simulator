-- Cover per-simulation outcome counts and recent-history ordering.
CREATE INDEX "executions_simulation_history_idx" ON "executions"
  ("simulation_id", "created_at" DESC, "id" DESC, "status");
