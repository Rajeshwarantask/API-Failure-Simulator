# FaultLine

FaultLine is a developer-focused API failure simulation and debugging workspace. It lets teams model realistic failure conditions, run controlled simulations against HTTP endpoints, inspect exactly what happened, and turn failed executions into actionable recovery code and regression tests.

> Built for engineers who want to test failure behavior before production finds it.

## Demo

<!-- Paste the working product video GIF below this comment. Recommended: keep the GIF under 10 MB and use a relative path such as `docs/demo.gif`. -->

<!--
![FaultLine demo](docs/demo.gif)
-->

_Add the working product video GIF here._

## Why FaultLine

Happy-path testing is not enough for production systems. APIs fail because of expired credentials, rate limits, upstream outages, timeouts, malformed responses, intermittent errors, and network problems. FaultLine makes those cases explicit and repeatable instead of leaving them to manual mocks or one-off test scripts.

FaultLine gives developers one place to:

- Define a failure simulation with deterministic request conditions.
- Inject HTTP, latency, timeout, connection, and response-shape failures.
- Execute a simulation and inspect the complete request and response lifecycle.
- Understand why a failure was selected and whether each condition matched.
- Generate request snippets and client-side error-handling templates.
- Create regression tests from real failed executions.
- Duplicate existing simulations and start from reusable failure recipes.
- Keep simulations, executions, profiles, and workspace data isolated by account and team membership.

## Core Features

### Simulation Builder

Create a simulation by defining:

- Target URL and HTTP method.
- Request headers, query parameters, and request body.
- Failure type and final status code.
- Response body and controlled latency.
- Probability of failure.
- Optional method, path, header, query, and body-match conditions.
- Optional request forwarding with timeout and header-preservation controls.
- Enabled/disabled state.

A blank custom response uses the selected HTTP fault's default JSON body. Malformed JSON, empty response and duplicate response have fixed behavior. The duplicate response mode sends one diagnostic 502 because HTTP permits only one final response per request.

#### API validation and edits

Use `POST /api/simulations` to create a simulation and `PATCH /api/simulations/{id}` to change it. Omitted fields retain their values. For example, this patch clears the dashboard path and restores the built-in 401 response.

```json
{"dashboardRequestPath": null, "failureType": "http_401", "responseBody": null}
```

- Use relative request paths such as `/orders`. Supply query parameters separately. Dot segments, fragments and full URLs are rejected.
- Header and query values must be strings. Header names ignore case. Matching rules accept `method`, `path`, `headers`, `queryParams` and `bodyContains`. Saved rules that fail validation must be corrected before live execution.
- Use final HTTP statuses from 200 through 599. The fixed HTTP modes determine their own status unless a run or workflow step explicitly overrides it.
- For dashboard executions, choose a captured request or supply a path. A path can use separately captured authentication.

FaultLine validation errors include a machine-readable `code`, a display `message`, the legacy `error` value and a `field` when available. For example, invalid header values return HTTP 400 with `code` set to `invalid_field` and `field` set to `headers`. Simulated responses and upstream errors keep their own payloads. Use the execution ID header to identify a recorded proxy request.

### Failure Recipes

The Create Simulation flow includes ready-to-use presets for common incidents, including:

- Payment provider outage / HTTP 503.
- Rate limiting / HTTP 429.
- Expired authentication / HTTP 401.
- Slow upstream responses.
- Random HTTP 500 errors.
- Third-party outages.
- Network connection failures.
- Empty responses.
- Malformed JSON.
- Intermittent HTTP 503 failures.
- Request timeouts.

Recipes are available on the new simulation form. Selecting a recipe replaces fault settings, keeps the request configuration and disables forwarding. Review the values before saving. Enable forwarding explicitly if you intend to contact a test upstream.

### Deterministic Execution Engine

When a simulation runs, the API evaluates the configured conditions, probability, failure mode, and forwarding settings. It records the execution result rather than returning only a generic error. This makes repeated debugging possible and gives the UI enough information to explain the selected path.

Execution records include the request identity, URL, method, request headers, status, latency, failure type, response body, timestamps, simulation reference, owner, and team context.

### Execution Inspector

The Execution Inspector is the primary debugging surface for a completed run. It shows:

