#!/usr/bin/env bash
# Smoke test of the functions that act for a user (AWS21), run by
# deploy-aws.yml in STAGING after the files one. With a real Cognito session
# of smoke-a (a client without a company, infra/postgres/smoke/fixtures.sql):
#
#   1. The session check itself (cognito-caller.ts), run here with the
#      settings of the deployed Lambda and the real keys of the pool: the
#      access token gives the account's platform id; an ID token, a broken
#      signature and a token whose session was closed are refused.
#   2. The four deployed functions through CloudFront and AWS WAF: no token is
#      refused, and so are the tokens above; the good session gets past the
#      check, to the answer Postgres gives to someone with no trip.
#      redeem-invitation (AWS22) takes no session: an unknown link is a 404.
#
# Part 2 needs "DATA_BACKEND": "aws" in the data API secret of the functions,
# which Mateo sets by hand (infra/functions/edge/README.md). Until then they
# answer `not_configured`: the run warns and only checks that no token is a
# 401. This script never reads or changes that secret.
#
# The password is new in every run; tokens are masked and only in files of
# this job. Nothing is written in the database except the rate limit counters.
set -euo pipefail

region=${AWS_REGION:?AWS_REGION is required}
if [ "${STAGE:-}" != "staging" ]; then
  echo "::error::The functions smoke test runs in staging only (STAGE=${STAGE:-unset})."
  exit 1
fi

infra=$(cd "$(dirname "$0")/../.." && pwd)
work=$(mktemp -d "${RUNNER_TEMP:-/tmp}/functions-smoke.XXXXXX")
chmod 700 "$work"
trap 'rm -rf "$work"' EXIT

parameter() {
  aws ssm get-parameter --region "$region" --name "$1" --query Parameter.Value --output text
}
api=$(parameter /transport/api/url)
pool=$(parameter /transport/auth/user-pool-id)
client=$(parameter /transport/auth/web-client-id)

USER_A=a8000000-0000-4000-8000-00000000000a
EMAIL=smoke-a@smoke.transport.invalid
# Nobody's trip or share.
NOBODY=a8000000-0000-4000-8000-0000000000ff

failures=0
check() {
  if [ "$2" = "$3" ]; then
    echo "ok   $1"
  else
    echo "FAIL $1: expected $3, got $2"
    failures=$((failures + 1))
  fi
}

# The Cognito user of smoke-a exists: infra/postgrest/smoke.sh creates it.
password="Sm0$(openssl rand -hex 24)"
echo "::add-mask::$password"
jq -n --arg pool "$pool" --arg user "$EMAIL" --arg password "$password" \
  '{UserPoolId: $pool, Username: $user, Password: $password, Permanent: true}' > "$work/password.json"
aws cognito-idp admin-set-user-password --region "$region" --cli-input-json "file://$work/password.json"
jq -n --arg client "$client" --arg user "$EMAIL" --arg password "$password" \
  '{AuthFlow: "USER_PASSWORD_AUTH", ClientId: $client, AuthParameters: {USERNAME: $user, PASSWORD: $password}}' \
  > "$work/auth.json"
aws cognito-idp initiate-auth --region "$region" --cli-input-json "file://$work/auth.json" \
  > "$work/session.json"
access=$(jq -r '.AuthenticationResult.AccessToken // empty' "$work/session.json")
id=$(jq -r '.AuthenticationResult.IdToken // empty' "$work/session.json")
rm -f "$work/password.json" "$work/auth.json" "$work/session.json"
if [ -z "$access" ] || [ -z "$id" ]; then
  echo "::error::$EMAIL did not get tokens (a challenge instead of a session?)."
  exit 1
