# Reviewing untrusted execution history

This is an operator checklist. Deploying the read changes neither resets production nor proves that old rows represent real requests.

## Inventory and approval

1. Confirm the intended project and use a server role that can see the entire workspace. Run the [read-only inventory](../packages/db/scripts/audit-execution-totals.sql). An RLS-filtered count can understate the scope. A counter match only establishes internal consistency.
2. Review the exact simulation IDs, owners and team scope privately. Identify new, legitimate work that should survive the reset. Never select by name alone. Check actual database foreign keys, triggers, and migration history before relying on the repository schema.
3. Get explicit approval for the reviewed scope, including the loss of linked executions, encrypted authentication captures and integration credentials. Connected clients using those tokens will need new credentials. Preserve Supabase Auth, FaultLine profiles, teams, memberships, schema, migration history and identity sequences.
4. Pause writes and scheduled deletion during maintenance. Verify a restorable backup under the project's credential-handling policy. Rehearse on an isolated restore first. Do not run tests against production.

## After approval only

- In one transaction lock the selected simulations, recheck IDs, owner and team assignments and dependency counts, and stop if anything changed. Delete only the approved parent rows using the verified cascade relationships. Never truncate the schema or reset sequences.
- Before commit, verify the expected inventory delta, no unexpected dependencies and unchanged profiles, teams and memberships. For a complete reset all four simulation-related tables must be empty. Roll back on any discrepancy. A rollback after commit requires recovery from the verified backup.
- Resume service, clear stale client sessions' cached views by reloading and verify an empty dashboard with a signed-in user. The first read must create no examples. Re-enable scheduled retention only after reviewing its deployment settings.
- In a designated test workspace, create one forwarding-off simulation. Check zero runs. Record a dashboard 503 and a token-authenticated proxy request. Verify two distinct execution IDs and compare HTTP responses with persisted outcomes, list and detail totals after reload. Keep any subsequent test records explicitly identified.

The disposable database suite rehearses a scoped deletion and rollback with two owners, linked credentials, an execution and a captured context. Production can differ from the migration files.
