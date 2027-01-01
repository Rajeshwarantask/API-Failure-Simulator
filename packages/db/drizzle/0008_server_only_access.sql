-- Browser clients use the API. The API database role must own these tables or bypass RLS.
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
REVOKE ALL PRIVILEGES ON TABLE
  public.faultline_users,
  public.teams,
  public.team_members,
  public.simulations,
  public.executions,
  public.integration_credentials,
  public.execution_request_contexts
FROM PUBLIC, anon, authenticated;
