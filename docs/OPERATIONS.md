# FaultLine release checklist

## Build and verify

Use Node 24 and pnpm 10.33.0. Run these commands from the repository root.

```sh
pnpm install --frozen-lockfile
pnpm --filter @workspace/api-spec codegen
pnpm verify
```

Review generated changes. CI checks generated client and validation code, all workspace type checks, API tests and both production bundles. Run the frontend and API dev commands from README in separate shells. The Vite dev proxy targets port 3001.

### Disposable integration database

Use an empty PostgreSQL 17 instance dedicated to testing. Create a database named faultline_test and NOLOGIN roles anon and authenticated, as in the verification workflow. Use its owner credentials in DATABASE_URL with host 127.0.0.1 and an explicit port. Unset POSTGRES_URL and POSTGRES_URL_NON_POOLING first. Confirm the destination before migrating. Do not use a tunnel to a shared database.

```sh
pnpm --filter @workspace/db migrate
pnpm test:integration
```

The integration script checks the hostname and database name before starting. It uses random local authentication material, inserts synthetic records and invokes history cleanup. Cleanup affects **all** expired records in the test database. The frozen workspace install includes Playwright. CI uses Chrome from the Ubuntu runner image. For local browser checks, set BROWSER_SMOKE=1 and CHROMIUM_PATH to the absolute path of Chrome or Chromium. Alternatively run `pnpm exec playwright install chromium` and leave CHROMIUM_PATH unset. This test stubs the identity provider while using the real API and database.

## Configure staging

- Set SUPABASE_URL to the project origin and NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY or SUPABASE_PUBLISHABLE_KEY at frontend build time. Supply SUPABASE_URL at API runtime too. Rebuild after changing browser configuration. Missing configuration displays a setup screen.
- JWTs must have the project's /auth/v1 issuer, authenticated audience, expiration and UUID subject. SUPABASE_JWT_SECRET is server-only and needed only for legacy HS256 tokens. Verify real sign-in, account switching and logout with two staging accounts.
- For captured request reuse, set FAULTLINE_CONTEXT_SECRET to an independent high-entropy secret of at least 32 bytes on all API instances. Without it the proxy skips capture. Old encrypted contexts become unavailable on upgrade or rotation. Recapture them. Contexts expire after 15 minutes and reuse requires matching owner, workspace and target origin.
- Set CRON_SECRET to a separate server-only secret for scheduled retention. Never expose either secret in browser variables, tests or logs.
- Runtime database precedence is DATABASE_URL then POSTGRES_URL. Migrations prefer POSTGRES_URL_NON_POOLING. Verify all URLs identify the same intended database. Remote TLS validates the server certificate. Supply a trusted PEM CA bundle via PG_CA_CERT when needed. Loopback development connections use plaintext. Allow up to five pool connections per active API instance.
- Use a dedicated server role owning the application tables. Browser roles must have no direct privileges on these tables. Avoid using a database superuser at runtime.

## Upgrade

1. Back up the target and verify restore in isolation. Inventory consumers of direct database access. Move them to the API first. Review old execution payloads and templates for retained secrets, rotate exposed values and remove sensitive history under your data policy. New sanitization cannot retroactively clean historical records or identify every unstructured credential.
2. Pause older application instances and scheduled cleanup during the upgrade. Prior releases delete simulation definitions by age. Review the lock time for building indexes on existing traffic volumes. Confirm roles anon and authenticated exist. Use the journaled migration command above with reviewed staging credentials. Vercel builds do not run migrations.
3. Migration 0008 enables RLS and revokes direct grants on seven tables, adds indexes, and checks timing and probability on new writes. It blanks readable team codes and retains their lookup hashes. Record invitation distribution plans before migration. Do not manually replay the unjournaled 0003 file. Check effective grants, inherited roles and any custom policies independently. Audit existing timing and probability values before validating the new constraints on historical rows.
   Migration 0009 creates the owner-scoped retry_trials table and its indexes. Readiness checks require this migration. Verify trial creation, owner isolation, expiry and cleanup with synthetic traffic. Run the [Retry Lab sample](RETRY_LAB.md) against staging.
4. Review compatibility changes. Owners manage simulations and credentials. Team members can read and execute shared scenarios. Unsupported proxy methods return 405. Mock-only scenarios never forward external requests. Explicitly enable forwarding only for authorized test systems. Dashboard bearer credentials and cookies are stripped on the dashboard proxy path. Upstream cookies are not issued on the FaultLine origin. Templates with recognized sensitive values must be revised before saving. Integration callers use X-Faultline-Token. Issuing a token while one is active returns 409. Use the explicit regenerate endpoint for intentional rotation.
5. Deploy the verified bundle to staging. Check GET /api/healthz and /api/readyz. Readiness checks database access and provider configuration, not external identity availability. Exercise browser authentication, integration rotation and revocation, isolated proxy traffic, expired contexts, scheduled cleanup and replay. Reproduction reuses the saved decision inputs offline. It cannot recreate a live upstream response. Reexecution can send a real request.
6. Verify hosting timeouts against the workload. A single delay or upstream timeout is capped at 30 seconds. A workflow can have 25 attempts and stops starting attempts after 45 seconds. An in-flight attempt can outlast that threshold. Confirm the provider supports the full duration. Test cancellation, intentional disconnects, memory use and database capacity at expected concurrency before opening traffic.
7. Configure edge limits across all replicas. Local admission uses one-minute windows, 600 requests per peer and 48 active requests per process, with smaller limits on proxy, team and credential routes. Confirm the actual peer IP seen behind the reverse proxy. These limits reset on cold start. Monitor 429/503 rates, pool wait times, cleanup backlog and capture errors.
8. Confirm the daily Vercel cron reaches GET /api/internal/retention with its bearer secret. Each invocation deletes up to 1,000 expired contexts, 1,000 old executions and 1,000 trial reports older than 24 hours past expiry. Schedule more frequent calls when needed. Expiration is checked at access time. Cleanup preserves configurations and lifetime counters. Historical counter discrepancies remain until separately reconciled.
9. Promote only after required checks pass. On failure stop traffic and cleanup, preserve diagnostics and roll forward with a reviewed correction. Avoid restoring legacy grants, plaintext invitation codes or destructive cleanup behavior. Restoring a snapshot can discard post-backup writes and requires a coordinated recovery plan.
