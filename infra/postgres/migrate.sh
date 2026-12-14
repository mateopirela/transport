#!/usr/bin/env sh
# Applies the database schema to a plain PostgreSQL or Aurora database, with
# no Supabase (AWS5, docs/plan-aws.md §3.1 and infra/postgres/README.md):
#
#   1. the compatibility layer, infra/postgres/compat/*.sql, in order;
#   2. the migrations, supabase/migrations/*.sql, in order.
#
# Each file runs once, in its own transaction, as the role `postgres`, and is
# recorded in the same transaction:
#   - migrations in supabase_migrations.schema_migrations (the table the
#     Supabase CLI uses, so both histories line up);
#   - compat files in supabase_migrations.compat_migrations with a checksum. A
#     compat file that changed after it ran stops the run: they are
#     append-only (add a new file), because running one again could undo what
#     a later migration changed (06 sets privileges that a migration revokes).
#
# A migration that needs a Supabase-only statement replaced has a sed script
# in infra/postgres/rewrites/<migration file>.sed. The run fails if a script
# no longer changes its migration, so a rewrite never goes stale unnoticed.
#
# Connection: the standard libpq variables (PGHOST, PGPORT, PGDATABASE,
# PGUSER, PGPASSWORD, PGSSLMODE, PGSSLROOTCERT). The password is never
# printed. Usage:
#
#   sh infra/postgres/migrate.sh [--migrations-dir DIR] [--compat-dir DIR]
set -eu

here=$(cd "$(dirname "$0")" && pwd)
compat_dir="$here/compat"
rewrites_dir="$here/rewrites"
migrations_dir="$here/../../supabase/migrations"

while [ $# -gt 0 ]; do
  case "$1" in
    --migrations-dir) migrations_dir=$2; shift 2 ;;
    --compat-dir) compat_dir=$2; shift 2 ;;
    --rewrites-dir) rewrites_dir=$2; shift 2 ;;
    *) echo "unknown argument: $1" >&2; exit 64 ;;
  esac
done

for dir in "$compat_dir" "$migrations_dir"; do
  if [ ! -d "$dir" ]; then
    echo "missing directory: $dir" >&2
    exit 66
  fi
done

export PGAPPNAME="${PGAPPNAME:-transport-migrate}"
# Only warnings and errors: the NOTICEs of `if not exists` are noise.
export PGOPTIONS="${PGOPTIONS:--c client_min_messages=warning}"
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT INT TERM

psql_run() {
  psql -X -q -v ON_ERROR_STOP=1 "$@"
}

if [ "$(psql_run -At -c 'select current_user')" != "postgres" ]; then
  echo "The migrations must run as the role postgres (see compat/06_default_privileges.sql)." >&2
  exit 1
fi

psql_run <<'SQL'
create schema if not exists supabase_migrations;
revoke all on schema supabase_migrations from public;
create table if not exists supabase_migrations.schema_migrations (
  version text primary key,
  statements text[],
  name text
);
create table if not exists supabase_migrations.compat_migrations (
  name text primary key,
  checksum text not null,
  applied_at timestamptz not null default now()
);
SQL

checksum() {
  # sha256sum (GNU, busybox) or shasum (macOS).
  if command -v sha256sum >/dev/null 2>&1; then
    sha256sum "$1" | cut -d' ' -f1
  else
    shasum -a 256 "$1" | cut -d' ' -f1
  fi
}

# Every rewrite must belong to a migration that exists and still change it,
# whether that migration is pending or not.
for script in "$rewrites_dir"/*.sed; do
  [ -e "$script" ] || continue
  target=$(basename "$script" .sed)
  if [ ! -f "$migrations_dir/$target" ]; then
    echo "rewrites/$(basename "$script") has no migration $target." >&2
    exit 1
  fi
  sed -f "$script" "$migrations_dir/$target" > "$work/$target"
  if cmp -s "$migrations_dir/$target" "$work/$target"; then
    echo "rewrites/$(basename "$script") no longer changes its migration: update or delete it." >&2
    exit 1
  fi
done

compat_applied=0
for file in "$compat_dir"/*.sql; do
  name=$(basename "$file")
  case "$name" in
    *[!a-z0-9_.]*) echo "bad compat file name: $name" >&2; exit 1 ;;
  esac
  sum=$(checksum "$file")
  recorded=$(psql_run -At -v name="$name" <<'SQL'
select checksum from supabase_migrations.compat_migrations where name = :'name';
SQL
)
  if [ -n "$recorded" ]; then
    if [ "$recorded" != "$sum" ]; then
      echo "compat/$name changed after it was applied. Compat files are append-only: add a new one." >&2
      exit 1
    fi
    continue
  fi
  echo "compat: $name"
  # The file and its record commit together (psql -1 wraps every -f and -c).
  psql_run -1 -f "$file" \
    -c "insert into supabase_migrations.compat_migrations (name, checksum) values ('$name', '$sum')"
  compat_applied=$((compat_applied + 1))
done

migrations_applied=0
for file in "$migrations_dir"/*.sql; do
  name=$(basename "$file" .sql)
  version=${name%%_*}
  label=${name#*_}
  case "$version" in
    *[!0-9]* | '') echo "bad migration file name: $name.sql" >&2; exit 1 ;;
  esac
  case "$label" in
    *[!a-z0-9_]* | '') echo "bad migration file name: $name.sql" >&2; exit 1 ;;
  esac
  done_already=$(psql_run -At -v version="$version" <<'SQL'
select 1 from supabase_migrations.schema_migrations where version = :'version';
SQL
)
  [ -n "$done_already" ] && continue

  source=$file
  if [ -f "$rewrites_dir/$name.sql.sed" ]; then
    source="$work/$name.sql"
    sed -f "$rewrites_dir/$name.sql.sed" "$file" > "$source"
  fi

  echo "migration: $name"
  # The migration and its record commit together (psql -1 wraps every -f/-c).
  psql_run -1 -f "$source" \
    -c "insert into supabase_migrations.schema_migrations (version, name) values ('$version', '$label')"
  migrations_applied=$((migrations_applied + 1))
done

total=$(psql_run -At -c 'select count(*) from supabase_migrations.schema_migrations')
echo "done: $compat_applied compat file(s) and $migrations_applied migration(s) applied; $total migrations recorded."
