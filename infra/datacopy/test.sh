#!/usr/bin/env sh
# Tests the copy of the data (AWS11) with Docker only, no AWS and no
# Supabase. The source and the target are PostgreSQL containers of
# infra/postgres/Dockerfile with the compatibility layer and the migrations,
# one after the other (only one database runs at a time):
#
#   1. the source gets the demo seed and a file row; dump-source.sh dumps it
#      (for staging and for production) and the script checks that its
#      session refuses writes;
#   2. the target, empty, gets the dumps through the restore image
#      (restore.Dockerfile), and the script checks that
#        - every table has the rows of the source, the triggers are back on;
#        - no password, token or second factor reaches the target;
#        - restoring twice gives the same result (it replaces);
#        - a dump for another stage, a production restore without the
#          confirmed run, a tampered file, a different migration and a load
#          that breaks a foreign key are refused and change nothing.
#
#   sh infra/datacopy/test.sh
#
# CI runs it in the job `datacopy`. The containers publish no ports and are
# removed at the end, with their volumes.
set -eu

repo=$(cd "$(dirname "$0")/../.." && pwd)
prefix=${TRANSPORT_COPY_PREFIX:-transport-aws11-copy}
network="$prefix-net"
db="$prefix-db"
pg_image=transport-postgres-compat:local
restore_image=transport-restore:local
# The image of dump-source.sh and of the migration task.
alpine_image=public.ecr.aws/docker/library/postgres:17-alpine@sha256:69bacad2d537e24ac7f3e54cf875c3f0c2e8a985a40db3f63d27ab777748cd67
work=$(mktemp -d "${TMPDIR:-/tmp}/transport-copy.XXXXXX")

cleanup() {
  docker rm -fv "$db" >/dev/null 2>&1 || true
  docker network rm "$network" >/dev/null 2>&1 || true
  rm -rf "$work"
}
trap cleanup EXIT INT TERM

echo "==> Building the images"
docker build -q -t "$pg_image" "$repo/infra/postgres" >/dev/null
docker build -q -t "$restore_image" -f "$repo/infra/datacopy/restore.Dockerfile" "$repo" >/dev/null

docker rm -fv "$db" >/dev/null 2>&1 || true
docker network rm "$network" >/dev/null 2>&1 || true
docker network create "$network" >/dev/null

run() { docker exec -e PGHOST=127.0.0.1 -e PGUSER=postgres -e PGPASSWORD=postgres "$db" "$@"; }
sql() { run psql -X -At -v ON_ERROR_STOP=1 -c "$1"; }

# A fresh database with the compatibility layer and the migrations.
start_database() {
  docker rm -fv "$db" >/dev/null 2>&1 || true
  docker run -d --name "$db" --network "$network" -e POSTGRES_PASSWORD=postgres \
    -v "$repo:/repo:ro" "$pg_image" >/dev/null
  i=0
  until run psql -X -Atc 'select 1' >/dev/null 2>&1; do
    i=$((i + 1))
    [ "$i" -gt 60 ] && { docker logs "$db" | tail -30; echo "PostgreSQL did not start" >&2; exit 1; }
    sleep 1
  done
  run sh /repo/infra/postgres/migrate.sh >/dev/null
}

failures=0
check() {
  if [ "$2" = "$3" ]; then
    echo "ok   $1"
  else
    echo "FAIL $1: got '$2', expected '$3'"
    failures=$((failures + 1))
  fi
}

# Every table of the copy with its row count (the same query on both sides).
# Sessions, tokens and factors are never copied, so they count as empty.
counts_query="select string_agg(format('%s=%s', name,
    case when name in ('auth.sessions', 'auth.refresh_tokens', 'auth.mfa_factors', 'auth.identities') and current_setting('copy.side', true) = 'source' then '0'
    else (xpath('/row/c/text()', query_to_xml(format('select count(*) as c from %s', rel), false, true, '')))[1]::text end), ',' order by name)
  from (select c.oid::regclass as rel, n.nspname || '.' || c.relname as name from pg_class c join pg_namespace n on n.oid = c.relnamespace
        where c.relkind = 'r' and (n.nspname in ('public', 'auth') or (n.nspname = 'storage' and c.relname = 'objects'))
          and not exists (select 1 from pg_depend d where d.classid = 'pg_class'::regclass and d.objid = c.oid and d.deptype = 'e')
          and c.relname <> 'rate_limit_counters') t"

# ---------------------------------------------------------------------------
# 1. Source
# ---------------------------------------------------------------------------

