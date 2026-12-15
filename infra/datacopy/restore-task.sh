#!/usr/bin/env sh
# Entry point of the restore task on AWS (restore.Dockerfile, stack
# TransportDataCopy, AWS11). Loads a dump of dump-source.sh into Aurora,
# replacing the platform's data, in ONE transaction: if anything fails,
# nothing changes.
#
# The task definition passes PGHOST, PGPORT, PGDATABASE, PGUSER, the TLS
# settings, STAGE and COPY_BUCKET; PGPASSWORD comes from the cluster's
# Secrets Manager secret. run-restore-task.sh passes COPY_PREFIX (runs/<id>)
# and, only for a confirmed production run, ALLOW_PRODUCTION=1. Nothing
# secret is printed and no row is printed: only table names and counts.
#
# What it replaces: every table of the schema public (except the ones an
# extension owns), every table of the schema auth (accounts; sessions and
# factors stay empty: Cognito keeps them) and storage.objects. It does not
# touch storage.buckets, cron, app_realtime or supabase_migrations, which
# belong to the migrations and to this environment.
#
# Triggers: the user triggers of those tables are disabled during the load
# (ALTER TABLE ... DISABLE TRIGGER USER, which needs only the table owner,
# the master user), so loading does not create profiles, audit rows or
# realtime signals. The foreign keys among those tables are dropped for the
# load and added back at the end, which checks every row: the load fails if a
# row points to nothing (restore.sql).
set -eu

: "${PGHOST:?PGHOST is required}"
: "${PGPASSWORD:?PGPASSWORD is required}"
: "${STAGE:?STAGE is required}"
: "${COPY_BUCKET:?COPY_BUCKET is required}"
: "${COPY_PREFIX:?COPY_PREFIX is required}"
case "$COPY_PREFIX" in
  runs/[A-Za-z0-9-]*) ;;
  *) echo "COPY_PREFIX must look like runs/<id>." >&2; exit 1 ;;
esac
case "$COPY_PREFIX" in *[!A-Za-z0-9/-]*) echo "COPY_PREFIX has unexpected characters." >&2; exit 1 ;; esac
if [ "$STAGE" = "production" ] && [ "${ALLOW_PRODUCTION:-0}" != "1" ]; then
  echo "A restore into production needs the confirmed production run (runbook §4)." >&2
  exit 1
fi
export PGCONNECT_TIMEOUT="${PGCONNECT_TIMEOUT:-20}"

here=$(cd "$(dirname "$0")" && pwd)

wait_for_database() {
  i=0
  until psql -X -At -c 'select 1' >/dev/null 2>&1; do
    i=$((i + 1))
    if [ "$i" -ge 18 ]; then
      echo "The database did not answer after $i attempts." >&2
      psql -X -At -c 'select 1'
      exit 1
    fi
    echo "Waiting for the database (attempt $i)..."
    sleep 10
  done
}

# RESUME_CRON=1: only turn the pg_cron jobs back on, after a production copy
# was checked (runbook §4). A production restore leaves them paused.
if [ "${RESUME_CRON:-0}" = "1" ]; then
  wait_for_database
  # Only the jobs a copy paused (restore.sql), never one stopped by hand.
  psql -X -q -v ON_ERROR_STOP=1 -1 >/dev/null <<'SQL'
update cron.job set active = true
where jobid in (select jobid from datacopy.paused_cron_jobs);
delete from datacopy.paused_cron_jobs;
SQL
  echo "pg_cron jobs active in $STAGE: $(psql -X -At -c 'select count(*) from cron.job where active')"
  exit 0
fi

work=$(mktemp -d /tmp/restore.XXXXXX)
trap 'rm -rf "$work"' EXIT

files="data.sql auth_users.tsv storage_objects.tsv counts.tsv manifest.json SHA256SUMS"
if [ -n "${LOCAL_DUMP_DIR:-}" ]; then
  # Tests only (infra/datacopy/test.sh): the dump from a mounted folder.
  for file in $files; do cp "$LOCAL_DUMP_DIR/$file" "$work/$file"; done
else
  echo "Downloading s3://$COPY_BUCKET/$COPY_PREFIX/"
  for file in $files; do
    aws s3 cp --only-show-errors "s3://$COPY_BUCKET/$COPY_PREFIX/$file" "$work/$file"
  done
