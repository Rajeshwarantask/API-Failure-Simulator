CREATE TABLE public.retry_trials (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id uuid NOT NULL REFERENCES public.faultline_users(id) ON DELETE CASCADE,
  token_hash text NOT NULL,
  plan jsonb NOT NULL,
  arrivals jsonb NOT NULL DEFAULT '[]' CHECK (jsonb_array_length(arrivals) <= 25),
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  finished_at timestamptz
);
--> statement-breakpoint
ALTER TABLE public.retry_trials ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.retry_trials FROM PUBLIC, anon, authenticated;
CREATE INDEX trial_owner_idx ON public.retry_trials(owner_id, created_at DESC);
CREATE INDEX trial_expiry_idx ON public.retry_trials(expires_at);