echo "==> Source: migrations, demo seed and a file row"
start_database
run psql -X -q -v ON_ERROR_STOP=1 -1 -f /repo/supabase/seed.sql >/dev/null
sql "insert into storage.objects (bucket_id, name, owner, metadata)
  select 'trip-documents', 'rehearsal/aws11.pdf', id, '{\"size\": 1024, \"mimetype\": \"application/pdf\"}'
  from auth.users order by email limit 1" >/dev/null
# A phone of a real user: production keeps it, staging must not.
sql "insert into public.push_tokens (user_id, token, platform)
  select id, 'ExponentPushToken[copytest0001]', 'android' from auth.users order by email limit 1" >/dev/null

probe=$(docker run --rm --network "$network" -e PGHOST="$db" -e PGUSER=postgres -e PGPASSWORD=postgres \
  -e PGOPTIONS='-c default_transaction_read_only=on' "$alpine_image" \
  psql -X -At -c "create table public.copy_write_probe (id int)" 2>&1 || true)
case "$probe" in *"read-only transaction"*) ok=yes ;; *) ok=no ;; esac
check "a write in the dump's session fails" "$ok" yes

dump() {
  SOURCE_DB_URL="postgresql://postgres:postgres@$db:5432/postgres?sslmode=disable" \
    OUT_DIR="$work/$1" TARGET_STAGE="$1" SOURCE_LABEL=test DOCKER_NETWORK="$network" \
    bash "$repo/infra/datacopy/dump-source.sh" >/dev/null
}
dump staging
dump production
check "the dump has no password column" \
  "$(grep -c encrypted_password "$repo/infra/datacopy/auth-users.columns" || true)" 0
source_counts=$(run env PGOPTIONS='-c copy.side=source' psql -X -At -v ON_ERROR_STOP=1 -c "$counts_query")
# Staging gets every row but the push tokens.
staging_counts=$(printf '%s' "$source_counts" | sed 's/public\.push_tokens=[0-9]*/public.push_tokens=0/')
check "the source has a push token" "$(sql "select count(*) > 0 from public.push_tokens")" t
source_accounts=$(sql "select count(*) from auth.users")
sequences_query="select string_agg(format('%s=%s', sequencename, coalesce(last_value::text, 'unset')), ',' order by sequencename) from pg_sequences where schemaname = 'public'"
source_sequences=$(sql "$sequences_query")
source_cron=$(sql "select count(*) from cron.job where active")
source_factors=$(sql "select count(*) from auth.mfa_factors")
echo "     (source: $source_accounts accounts, $source_factors second factors)"

# ---------------------------------------------------------------------------
# 2. Target
# ---------------------------------------------------------------------------

echo "==> Target: migrations only"
start_database
# Something the copy must replace, never keep.
sql "set session_replication_role = replica; insert into auth.users (id, email, encrypted_password) values (gen_random_uuid(), 'stale@copy.invalid', 'x')" >/dev/null

restore() {
  dir=$1
  stage=$2
  shift 2
  # As this user: the dump folder is 0700 (dump-source.sh), as on the runner.
  docker run --rm --network "$network" --user "$(id -u):$(id -g)" -v "$work/$dir:/dump:ro" \
    -e PGHOST="$db" -e PGUSER=postgres -e PGPASSWORD=postgres -e PGDATABASE=postgres \
    -e PGSSLMODE=disable -e STAGE="$stage" -e COPY_BUCKET=local -e COPY_PREFIX=runs/test \
    -e LOCAL_DUMP_DIR=/dump "$@" "$restore_image"
}
# refused <text> <restore args>: "refused" only if the restore fails with <text>.
refused() {
  reason=$1
  shift
  if out=$(restore "$@" 2>&1); then
    echo ran
  else
    case "$out" in *"$reason"*) echo refused ;; *) printf 'failed otherwise: %s' "$(printf '%s' "$out" | tail -3)" ;; esac
  fi
}

echo "==> Dump and restore"
restore staging staging >/dev/null
check "every table has the source's rows" "$(sql "$counts_query")" "$staging_counts"
check "no push token reaches staging" "$(sql "select count(*) from public.push_tokens")" 0
check "the stale account is gone" "$(sql "select count(*) from auth.users where email = 'stale@copy.invalid'")" 0
check "every account is copied" "$(sql "select count(*) from auth.users")" "$source_accounts"
check "no password reaches the target" "$(sql "select count(*) from auth.users where encrypted_password is not null")" 0
check "no token reaches the target" \
  "$(sql "select count(*) from auth.users where coalesce(confirmation_token, '') <> '' or coalesce(recovery_token, '') <> ''")" 0
