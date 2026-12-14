#!/usr/bin/env sh
# Entry point of the migration task on AWS (migrator.Dockerfile). The task
# definition passes PGHOST, PGPORT, PGDATABASE, PGUSER and the TLS settings as
# plain values and PGPASSWORD from the cluster's Secrets Manager secret; none
# of them is printed.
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

exec sh "$(dirname "$0")/migrate.sh"