fi
echo "::add-mask::$access"
echo "::add-mask::$id"
printf '%s' "$access" > "$work/access"
printf '%s' "$id" > "$work/id"
# The same access token with the first character of its signature changed.
signature=${access##*.}
if [ "${signature:0:1}" = "A" ]; then swapped="B${signature:1}"; else swapped="A${signature:1}"; fi
printf '%s' "${access%.*}.$swapped" > "$work/forged"

# 1. The session check, with the settings the deployed function has.
function_name=$(aws cloudformation describe-stack-resources --region "$region" \
  --stack-name TransportFunctions \
  --query "StackResources[?ResourceType=='AWS::Lambda::Function' && starts_with(LogicalResourceId, 'TripRoutePath')].PhysicalResourceId | [0]" \
  --output text)
read -r COGNITO_USER_POOL_ID COGNITO_CLIENT_IDS < <(aws lambda get-function-configuration \
  --region "$region" --function-name "$function_name" \
  --query 'Environment.Variables.[COGNITO_USER_POOL_ID, COGNITO_CLIENT_IDS]' --output text)
export COGNITO_USER_POOL_ID COGNITO_CLIENT_IDS
check "the functions trust the pool of TransportAuth" "$COGNITO_USER_POOL_ID" "$pool"
verify() { (cd "$infra" && pnpm exec tsx functions/edge/smoke-caller.ts "$@"); }

verify "$work/access" "$work/id" "$work/forged" > "$work/answers"
check "a Cognito session gives the platform user" "$(sed -n 1p "$work/answers")" "$USER_A"
check "an ID token is refused" "$(sed -n 2p "$work/answers")" refused
check "a broken signature is refused" "$(sed -n 3p "$work/answers")" refused

# 2. The deployed functions.
# call <function> <token file or -> [multipart]: prints the status; body in $work/body.
body_of() {
  case "$1" in
    trip-route-path) echo "{\"tripId\":\"$NOBODY\"}" ;;
    shared-document-url) echo "{\"shareId\":\"$NOBODY\"}" ;;
    # An upload with an empty XML: refused right after the session.
    *) echo "{\"step\":\"sign\",\"tripId\":\"$NOBODY\",\"xmlSize\":0}" ;;
  esac
}
call() {
  local args=(-s -o "$work/body" -w '%{http_code}' --max-time 40)
  : > "$work/body"
  if [ "$2" != "-" ]; then
    printf 'header = "Authorization: Bearer %s"\n' "$(cat "$2")" > "$work/curl.conf"
    args+=(-K "$work/curl.conf")
  fi
  if [ "${3:-}" = "multipart" ]; then
    args+=(-F "tripId=$NOBODY")
  else
    args+=(-H 'Content-Type: application/json' --data "$(body_of "$1")")
  fi
  curl "${args[@]}" "${api%/}/functions/v1/$1" || true
  rm -f "$work/curl.conf"
}
error_of() { jq -r '.error // empty' "$work/body" 2> /dev/null || true; }

pending=()
configured=()
modes=()
for fn in trip-route-path shared-document-url validate-carrier-cfdi issue-client-cfdi; do
  check "$fn without a token" "$(call "$fn" -)" 401
  mode=json
  status=$(call "$fn" "$work/access")
  # A paused database or a new version can need a moment.
  for attempt in $(seq 1 12); do
    case "$status" in 502 | 503 | 504 | 000) ;; *) break ;; esac
    echo "Waiting for $fn (attempt $attempt): $status $(error_of)"
    sleep 10
    status=$(call "$fn" "$work/access")
  done
  if [ "$(error_of)" = "not_configured" ]; then
    pending+=("$fn")
    continue
  fi
  # Without STORAGE_BACKEND=aws the CFDI functions only take a form.
  case "$fn" in
    *-cfdi)
      if [ "$status" = "400" ]; then
        mode=multipart
        status=$(call "$fn" "$work/access" "$mode")
      fi
      ;;
  esac
  # What Postgres (or the next step) says to a client with no trip and aal1.
  expected=404
  [ "$fn" = "validate-carrier-cfdi" ] && expected=422
  check "$fn accepts the Cognito session" "$status" "$expected"
  check "$fn refuses an ID token" "$(call "$fn" "$work/id" "$mode")" 401
  check "$fn refuses a broken signature" "$(call "$fn" "$work/forged" "$mode")" 401
  configured+=("$fn")
  modes+=("$mode")
done

# AWS22: a link nobody issued reaches the database and is refused. Redeeming
# a real one is in the rehearsal (e2e/aws/invitations.spec.ts).
status=$(curl -s -o "$work/body" -w '%{http_code}' --max-time 40 \
  -H 'Content-Type: application/json' --data "{\"token\":\"$(openssl rand -hex 32 | cut -c1-43)\"}" \
  "${api%/}/functions/v1/redeem-invitation" || true)
if [ "$(error_of)" = "not_configured" ]; then
  pending+=(redeem-invitation)
else
  check "redeem-invitation refuses an unknown link" "$status $(error_of)" "404 invalid_invitation"
fi

# A closed session: its token is still signed and has not expired.
aws cognito-idp admin-user-global-sign-out --region "$region" --user-pool-id "$pool" --username "$EMAIL"
for _ in $(seq 1 5); do
  closed=$(verify "$work/access")
  [ "$closed" = "refused" ] && break
  sleep 3
done
check "a closed session is refused" "$closed" refused
for i in "${!configured[@]}"; do
  check "${configured[$i]} refuses a closed session" \
    "$(call "${configured[$i]}" "$work/access" "${modes[$i]}")" 401
done

if [ "$failures" -gt 0 ]; then
  echo "::error::$failures functions smoke check(s) failed."
  exit 1
fi
summary="The session check passed with the real pool. Functions checked with a session: ${configured[*]:-none}."
if [ "${#pending[@]}" -gt 0 ]; then
  echo "::warning::Not tested with a session, they answer not_configured: ${pending[*]}. The data API secret of the functions needs \"DATA_BACKEND\": \"aws\" (Mateo, infra/functions/edge/README.md)."
  summary="$summary Not configured yet: ${pending[*]}."
fi
{
  echo "### Functions with a Cognito session (staging)"
  echo "$summary"
} >> "${GITHUB_STEP_SUMMARY:-/dev/null}"
echo "$summary"
