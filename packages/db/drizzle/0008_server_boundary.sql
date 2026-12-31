-- Browser roles use the HTTP API only. Runtime uses the application table owner.
ALTER TABLE public.faultline_users ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE public.teams ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE public.team_members ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE public.simulations ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE public.executions ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE public.integration_credentials ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE public.execution_request_contexts ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
REVOKE ALL ON TABLE public.faultline_users, public.teams, public.team_members, public.simulations, public.executions, public.integration_credentials, public.execution_request_contexts FROM PUBLIC, anon, authenticated;
--> statement-breakpoint
CREATE INDEX executions_history_idx ON executions (simulation_id, created_at DESC, id DESC);
--> statement-breakpoint
CREATE INDEX executions_recent_idx ON executions (created_at DESC, id DESC);
--> statement-breakpoint
CREATE INDEX simulations_owner_idx ON simulations (owner_id, updated_at DESC);
--> statement-breakpoint
CREATE INDEX simulations_team_idx ON simulations (team_id, updated_at DESC);
--> statement-breakpoint
CREATE INDEX members_user_idx ON team_members (user_id, team_id);
--> statement-breakpoint
CREATE INDEX contexts_expiry_idx ON execution_request_contexts (expires_at);
--> statement-breakpoint
CREATE INDEX credentials_latest_idx ON integration_credentials (simulation_id, created_at DESC, id DESC);
--> statement-breakpoint
ALTER TABLE simulations ADD CONSTRAINT valid_probability CHECK (probability BETWEEN 0 AND 100) NOT VALID, ADD CONSTRAINT valid_timings CHECK (latency_ms >= 0 AND timeout_ms >= 0 AND forward_timeout_ms >= 0) NOT VALID;
--> statement-breakpoint
ALTER TABLE teams ALTER COLUMN team_code SET DEFAULT '';
--> statement-breakpoint
UPDATE teams SET team_code = '' WHERE team_code <> '';