check "no second factor reaches the target" "$(sql "select count(*) from auth.mfa_factors")" 0
check "the file row is copied" "$(sql "select count(*) from storage.objects where name = 'rehearsal/aws11.pdf'")" 1
check "the sequences have the source's values" "$(sql "$sequences_query")" "$source_sequences"
check "pg_cron jobs are back on in staging" "$(sql "select count(*) from cron.job where active")" "$source_cron"
check "every user trigger is back on" \
  "$(sql "select count(*) from pg_trigger t join pg_class c on c.oid = t.tgrelid join pg_namespace n on n.oid = c.relnamespace where not t.tgisinternal and t.tgenabled <> 'O' and n.nspname in ('public', 'auth', 'storage')")" 0

echo "==> Staging keeps the PostgREST smoke test accounts"
restore staging staging -e SMOKE_FIXTURES=1 >/dev/null
check "the smoke accounts are back, with their profiles" \
  "$(sql "select count(*) from public.profiles where id in ('a8000000-0000-4000-8000-00000000000a', 'a8000000-0000-4000-8000-00000000000b')")" 2
check "SMOKE_FIXTURES is refused outside staging" "$(refused "only for staging" production production -e ALLOW_PRODUCTION=1 -e SMOKE_FIXTURES=1)" refused

echo "==> Restoring twice replaces"
restore staging staging >/dev/null
check "same rows after a second restore" "$(sql "$counts_query")" "$staging_counts"

echo "==> Production: confirmed copy, pg_cron paused until resumed"
# A job stopped by hand before the copy must stay stopped after resuming.
stopped_job=$(sql "select jobid from cron.job where active order by jobid limit 1")
sql "update cron.job set active = false where jobid = $stopped_job" >/dev/null
restore production production -e ALLOW_PRODUCTION=1 >/dev/null
check "a confirmed production copy loads, push tokens included" "$(sql "$counts_query")" "$source_counts"
check "pg_cron jobs stay paused after a production copy" "$(sql "select count(*) from cron.job where active")" 0
restore production production -e ALLOW_PRODUCTION=1 -e RESUME_CRON=1 >/dev/null
check "RESUME_CRON turns back on the jobs the copy paused" "$(sql "select count(*) from cron.job where active")" "$((source_cron - 1))"
check "a job stopped by hand stays stopped" "$(sql "select active from cron.job where jobid = $stopped_job")" f
sql "update cron.job set active = true where jobid = $stopped_job" >/dev/null

echo "==> Refusals"
# A sequence ahead of the dump: a failed load must not move it back.
first_sequence=$(sql "select format('%I.%I', schemaname, sequencename) from pg_sequences where schemaname = 'public' order by sequencename limit 1")
sql "select setval('$first_sequence', 999999)" >/dev/null
before=$(sql "$counts_query")
check "a dump for staging is refused by production" "$(refused "is for 'staging'" staging production -e ALLOW_PRODUCTION=1)" refused
check "production without the confirmed run is refused" "$(refused "needs the confirmed production run" production production)" refused
check "a dump for production is refused by staging" "$(refused "is for 'production'" production staging)" refused

cp -R "$work/staging" "$work/tampered"
printf '\n-- tampered\n' >> "$work/tampered/data.sql"
check "a tampered dump is refused" "$(refused "does not match its checksums" tampered staging)" refused

sql "insert into supabase_migrations.schema_migrations (version, name) values ('99991231000000', 'later')" >/dev/null
check "a different migration is refused" "$(refused "deploy the same commit first" staging staging)" refused
sql "delete from supabase_migrations.schema_migrations where version = '99991231000000'" >/dev/null

# The first account goes missing: its profile breaks a foreign key halfway.
cp -R "$work/staging" "$work/broken"
sed -i.bak 1d "$work/broken/auth_users.tsv" && rm -f "$work/broken/auth_users.tsv.bak"
(cd "$work/broken" && { sha256sum data.sql auth_users.tsv storage_objects.tsv counts.tsv manifest.json 2>/dev/null ||
  shasum -a 256 data.sql auth_users.tsv storage_objects.tsv counts.tsv manifest.json; } > SHA256SUMS)
check "a load that breaks a foreign key fails" "$(refused "violates foreign key constraint" broken staging)" refused
check "a refused or failed restore changes nothing" "$(sql "$counts_query")" "$before"
check "a failed load leaves the sequences alone" "$(sql "select last_value from $first_sequence")" 999999
check "a failed load leaves pg_cron as it was" "$(sql "select count(*) from cron.job where active")" "$source_cron"

if [ "$failures" -gt 0 ]; then
  echo "$failures check(s) failed." >&2
  exit 1
fi
echo "==> The copy of the data works"
