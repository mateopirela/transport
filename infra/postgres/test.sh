#!/usr/bin/env sh
# Runs the whole pgTAP suite on plain PostgreSQL, without Supabase (AWS5):
# builds infra/postgres/Dockerfile, starts a throwaway container, applies the
# compatibility layer and the migrations with migrate.sh, and runs
#
#   1. infra/postgres/tests (the compatibility layer itself) and
#      supabase/tests/database on the empty database;
#   2. the demo seed (supabase/seed.sql) and supabase/seed-tests on top;
#   3. supabase/tests/database again, now on the seeded database
#
# (the same three runs as the `db` job, which uses the Supabase CLI). CI runs
# it in the `db-aws` job; locally it needs only Docker:
#
#   sh infra/postgres/test.sh            # everything
#   sh infra/postgres/test.sh --no-seed  # step 1 only
#
# TRANSPORT_PG_CONTAINER changes the container name (default
# transport-aws5-pg). The container is removed at the end, pass or fail,
# unless KEEP_CONTAINER=1. The database has the fixed local password
# `postgres` that the concurrency suites expect (they connect back with
# dblink); it is never published on a host port.
set -eu

repo=$(cd "$(dirname "$0")/../.." && pwd)
container=${TRANSPORT_PG_CONTAINER:-transport-aws5-pg}
image=${TRANSPORT_PG_IMAGE:-transport-postgres-compat:local}
seed=1
[ "${1:-}" = "--no-seed" ] && seed=0

cleanup() {
  if [ "${KEEP_CONTAINER:-0}" != "1" ]; then
    docker rm -f "$container" >/dev/null 2>&1 || true
  fi
}
trap cleanup EXIT INT TERM

echo "==> Building $image"
docker build -q -t "$image" "$repo/infra/postgres" >/dev/null

docker rm -f "$container" >/dev/null 2>&1 || true
echo "==> Starting $container"
docker run -d --name "$container" \
  -e POSTGRES_PASSWORD=postgres \
  -v "$repo:/repo:ro" \
  "$image" >/dev/null

# Wait for the server to accept TCP connections (the init scripts restart it).
i=0
until docker exec "$container" pg_isready -h 127.0.0.1 -U postgres -q 2>/dev/null &&
  docker exec "$container" psql -h 127.0.0.1 -U postgres -Atc 'select 1' >/dev/null 2>&1; do
  i=$((i + 1))
  if [ "$i" -gt 60 ]; then
    docker logs "$container" | tail -50
    echo "PostgreSQL did not start" >&2
    exit 1
  fi
  sleep 1
done

# TCP to 127.0.0.1, not the socket: the concurrency suites read the server
# address (inet_server_addr) to connect back with dblink.
run() {
  docker exec -e PGHOST=127.0.0.1 -e PGUSER=postgres -e PGPASSWORD=postgres -e PGDATABASE=postgres \
    "$container" "$@"
}

# UPGRADE_FROM=<git ref> (CI: the base branch) first migrates the database
# with the compat files and migrations of that ref and then with this
# checkout's, as on an AWS database that already exists: an edited compat
# file (they are append-only) fails here instead of in deploy-aws.yml.
if [ -n "${UPGRADE_FROM:-}" ]; then
  echo "==> Compatibility layer and migrations of $UPGRADE_FROM"
  base=$(mktemp -d "${TMPDIR:-/tmp}/transport-upgrade.XXXXXX")
  git -C "$repo" archive "$UPGRADE_FROM" infra/postgres/compat supabase/migrations | tar -x -C "$base"
  docker cp "$base/." "$container:/tmp/upgrade-base"
  rm -rf "$base"
  run sh /repo/infra/postgres/migrate.sh \
    --compat-dir /tmp/upgrade-base/infra/postgres/compat \
    --migrations-dir /tmp/upgrade-base/supabase/migrations >/dev/null
fi

echo "==> Compatibility layer and migrations"
run sh /repo/infra/postgres/migrate.sh

# The staging smoke accounts (AWS8, AWS14), applied twice and rolled back.
echo "==> Smoke fixtures"
run psql -X -q -v ON_ERROR_STOP=1 -f /repo/infra/postgres/smoke/check.sql >/dev/null

prove() {
  echo "==> pgTAP: $1"
  run pg_prove --ext .sql --failures --timer "/repo/$1"
}

prove infra/postgres/tests

# AWS13: the real PostgREST with the JWT settings of AWS and throwaway keys.
echo "==> PostgREST and the service credential"
sh "$repo/infra/postgrest/test.sh" "$container"

prove supabase/tests/database

if [ "$seed" = "1" ]; then
  echo "==> Demo seed"
  run psql -X -q -v ON_ERROR_STOP=1 -1 -f /repo/supabase/seed.sql >/dev/null
  prove supabase/seed-tests
  prove supabase/tests/database
fi

echo "==> pgTAP suite passed on plain PostgreSQL"
