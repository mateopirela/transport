#!/usr/bin/env bash
# Dumps the platform's data from a Supabase database, READ ONLY, for the copy
# to Aurora (AWS11, docs/runbook-corte-aws.md). It writes to OUT_DIR:
#
#   data.sql           pg_dump --data-only of the schema public (COPY rows and
#                      the sequence values), without rate_limit_counters;
#   auth_users.tsv     the accounts (auth.users) with the columns the
#                      compatibility layer has (infra/postgres/compat/
#                      02_auth.sql), never passwords, tokens or factors;
#   storage_objects.tsv the file metadata (storage.objects) of the five buckets;
#   counts.tsv         the rows of each table in those files, which the
#                      restore task checks after loading;
#   manifest.json      source label, target stage, latest migration, time;
#   SHA256SUMS         checksums of the files above.
#
#   SOURCE_DB_URL=postgresql://... SOURCE_DB_CA_CERT="$(cat prod-ca.crt)" \
#     OUT_DIR=/tmp/copy TARGET_STAGE=staging SOURCE_LABEL=supabase-production \
#     bash infra/datacopy/dump-source.sh
#
# Read only, three ways: every session runs with default_transaction_read_only
# (the script checks it before reading), pg_dump takes a read-only snapshot,
# and the script never sends a write. Use the read-only role of the runbook
# (§2) where possible.
#
# The connection string is a secret. It is split into PG* variables in a 0600
# env file passed to the container, so it is never on a command line nor in
# the log. pg_dump and psql run in the same postgres:17 image as the migration
# task (Docker is the only requirement), on the host network so a local stack
# (the rehearsal) is reachable at 127.0.0.1. DOCKER_NETWORK picks another
# network (infra/datacopy/test.sh).
#
# Order matters: pg_dump first, then auth.users, then storage.objects. Rows
# created while the script runs are then always a superset in the later
# files (an account without a profile, a file row nobody points to), never a
# profile whose account is missing. In the cutover the source is stopped for
# writes (runbook §4), so the three files are one moment.
set -euo pipefail

: "${SOURCE_DB_URL:?SOURCE_DB_URL is required (a secret; see infra/datacopy/README.md)}"
: "${OUT_DIR:?OUT_DIR is required}"
: "${TARGET_STAGE:?TARGET_STAGE is required (staging or production)}"
case "$TARGET_STAGE" in staging | production) ;; *)
  echo "TARGET_STAGE must be staging or production, not '$TARGET_STAGE'." >&2
  exit 1
  ;;
esac
label=${SOURCE_LABEL:-unknown}
case "$label" in *[!a-z0-9-]*)
  echo "SOURCE_LABEL may only hold a-z, 0-9 and '-'." >&2
  exit 1
  ;;
esac

here=$(cd "$(dirname "$0")" && pwd)
repo=$(cd "$here/../.." && pwd)
# Same image as infra/postgres/migrator.Dockerfile.
image=${PG_IMAGE:-public.ecr.aws/docker/library/postgres:17-alpine@sha256:69bacad2d537e24ac7f3e54cf875c3f0c2e8a985a40db3f63d27ab777748cd67}

mkdir -p "$OUT_DIR"
chmod 700 "$OUT_DIR"
out=$(cd "$OUT_DIR" && pwd)
if [ -n "$(ls -A "$out")" ]; then
  echo "OUT_DIR ($out) must be empty." >&2
  exit 1
fi

env_file=$(mktemp "${RUNNER_TEMP:-${TMPDIR:-/tmp}}/datacopy-env.XXXXXX")
chmod 600 "$env_file"
trap 'rm -f "$env_file"' EXIT

# postgresql://user:password@host:port/db?sslmode=... -> PG* variables.
node "$here/pg-env.mjs" > "$env_file"

# A remote source is verified against its CA (SOURCE_DB_CA_CERT, the PEM of
# the certificate Supabase gives in Database settings), mounted read only.
ca_dir=$(mktemp -d "${RUNNER_TEMP:-${TMPDIR:-/tmp}}/datacopy-ca.XXXXXX")
trap 'rm -f "$env_file"; rm -rf "$ca_dir"' EXIT
if grep -q '^PGSSLROOTCERT=' "$env_file"; then
  if [ -z "${SOURCE_DB_CA_CERT:-}" ]; then
    echo "SOURCE_DB_CA_CERT is required for a remote source (the CA certificate of the database)." >&2
    exit 1
  fi
  printf '%s\n' "$SOURCE_DB_CA_CERT" > "$ca_dir/root.crt"
  if ! grep -q 'BEGIN CERTIFICATE' "$ca_dir/root.crt"; then
    echo "SOURCE_DB_CA_CERT is not a PEM certificate." >&2
    exit 1
  fi