fi
(cd "$work" && sha256sum -c SHA256SUMS) >/dev/null || {
  echo "The dump does not match its checksums (incomplete upload?)." >&2
  exit 1
}

target_stage=$(sed -n 's/.*"targetStage": *"\([a-z]*\)".*/\1/p' "$work/manifest.json")
dump_migration=$(sed -n 's/.*"latestMigration": *"\([0-9]*\)".*/\1/p' "$work/manifest.json")
source_label=$(sed -n 's/.*"source": *"\([a-z0-9-]*\)".*/\1/p' "$work/manifest.json")
if [ "$target_stage" != "$STAGE" ]; then
  echo "This dump is for '$target_stage', and this task restores into '$STAGE'." >&2
  exit 1
fi

wait_for_database

target_migration=$(psql -X -At -c 'select max(version) from supabase_migrations.schema_migrations')
if [ "$target_migration" != "$dump_migration" ]; then
  echo "The dump is at migration $dump_migration and $STAGE at $target_migration: deploy the same commit first." >&2
  exit 1
fi

echo "Before: $(psql -X -At -c 'select count(*) from auth.users') accounts, $(psql -X -At -c 'select count(*) from storage.objects') files in $STAGE"
echo "Restoring $source_label (migration $dump_migration) into $STAGE..."

# \copy reads the files on this side; it runs from $work, so the file names
# are plain literals. The column lists are fixed files of this folder.
printf '\\copy auth.users (%s) from %s\n' "$(cat "$here/auth-users.columns")" "'auth_users.tsv'" > "$work/load-auth.sql"
printf '\\copy storage.objects (%s) from %s\n' "$(cat "$here/storage-objects.columns")" "'storage_objects.tsv'" > "$work/load-storage.sql"

# PostgreSQL does not roll back setval: the sequence values of the dump go
# in a second step, after the load committed, so a failed load leaves the
# sequences as they were.
grep -v '^SELECT pg_catalog.setval(' "$work/data.sql" > "$work/load-data.sql"
grep '^SELECT pg_catalog.setval(' "$work/data.sql" > "$work/sequences.sql" || true

# pg_cron jobs are paused during the load. In staging they come back on at
# the end; in production they stay paused until the copy is checked
# (RESUME_CRON=1, runbook §4), so no job changes the copied data first.
resume_cron=on
[ "$STAGE" = "production" ] && resume_cron=off
# Only production keeps the push tokens of the copy (restore.sql): anywhere
# else its notifications would reach the phones of real users.
keep_push_tokens=off
[ "$STAGE" = "production" ] && keep_push_tokens=on
# SMOKE_FIXTURES=1 (run-restore-task.sh, staging only) puts the PostgREST
# smoke test accounts back in the same transaction (restore.sql).
smoke_fixtures=off
if [ "${SMOKE_FIXTURES:-0}" = "1" ]; then
  if [ "$STAGE" != "staging" ]; then
    echo "SMOKE_FIXTURES is only for staging (STAGE=$STAGE)." >&2
    exit 1
  fi
  smoke_fixtures=on
fi

(cd "$work" && psql -X -q -v ON_ERROR_STOP=1 -v resume_cron="$resume_cron" -v smoke_fixtures="$smoke_fixtures" \
  -v keep_push_tokens="$keep_push_tokens" -f "$here/restore.sql")
psql -X -q -v ON_ERROR_STOP=1 -1 -f "$work/sequences.sql" >/dev/null

psql -X -q -v ON_ERROR_STOP=1 -c 'analyze'
[ "$keep_push_tokens" = "off" ] && echo "Push tokens in $STAGE after the copy: $(psql -X -At -c 'select count(*) from public.push_tokens') (the copy deletes them)"
echo "Restored. Rows per table:"
sort "$work/counts.tsv" | awk -F'\t' '$2 > 0 { printf "  %-45s %s\n", $1, $2 }'
echo "After: $(psql -X -At -c 'select count(*) from auth.users') accounts, $(psql -X -At -c 'select count(*) from storage.objects') files in $STAGE"
echo "pg_cron jobs active: $(psql -X -At -c 'select count(*) from cron.job where active') of $(psql -X -At -c 'select count(*) from cron.job')"