- Success, failure, or timeout status.
- Method, URL, status, and observed latency.
- Request and response details.
- Timeline events for the execution lifecycle.
- Developer Actions for turning the failure into code and tests.

Developer Actions includes:

- **Copy request** — Generate cURL, TypeScript/fetch, Axios, Python requests, or raw HTTP. Sensitive headers such as authorization, cookies, and API keys are masked by default.
- **Handle this error** — Generate deterministic TypeScript and fetch-oriented handling code. Retryable failures and non-retryable failures produce different guidance.
- **Why did this fail?** — Show condition matches, probability, selected failure type, final status, forwarding state, and the recorded timeline.
- **Create test** — Open the regression-test generator directly from the inspector without leaving the execution context.

### Regression Test Generator

A failed execution can be converted into a copy-ready regression test. The generator uses the actual execution method, URL, headers, body, status, and failure type, and supports templates for:

- Vitest.
- Jest.
- Playwright.
- pytest.
- JUnit.

The generated output is deterministic and intentionally leaves the final assertion and test-environment wiring visible to the developer.

### Duplicate Simulation

From Simulation Detail, **Duplicate** opens the normal Create Simulation flow with the source configuration copied into it. The duplicate receives a new name and starts with reset execution counters, so it can be safely edited and saved as a separate simulation.

### Recovery Workflows

A workflow runs a sequence of attempts against one saved request. Each group selects its own fault, attempt count and optional delay. This is a test driven by FaultLine. To observe your own client's retry logic, send its requests through the proxy instead.

1. Choose a simulation with a dashboard path such as `/orders`. Use a test target and enable forwarding if you want to verify a live response.
2. Set HTTP 503 for two attempts. Add a final **No failure** step. The preview shows three attempts and one planned upstream call when forwarding is on.
3. Run with seed `0`. Inspect the three executions. With forwarding off, the last 200 is simulated. With forwarding on and a successful upstream 2xx, the outcome is **Recovered**.
4. Choose **Save workflow** to reuse the steps. This changes the default fault for single runs and proxy calls to the first saved step. **Clear saved workflow** restores the regular simulation rule.

`POST /api/simulations/{id}/recovery` accepts an optional `workflow` array and unsigned 32-bit `seed`. Omit the array to run the saved steps from the beginning. Each invocation is independent. The server validates the full plan before starting and allows 1–100 attempts in total with delays up to 120000 ms per step. Each attempt has its own derived seed. A long run can still exceed the hosting provider's request deadline. When the server observes a disconnect it stops scheduling further attempts. An attempt already in progress can finish and be recorded.

| Outcome | Evidence |
| --- | --- |
| `recovered` | An earlier failure or timeout and a successful final live upstream 2xx |
| `no_failure` | A successful final live 2xx with no earlier failed attempt |
| `simulated_success` | A final local success without live upstream confirmation |
| `authentication_failed` | The final upstream response was HTTP 401 |
| `failed` | Other final errors or timeouts |

### First run without an upstream service

In an empty workspace, **Create 503 simulation** saves a personal GET /orders scenario with forwarding off. **Execute run** records the first failure. Open **Plan recovery** from the trace to review the fault and a second attempt without injection. **Run recovery workflow** records two new attempts. The final 200 is a simulated success. You can inspect both attempts without changing the saved workflow.

For existing simulations, the draft uses the current saved request settings. Check forwarding before running, especially for requests that modify upstream data. A failed execution without an injected fault starts with just a clean retry. FaultLine runs these attempts itself. To observe your application's retries, send requests through the proxy.

### Testing a client through the proxy

1. Start with forwarding off. Open your simulation and select **Generate token** under **Connect your app**. Copy the token or save **Copy .env settings** in a private, ignored test environment file. It contains `FAULTLINE_BASE_URL` and `FAULTLINE_TOKEN`.
2. Choose **cURL**, **Node.js** or **Browser**. Set a path such as `/orders` and copy the code. The cURL example works in Bash and can prompt for a token. Node.js needs version 18 or later and the token in its environment. For browser testing, allow the exact origin of your trusted test page and use a disposable token. Revoke it afterwards. Never ship a token in a frontend bundle.
3. Select **Watch for next request**. Wait for the watching message, then send the request from your client. FaultLine checks the latest saved execution every three seconds while the tab is active, for up to a minute. It stops when it sees a newer execution for the same token. This only checks delivery and sends no traffic to your target.
4. If you already sent the request or it took longer than a minute, select **Check for request**. Match the response header `X-Faultline-Execution-Id` with the execution link. A simulated 503 still proves that the request arrived. Dropped connections return no headers, so inspect the latest execution and time in the panel.

