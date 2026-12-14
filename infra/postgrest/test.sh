#!/usr/bin/env sh
# PostgREST against the database of infra/postgres/test.sh (AWS13): the real
# PostgREST image, with the JWT settings of infra/src/stacks/api-stack.ts, and
# throwaway keys (test-tokens.mjs). It proves that
#
#   - a service token of the Lambdas runs as service_role;
#   - PostgREST refuses a service token signed by a key it does not trust (with
#     or without a kid), unsigned, expired, for another audience or without
#     one, living too long, or asking to act as a user;
#   - a Cognito access token without `aud` still works (PGRST_JWT_AUD), but it
#     can never ask for service_role nor call a service_role RPC, and neither
#     can a request without a token; an ID token is refused.
#
# Usage: sh infra/postgrest/test.sh <postgres container>. Needs Docker, curl
# and Node.js on the host. The PostgREST container and the keys are removed at
# the end.
set -eu

repo=$(cd "$(dirname "$0")/../.." && pwd)
db=${1:?usage: test.sh <postgres container>}
container="${db}-postgrest"
# Same image as infra/postgrest/Dockerfile (linux/amd64, pinned by digest).
image=${POSTGREST_TEST_IMAGE:-docker.io/postgrest/postgrest:v16.8@sha256:5098cf05ce4a0fbbccff855f8d3c05238187db1698267e5d8af0281e24533337}
port=${POSTGREST_TEST_PORT:-53013}
password="postgrest-test-$(od -An -N8 -tx1 /dev/urandom | tr -d ' \n')"

work=$(mktemp -d "${TMPDIR:-/tmp}/postgrest-test.XXXXXX")
cleanup() {
  docker rm -f "$container" >/dev/null 2>&1 || true
  docker exec "$db" psql -X -q -h 127.0.0.1 -U postgres \
    -c 'alter role authenticator nologin password null' >/dev/null 2>&1 || true
  rm -rf "$work"
}
trap cleanup EXIT INT TERM

node "$repo/infra/postgrest/test-tokens.mjs" "$work"

# PostgREST logs in as authenticator, as on AWS (its password comes from
# Secrets Manager there).
docker exec "$db" psql -X -q -h 127.0.0.1 -U postgres -v ON_ERROR_STOP=1 \
  -c "alter role authenticator login password '$password'" >/dev/null
host=$(docker inspect -f '{{range .NetworkSettings.Networks}}{{.IPAddress}}{{end}}' "$db")

docker rm -f "$container" >/dev/null 2>&1 || true
# The JWT settings must stay those of POSTGREST_ENVIRONMENT (api-stack.ts);
# infra/src/stacks/api-stack.test.ts checks this file against it.
docker run -d --name "$container" --platform "${POSTGREST_TEST_PLATFORM:-linux/amd64}" \
  -p "127.0.0.1:$port:3000" \
  -e PGRST_DB_URI="postgresql://authenticator:$password@$host:5432/postgres?sslmode=disable" \
  -e PGRST_DB_SCHEMAS=public \
  -e PGRST_DB_EXTRA_SEARCH_PATH=public,extensions \
  -e PGRST_DB_ANON_ROLE=anon \
  -e PGRST_JWT_ROLE_CLAIM_KEY='$.role' \
  -e PGRST_JWT_AUD=transport-postgrest \
  -e PGRST_DB_PRE_REQUEST=auth.check_request \
  -e PGRST_DB_CHANNEL_ENABLED=false \
  -e PGRST_OPENAPI_MODE=disabled \
  -e PGRST_LOG_LEVEL=error \
  -e PGRST_JWT_SECRET="$(cat "$work/jwks.json")" \
  "$image" >/dev/null

base="http://127.0.0.1:$port"
i=0
until curl -s -o /dev/null "$base/"; do
  i=$((i + 1))
  if [ "$i" -gt 60 ]; then
    docker logs "$container" | tail -30
    echo "PostgREST did not start" >&2
    exit 1
  fi
  sleep 1
done

# <expected status> <label> <method> <path> [token name]
failures=0
check() {
  expected=$1 label=$2 method=$3 path=$4 token=${5:-}
  set -- -s -o "$work/body" -w '%{http_code}' -X "$method" -H 'Content-Type: application/json'
  if [ -n "$token" ]; then
    printf 'header = "Authorization: Bearer %s"\n' "$(cat "$work/$token.jwt")" > "$work/curl.conf"
    set -- "$@" -K "$work/curl.conf"
  fi
  if [ "$method" = "POST" ]; then
    set -- "$@" -d '{"p_bucket": "dispatch-notifications", "p_subject": "aws13-ci"}'
  fi
  status=$(curl "$@" "$base$path" || true)
  rm -f "$work/curl.conf"
  if [ "$status" = "$expected" ]; then
    echo "ok   $label ($status)"
  else
    echo "FAIL $label: expected $expected, got $status $(head -c 200 "$work/body")"
    failures=$((failures + 1))
  fi
}

rpc=/rpc/consume_service_rate_limit
check 200 'a service token runs as service_role' POST "$rpc" service
check 401 'a service token for another audience is refused' POST "$rpc" service-other-audience
check 401 'a service token without audience is refused' POST "$rpc" service-no-audience
check 401 'a service token signed by a foreign key (same kid) is refused' POST "$rpc" service-foreign-key
check 401 'a service token signed by a foreign key (no kid) is refused' POST "$rpc" service-foreign-key-no-kid
check 401 'an unsigned service token is refused' POST "$rpc" service-unsigned
check 401 'an expired service token is refused' POST "$rpc" service-expired
check 401 'a service token living an hour is refused' POST "$rpc" service-long-lived
check 401 'a service token asking to be a user is refused' GET '/profiles?select=id' service-as-user
check 200 'a Cognito access token without aud still reads (RLS)' GET '/profiles?select=id' user
check 403 'a Cognito access token cannot call a service_role RPC' POST "$rpc" user
check 401 'a Cognito access token asking for service_role is refused' POST "$rpc" user-asking-service-role
check 401 'an ID token (aud = app client) is refused' GET '/profiles?select=id' user-id-token
check 401 'no token (anon) cannot call a service_role RPC' POST "$rpc"

if [ "$failures" -gt 0 ]; then
  docker logs "$container" 2>&1 | tail -20
  echo "$failures PostgREST check(s) failed" >&2
  exit 1
fi
echo "==> PostgREST accepts only the service credential and Cognito access tokens"
