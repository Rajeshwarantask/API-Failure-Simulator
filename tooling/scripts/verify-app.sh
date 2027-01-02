#!/usr/bin/env bash
# Run from the repository root. Only a private, freshly initialized cluster
# is used. Never migrate an inherited DATABASE_URL or contact Supabase.
set -euo pipefail
unset DATABASE_CA_CERT DATABASE_URL POSTGRES_URL POSTGRES_URL_NON_POOLING FAULTLINE_TEST_DATABASE_URL
unset SUPABASE_URL SUPABASE_JWT_SECRET FAULTLINE_CONTEXT_SECRET VITE_API_URL
unset NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY NEXT_PUBLIC_SUPABASE_ANON_KEY
pg_bin="${PG_BINDIR:-$(pg_config --bindir)}"
port=55439
work="$(mktemp -d)"
export PGDATA="$work/pg"
cleanup() {
  if [[ -f "$PGDATA/postmaster.pid" ]]; then
    "$pg_bin/pg_ctl" -D "$PGDATA" -m fast -w stop
  fi
  rm -rf -- "$work"
}
trap cleanup EXIT

umask 077
openssl rand -hex 24 > "$work/password"
"$pg_bin/initdb" --username=faultline --auth=scram-sha-256 --pwfile="$work/password" --encoding=UTF8 --no-locale -D "$PGDATA"
openssl req -x509 -newkey rsa:2048 -nodes -days 1 -subj '/CN=localhost' \
  -addext 'subjectAltName=IP:127.0.0.1,DNS:localhost' \
  -keyout "$PGDATA/server.key" -out "$PGDATA/server.crt" 2>"$work/openssl.log"
export NODE_EXTRA_CA_CERTS="$PGDATA/server.crt"
"$pg_bin/pg_ctl" -D "$PGDATA" -l "$work/postgres.log" \
  -o "-h 127.0.0.1 -p $port -c unix_socket_directories='' -c ssl=on" -w start
export DATABASE_URL="postgres://faultline:$(cat "$work/password")@127.0.0.1:$port/faultline_test"
export FAULTLINE_TEST_DATABASE_URL="$DATABASE_URL"
pnpm --filter @workspace/db exec node --input-type=module -e '
  import pg from "pg";
  const url = new URL(process.env.DATABASE_URL);
  url.pathname = "/postgres";
  const db = new pg.Client({ connectionString: url.href, ssl: true });
  await db.connect();
  try {
    await db.query("CREATE ROLE anon");
    await db.query("CREATE ROLE authenticated");
    await db.query("CREATE DATABASE faultline_test");
  } finally {
    await db.end();
  }
'
# Test the same inline CA configuration used by serverless deployments.
unset NODE_EXTRA_CA_CERTS
export DATABASE_CA_CERT="$(cat "$PGDATA/server.crt")"
pnpm --filter @workspace/db migrate
pnpm typecheck:libs
node --test packages/db/scripts/legacy-examples.test.mjs
pnpm --filter @workspace/api typecheck
pnpm --filter @workspace/frontend typecheck
pnpm --filter @workspace/api test
pnpm --filter @workspace/frontend test
pnpm --filter @workspace/api build
DATABASE_CA_CERT="" node tooling/scripts/verify-workspace-tls.mjs
node tooling/scripts/verify-workspace-tls.mjs
pnpm --filter @workspace/frontend build