To adapt an existing client, replace the upstream origin with the **proxy base URL** in your test environment. Keep the request path, query, method and test payload. **Copy request URL** already includes the path. Use the integration token only for requests going to FaultLine. Keep your upstream authorization header separate.

```js
// Node.js 18+ with the two server-side environment variables loaded
const response = await fetch(process.env.FAULTLINE_BASE_URL + '/orders', {
  headers: { 'X-Faultline-Token': process.env.FAULTLINE_TOKEN },
  redirect: 'manual',
})
console.log(response.status, response.headers.get('X-Faultline-Execution-Id'))
```

Supported methods are GET, POST, PUT, PATCH and DELETE. The examples use an empty JSON object for POST, PUT and PATCH unless you set `FAULTLINE_BODY` in Bash or Node.js. They never copy saved payloads or authentication headers into sample code.

**Check for request** reads the latest persisted proxy execution for the current token. Old records without a credential identifier, rejected requests, dashboard runs and replays do not qualify. Regenerating the token resets this view. The non-secret token identifier is stored in the execution snapshot. Migration `0009_client_execution_lookup` indexes these records. If 16 expensive token operations are already running on one API process, it returns 429 with `Retry-After` and no execution ID. This is a per-process concurrency bound.

#### Checking a client's retry policy

Open **Connect your app → Check client retries**. Keep the same UUID for one operation and increment the attempt header on each request, starting at 1. Use a fresh UUID for each new operation. These headers are optional metadata. The token still authenticates the request. Without a saved workflow, tracking leaves the single rule in effect.

For a GET test with two saved 503 attempts followed by **No failure**, try this Node.js example in a test environment. Use a safe test upstream if enabling forwarding. Avoid retrying writes without idempotency protection.

```js
import { randomUUID } from 'node:crypto'

const runId = randomUUID()
console.log('Run ID', runId)
for (let attempt = 1; attempt <= 3; attempt++) {
  const response = await fetch(process.env.FAULTLINE_BASE_URL + '/orders', {
    headers: {
      'X-Faultline-Token': process.env.FAULTLINE_TOKEN,
      'X-Faultline-Run-Id': runId,
      'X-Faultline-Attempt': String(attempt),
    },
    redirect: 'manual',
  })
  console.log(attempt, response.status)
  await response.body?.cancel()
  if (response.status !== 503 || attempt === 3) break
  await new Promise(resolve => setTimeout(resolve, 250 * attempt))
}
```

Paste the printed UUID, set **Max retries** to 2 and **Min gap** to 250 ms, then select **Check retries**. A pass requires a recorded failure followed by a live upstream 2xx within both limits. Simulated recovery or missing attempt numbers leave the result inconclusive. Exceeding either limit, retrying after success or exhausting the budget without recovery fails the check.

The owner can also read `GET /api/simulations/{id}/integration/retries/{runId}?maxRetries=2&minGapMs=250` with a dashboard session. Each check reads completed, saved proxy executions on the current token. It excludes rejected requests (including attempts past the workflow), in-flight requests, dashboard runs and replays. Check again after late attempts. Rotating the token starts a separate history. Run IDs and attempt numbers are supplied by the caller. Matching methods and redacted URLs cannot establish identical payloads or prove the client received the response.

The gap measures time from the prior engine completion to the next proxy arrival. This includes persistence and network time. Use client instrumentation to measure the exact backoff delay.

For a saved workflow, send the one-based `X-Faultline-Attempt` header on each retry. With the example above, attempts 1 and 2 inject a 503 and attempt 3 selects **No failure**. The dashboard run API accepts the equivalent `workflowAttempt` field. Omission selects the first step every time. FaultLine keeps no shared retry counter. Different clients can retry independently, but the caller must supply the attempt number. A step outside the workflow returns 400.

