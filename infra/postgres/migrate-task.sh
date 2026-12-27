#!/usr/bin/env sh
# Entry point of the migration task on AWS (migrator.Dockerfile). The task
# definition passes PGHOST, PGPORT, PGDATABASE, PGUSER and the TLS settings as
# plain values and PGPASSWORD from the cluster's Secrets Manager secret; none
# of them is printed.
#
# After the migrations (AWS8):
#   - AUTHENTICATOR_PASSWORD (from its own Secrets Manager secret) becomes
#     the password of the role authenticator, the login of PostgREST. It is
#     set again on every run, so the role always matches the secret. psql
#     reads it with \getenv: it is never on a command line or in the log,
#     and the cluster logs no statements (database-stack.ts).
#   - REALTIME_PUBLISHER_ARN (AWS10, database-stack.ts) becomes the one row
#     of app_realtime.publisher, the Lambda that the realtime triggers invoke
#     with aws_lambda. Only where aws_lambda is installed (Aurora).
#   - SMOKE_FIXTURES=1 (set by run-migration-task.sh in staging only, with
#     STAGE=staging) adds the two accounts of the PostgREST smoke test.
#
# In staging the Aurora Serverless v2 writer may be paused (scaled to zero):
# the first connection wakes it up, which takes some seconds, so wait for it
# before migrating.
set -eu

: "${PGHOST:?PGHOST is required}"
: "${PGPASSWORD:?PGPASSWORD is required}"
export PGCONNECT_TIMEOUT="${PGCONNECT_TIMEOUT:-20}"

i=0
until psql -X -At -c 'select 1' >/dev/null 2>&1; do
  i=$((i + 1))
  if [ "$i" -ge 18 ]; then
    echo "The database did not answer after $i attempts." >&2
    # One last try that shows libpq's error (it never contains the password).
    psql -X -At -c 'select 1'
    exit 1
  fi
  echo "Waiting for the database (attempt $i)..."
  sleep 10
done

here=$(dirname "$0")
sh "$here/migrate.sh"

if [ -n "${AUTHENTICATOR_PASSWORD:-}" ]; then
  echo "authenticator: login for PostgREST"
  psql -X -q -v ON_ERROR_STOP=1 <<'SQL'
\getenv authenticator_password AUTHENTICATOR_PASSWORD
alter role authenticator with login connection limit 40 password :'authenticator_password';
SQL
fi

if [ -n "${REALTIME_PUBLISHER_ARN:-}" ]; then
  echo "realtime: publisher of the signals"
  psql -X -q -v ON_ERROR_STOP=1 <<'SQL'
\getenv publisher_arn REALTIME_PUBLISHER_ARN
\o /dev/null
select set_config('transport.publisher_arn', :'publisher_arn', false);
\o
do $$
declare
  v_arn text := current_setting('transport.publisher_arn');
begin
  if not exists (select 1 from pg_extension where extname = 'aws_lambda') then
    raise notice 'aws_lambda is not installed: realtime signals stay off';
    return;
  end if;
  insert into app_realtime.publisher (id, function_arn, region)
  values (true, v_arn, split_part(v_arn, ':', 4))
  on conflict (id) do update set function_arn = excluded.function_arn, region = excluded.region;
end;
$$;
SQL
fi

if [ "${SMOKE_FIXTURES:-0}" = "1" ]; then
  if [ "${STAGE:-}" != "staging" ]; then
    echo "SMOKE_FIXTURES is only for staging (STAGE=${STAGE:-unset})." >&2
    exit 1
  fi
  echo "smoke: test accounts of the PostgREST smoke test"
  psql -X -q -v ON_ERROR_STOP=1 -1 -f "$here/smoke/fixtures.sql"
fi