fi
chmod 755 "$ca_dir"
chmod 644 "$ca_dir"/* 2>/dev/null || true
# Read only for every statement of every session.
echo 'PGOPTIONS=-c default_transaction_read_only=on -c statement_timeout=0' >> "$env_file"

pg() {
  docker run --rm -i --network "${DOCKER_NETWORK:-host}" --env-file "$env_file" \
    --user "$(id -u):$(id -g)" -v "$out:/out" -v "$ca_dir:/ca:ro" -w /out "$image" "$@"
}

read_only=$(pg psql -X -At -c 'show transaction_read_only')
if [ "$read_only" != "on" ]; then
  echo "The source session is not read only (transaction_read_only=$read_only); stopping." >&2
  exit 1
fi

# The schema must be the one the target has: same migrations on both sides.
repo_latest=$(find "$repo/supabase/migrations" -name '*.sql' -exec basename {} \; |
  sed -n 's/^\([0-9]\{14\}\)_.*/\1/p' | sort | tail -1)
source_latest=$(pg psql -X -At -c 'select max(version) from supabase_migrations.schema_migrations')
if [ "$source_latest" != "$repo_latest" ]; then
  echo "The source is at migration $source_latest and this checkout at $repo_latest." >&2
  echo "Copy from the commit whose migrations the source has (runbook §2)." >&2
  exit 1
fi
echo "Source at migration $source_latest ($label -> $TARGET_STAGE)"

echo "Dumping public (data only)..."
pg pg_dump --data-only --schema=public \
  --exclude-table-data=public.rate_limit_counters \
  --no-owner --no-privileges --serializable-deferrable \
  --file=/out/data.sql

echo "Exporting auth.users (without passwords or tokens)..."
pg psql -X -q -v ON_ERROR_STOP=1 -c "\\copy (select $(cat "$here/auth-users.columns") from auth.users order by id) to '/out/auth_users.tsv'"

echo "Exporting storage.objects..."
pg psql -X -q -v ON_ERROR_STOP=1 -c "\\copy (select $(cat "$here/storage-objects.columns") from storage.objects where bucket_id in ($(sed "s/[^,]*/'&'/g" "$here/buckets")) order by bucket_id, name) to '/out/storage_objects.tsv'"

# Rows per table, counted in the files themselves: the restore checks that
# it loaded exactly this. Text COPY keeps one row per line.
{
  awk '
    /^COPY [^ ]+ / { table = $2; n = 0; inside = 1; next }
    inside && /^\\\.$/ { print table "\t" n; inside = 0; next }
    inside { n++ }
  ' "$out/data.sql"
  printf 'auth.users\t%s\n' "$(wc -l < "$out/auth_users.tsv" | tr -d ' ')"
  printf 'storage.objects\t%s\n' "$(wc -l < "$out/storage_objects.tsv" | tr -d ' ')"
} > "$out/counts.tsv"

node -e '
  const [label, stage, migration] = process.argv.slice(1);
  process.stdout.write(JSON.stringify({
    source: label,
    targetStage: stage,
    latestMigration: migration,
    createdAt: new Date().toISOString(),
  }, null, 2) + "\n");
' "$label" "$TARGET_STAGE" "$source_latest" > "$out/manifest.json"

(cd "$out" && sha256sum data.sql auth_users.tsv storage_objects.tsv counts.tsv manifest.json 2>/dev/null ||
  shasum -a 256 data.sql auth_users.tsv storage_objects.tsv counts.tsv manifest.json) > "$out/SHA256SUMS.tmp"
mv "$out/SHA256SUMS.tmp" "$out/SHA256SUMS"
chmod 600 "$out"/*

tables=$(wc -l < "$out/counts.tsv" | tr -d ' ')
rows=$(awk -F'\t' '{ s += $2 } END { print s + 0 }' "$out/counts.tsv")
echo "Dump ready: $tables tables, $rows rows, in $out"