Forwarding off prevents upstream calls even for external and authenticated requests. Enable it only for an intended test target. Configured browser origins must be exact HTTP or HTTPS origins. Development mode also permits `http://localhost:5173`. The proxy decodes text responses and regenerates HTTP framing. It filters connection-specific headers and applies its own CORS policy. Upstream timeouts return 504 and other upstream transport errors return 502. Locally injected timeouts and connection failures deliberately close the socket.

| Condition | Client observes | New execution records |
| --- | --- | --- |
| Injected timeout | Socket closes after the configured delay | Timeout with no HTTP status |
| Injected connection failure | Socket closes without a response | Failure with no HTTP status |
| Upstream deadline exceeded | HTTP 504 | Timeout with the gateway status and error body |
| Upstream connection error | HTTP 502 | Failure with the gateway status and error body |
| Malformed JSON or empty response | Configured status, possibly 200 | Failure even when the HTTP code is 200 |

The gateway response describes what FaultLine generated. It does not imply that the upstream service returned an HTTP response. Historical records with missing status codes remain unchanged. A hosting platform may translate a socket close into a gateway response. The socket behavior is tested directly against the Node server.

Each proxy request creates a new attempt. Conditional cache headers cannot convert a simulated 200 to a 304. Responses with status 204, 205 or 304 have no payload, even if a custom body was configured.

### Replay and Comparison

**Reproduce** repeats the failure decision offline using the saved settings, condition outcomes and seed. If the original execution reached an upstream service, FaultLine reuses the stored outcome, HTTP status, headers and body. The inspector marks this as a recorded result. Stored data may be redacted or truncated. No upstream request is made.

**Reexecute** uses the current simulation configuration and the original request path. It can contact the upstream service and repeat side effects. Use a test target for writes. Each mode creates a new execution.

New traces measure time from engine entry to completion, including injected waits and upstream work. They exclude database persistence and client network time. Historical illustrative timestamps are labelled separately. Comparison checks the execution outcome and HTTP code, failure type, stored body and ordered events. It reports the difference in measured latency separately.

#### Try a repeatable failure

1. Create a GET simulation with dashboard path `/orders`, forwarding disabled, HTTP 503 and 50% probability. Leave conditions and workflows empty.
2. In **Run now**, enter seed `0`. Inspect the recorded seed, probability and result in **Why did this fail?**. A blank seed generates a new value.
3. Edit the simulation to set probability to 0%. Open the original execution and select **Replay → Reproduce**. Compare it with the original. The decision should match even if the latency varies.
4. Select **Reexecute** on the original with seed `0`. With the updated probability, the fault should be skipped. The resulting simulated 200 provides no evidence of upstream availability.

For API clients, `POST /api/simulations/{id}/executions` accepts a relative `pathSuffix` and optional `seed`, `failureType`, `latencyMs`, `statusCode` and `responseBody`. Overrides apply only to that run. A one-off failure type replaces the saved workflow for that run. Conditions, enabled state and probability still govern injection. Status and body overrides apply to injected responses. Transport failures, timeout and diagnostic duplicate-response handling retain their own semantics.

### Profiles and Workspace Context

The application includes profile and workspace context so account identity, team membership, simulations, and executions remain scoped to the correct user and workspace. Authenticated access is backed by Supabase Auth, while server-side queries apply explicit owner and team scoping.

## How It Works

```text
Create simulation
      |
      v
Evaluate request conditions
      |
      +--> Conditions do not match --> Forward or return normal behavior
      |
      +--> Conditions match
              |
              v
        Evaluate probability
              |
              +--> Failure not selected --> Forward or return normal behavior
              |
              +--> Failure selected
                      |
                      v
             Apply failure behavior
                      |
                      v
             Persist execution record
                      |
                      v
             Inspect, replay, compare,
             generate code, or create a test
```

## Architecture

FaultLine is a pnpm monorepo with a React frontend, a server API, shared API contracts, and a Drizzle-backed database package.

```text
apps/frontend              React + Vite user interface
apps/api                   HTTP API and simulation execution routes
packages/api-spec          OpenAPI contract
packages/api-zod           Shared Zod validation and generated schemas
packages/api-client-react  Typed React Query API hooks
packages/db                Drizzle schema, migrations, and database client
api/                       Vercel serverless entrypoint
```

### Frontend

The frontend uses React, Vite, Wouter, TanStack React Query, Tailwind CSS, Radix primitives, and Lucide icons. Pages and feature components are composed around the existing design system rather than duplicating UI patterns in each workflow.

### API

The API owns authentication-aware request handling, simulation CRUD, execution, replay, comparison, recovery workflows, and workspace/profile operations. Validation is shared through the API schema packages so the frontend and backend use the same request and response shapes.

### Database

The database layer uses Drizzle ORM and SQL migrations. Core tables include:

- `faultline_users`
- `teams`
- `team_members`
- `simulations`
- `executions`
- `integration_credentials`
- `execution_request_contexts`

Migration `0008_server_only_access` enables row-level security on all seven tables and revokes direct table access from PUBLIC, anon and authenticated. The browser uses Supabase for sign-in and the FaultLine API for application data. The API connection must own the tables or have permission to bypass RLS. Keep that connection server-side. The API enforces the following permissions.

| Action | Simulation owner | Member of the selected team | Other users |
| --- | --- | --- | --- |
| View shared history and reproduce offline | Yes | Yes | No |
| Run the saved dashboard path and recovery steps | Yes | Yes | No |
| Edit, delete, manage origins or issue and revoke tokens | Yes | No | No |
| Use captured authentication or reexecute live | Yes | No | No |

Personal simulations are private. To share a new simulation, choose a team when creating it. Sharing allows real requests with saved settings when forwarding is enabled. Use a dedicated test target and synthetic data. A separate integration token grants proxy access to its simulation. Rotation invalidates the old token. Reissue any token previously created by a non-owner.

### Authentication and data handling

- The API checks the signature, expiry, UUID subject, project issuer (`SUPABASE_URL/auth/v1`) and authenticated audience. It supports asymmetric project keys through JWKS and legacy HS256 with a server-side signing secret.
- Execution history masks recognized credential names in headers, URL parameters, JSON and form bodies, including saved replay snapshots. The proxy delivers the original response to the caller. Offline replay uses the stored decision and sanitized payload. A live replay cannot recover masked fields without a valid capture.
- Captures are encrypted with AES-GCM, bound to their execution ID and usable for 15 minutes. Only the owner can reuse a capture on a target with the same protocol, host and port. Expiration is checked on access. Physical cleanup runs on proxy writes and during server cleanup, so expired rows can remain longer on idle deployments.
- Masking cannot identify every secret, especially in free text, URL paths or custom fields. Editable simulation configuration remains readable by its owner and stored in plaintext. Previously stored history and legacy team keys are not rewritten by this migration. Use disposable credentials and rotate any previously exposed keys.
- Choose a long random team key and keep it privately. New teams store a lookup hash only. Team keys cannot be recovered from workspace settings.

## Getting Started

### Prerequisites

- Node.js 20 or newer.
- pnpm 10 or newer.
- A Supabase project with Auth enabled.
- A Postgres connection string for the application database.

### Install

```bash
git clone <your-repository-url>
cd API-Failure-app
pnpm install
```

### Environment Variables

Create a local environment file for the API and frontend deployment. The exact file names may vary by deployment target, but the application expects the following values:

```env
SUPABASE_URL=https://<project-ref>.supabase.co
NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=<supabase-publishable-key>
SUPABASE_JWT_SECRET=<legacy-jwt-secret-when-used>
FAULTLINE_CONTEXT_SECRET=<independent-random-server-secret>
DATABASE_URL=<postgres-connection-string>
```

Generate `FAULTLINE_CONTEXT_SECRET` from at least 32 random bytes and share it across API instances. A change invalidates captures encrypted with the previous key. Without this setting, legacy projects use `SUPABASE_JWT_SECRET` for captures. JWKS-only projects need the dedicated secret to save captures. Sign-in and proxy execution can still work without capture storage.

For browser builds, expose only the publishable/anon key and Supabase URL using the frontend environment-variable convention. Never expose `SUPABASE_SECRET_KEY` or `SUPABASE_SERVICE_ROLE_KEY` to the browser.

### Database Setup

The API and Drizzle use `DATABASE_URL` first, then `POSTGRES_URL`. Check the target before migrating, especially if both are set. Certificate verification is required. Hosted Supabase database and pooler hostnames also trust the [two production roots distributed by Supabase CLI](packages/db/src/supabase-roots.ts). Review these certificates when Supabase rotates its roots and before April 2031. For a different private CA or an explicit override, set the server-only `DATABASE_CA_CERT` to the trusted issuer's PEM from the database provider. Real newlines and escaped `\n` are accepted. Alternatively point `NODE_EXTRA_CA_CERTS` at the PEM file before starting Node. Keep TLS verification enabled. A plain PostgreSQL installation must also supply the Supabase roles `anon` and `authenticated` for the migrations.

Run the database migrations before starting the API.

```bash
pnpm --filter @workspace/db migrate
pnpm --filter @workspace/db build
```

Apply migrations separately before deployment. The build command in `vercel.json` only builds the packages.

#### Troubleshoot workspace errors

The Supabase URL and publishable key support sign-in. The server also needs a PostgreSQL connection string for the same project. On Vercel, check the environment for the affected deployment, use the Supabase pooler if the direct database host is unreachable, and redeploy after configuration changes. The server limits each Vercel pool to four connections and waits up to five seconds for a connection.

Sign in and check `/api/healthz`, `/api/dashboard` and `/api/simulations`. Health checks resolve workspace columns and read permissions without returning any rows. To check writes, create a personal simulation with forwarding off, execute it once, reload and verify the execution ID and counters. A 503 **from the simulation** can be intentional. A 503 **from the workspace** with one of these codes needs investigation.

| API code | What to check |
| --- | --- |
| `database_schema` | Run [the read-only schema check](packages/db/scripts/check-workspace.sql) in Supabase SQL Editor. Review migration history before applying missing migrations. |
| `database_access` | Check the database name, credentials and server role. Keep direct browser access revoked. |
| `database_tls` | Verify the database hostname and trusted CA. |
| `database_unavailable` | Check project availability, DNS, pooler connectivity and connection limits. |

Startup failures before Express loads, such as a missing database URL, require checking the function logs. Share error codes only. Never copy connection strings or token values to tickets.

#### Review legacy examples

Older versions created three examples with synthetic counters. Use a trusted operator connection and the intended owner's Supabase UUID. Build the database package first. The default command is read-only.

```bash
pnpm --filter @workspace/db build
pnpm --filter @workspace/db examples "$OWNER_UUID"
```

After verifying the target, backup and preview, pass `--remove` followed by only the reviewed numeric IDs to the same command. The transaction rechecks the owner, full configuration, timestamps and counters, rejecting the whole selection if any record changed or has credentials or executions. This never runs during deployment. Modified examples require individual review.

Vercel functions never run retention on startup. Production uses a daily Vercel Cron at 04:00 UTC. Set a strong random server-only `CRON_SECRET` in Vercel Production and redeploy. Without it the scheduled endpoint returns 404 and scheduled cleanup will not run. Preview deployments reject this endpoint. The standalone server keeps its hourly scheduler.

**Before enabling cleanup on an existing project**, set `FAULTLINE_PAUSE_SIMULATION_RETENTION=true` and review backups and the age of personal and team simulations. The first unpaused job deletes simulations older than each saved policy, including linked history, even if recently used. While paused the job still purges expired authentication contexts. Expired contexts are always rejected on read. Remove the pause only after reviewing the records at risk.

### Development

Start the frontend and API using the workspace scripts used by your deployment environment. The main package scripts are:

```bash
pnpm --filter @workspace/frontend dev
pnpm --filter @workspace/api dev
```

Vite proxies `/api` to `http://127.0.0.1:3001` during development. Set `FAULTLINE_DEV_API_ORIGIN` to change the local API target. In a deployed Vercel environment, `vercel.json` routes `/api/*` to the serverless API entrypoint and all other routes to the frontend application.

## Useful Commands

```bash
# Install dependencies
pnpm install --frozen-lockfile

# Build shared types and run the API tests
pnpm typecheck:libs
pnpm --filter @workspace/api test

# Run dashboard request tests with Node.js 22.6+ or 24
pnpm --filter @workspace/frontend test

# Typecheck shared libraries and workspaces
pnpm typecheck

# Typecheck the frontend only
pnpm --filter @workspace/frontend typecheck

# Build the frontend
pnpm --filter @workspace/frontend build

# Build all deployment packages
pnpm --filter @workspace/api-zod build
pnpm --filter @workspace/db build
pnpm --filter @workspace/api build
pnpm --filter @workspace/frontend build

# Check whitespace and patch formatting
git diff --check
```

### Application verification

Run `bash tooling/scripts/verify-app.sh` from the repository root with Node.js 24, pnpm 10, OpenSSL, Bash, curl and PostgreSQL server tools installed. Run as a non-root user. Set `PG_BINDIR` if `pg_config` cannot locate the PostgreSQL binaries. This is the application check used by GitHub Actions. It starts its own TLS database on loopback port 55439, applies migrations, runs type checks and tests, builds both applications and removes the temporary cluster on exit. It ignores inherited database URLs and excludes the experimental mockup sandbox.

### PostgreSQL and HTTP integration tests

The API suite skips the PostgreSQL tests unless you set `FAULTLINE_TEST_DATABASE_URL`.
Use a disposable, migrated database named `faultline_test` on `127.0.0.1` with TLS enabled.
The tests create temporary users and remove their records after the suite. The workspace suite checks signed sessions, team permissions, direct database privileges, concurrent token rotation, redaction and capture reuse.
They cover concurrent requests, repeated attempts, upstream failure, out-of-order completion, transaction rollback and replay of persisted decisions. The proxy suite also starts HTTP servers on loopback, issues a temporary integration token and tests compressed responses, browser preflights, timeouts and independent retry attempts.

```bash
# Run from the repository root after building shared packages
FAULTLINE_TEST_DATABASE_URL=postgres://127.0.0.1:5432/faultline_test pnpm --filter @workspace/api test
```

Dashboard, list, detail and edit responses count persisted execution rows visible through the simulation. A run means one saved attempt, including replays and workflow steps. Counts cover all retained rows even when the recent list is capped. Dashboard and detail use a repeatable-read snapshot for counts and recent history. Each recorded execution still increments compatibility counters in the same transaction, but API totals ignore those counters.

Migration `0010_execution_totals` adds a history index for these reads. Review migration drift and schedule index creation before large rollouts. Counting still scales with the number of accessible rows. See the [read-only inventory and reset checklist](docs/execution-history-reset.md) for handling untrusted data.

Failures include timeouts and malformed responses even when the HTTP status is 200. Successful executions can include simulated responses. These counts alone cannot establish whether a client recovered.

## Deployment

FaultLine is configured for Vercel deployment:

1. Connect the repository to a Vercel project.
2. Add the Supabase and Postgres environment variables for the deployment environment.
3. Set the build command to the committed `vercel.json` configuration, or use the repository defaults.
4. Apply migrations to the intended database and verify API role access.
5. Deploy.
6. Sign in and create a test simulation.
7. Run it and open the Execution Inspector to verify Developer Actions and test generation.

The application is designed to work with a new Supabase connection as long as the schema migrations and environment variables are applied to that project. Existing projects should retain their data while receiving the latest migrations.

## Project Workflow

A typical engineering workflow looks like this:

1. Start with a Failure Recipe or create a simulation manually.
2. Run the simulation against a safe development or staging endpoint.
3. Open the resulting execution in the Execution Inspector.
4. Use **Why did this fail?** to confirm the selected decision path.
5. Use **Handle this error** to draft recovery behavior.
6. Use **Copy request** to reproduce the request locally.
7. Use **Create test** to preserve the failure as a regression test.
8. Duplicate the simulation when building a related scenario.
9. Replay or compare executions while iterating on the client behavior.

## Contributing

1. Create a feature branch.
2. Keep changes focused on one workflow or package.
3. Reuse existing components and API contracts.
4. Add or update migrations when the data model changes.
5. Run typecheck, build, and `git diff --check` before opening a pull request.
6. Explain any required environment-variable or Supabase migration changes.

## License

This project is licensed under the MIT License.
