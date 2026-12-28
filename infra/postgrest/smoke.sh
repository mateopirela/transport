#!/usr/bin/env bash
# Smoke test of PostgREST on AWS (AWS8), run by deploy-aws.yml in STAGING
# after the API restarts. It proves, against the deployed stack:
#
#   - a Cognito user signs in and reads only its own profile (RLS), and a
#     second user only theirs;
#   - no token means anon (no access to profiles);
#   - an ID token, a token with a broken signature and plain HTTP are refused;
#   - only /rest/v1 reaches PostgREST;
#   - AWS13: a service token with the right claims and kid but signed by a
#     key PostgREST does not trust is refused, and the deploy role itself
#     cannot sign with the service token key (only the tagged Lambda roles).
#
# The two accounts exist in the staging database (infra/postgres/smoke/
# fixtures.sql, added by the migration task with SMOKE_FIXTURES=1). Their
# Cognito users are created here if missing, with the same uuids in
# custom:app_user_id, and get a new random password on every run. Passwords
# and tokens are masked in the log and passed to the AWS CLI through files
# that only this job can read; nothing is kept.
set -euo pipefail

region=${AWS_REGION:?AWS_REGION is required}
if [ "${STAGE:-}" != "staging" ]; then
  echo "::error::The PostgREST smoke test runs in staging only (STAGE=${STAGE:-unset})."
  exit 1
fi

work=$(mktemp -d "${RUNNER_TEMP:-/tmp}/postgrest-smoke.XXXXXX")
chmod 700 "$work"
trap 'rm -rf "$work"' EXIT

output() {
  aws cloudformation describe-stacks --region "$region" --stack-name TransportApi \
    --query "Stacks[0].Outputs[?OutputKey=='$1'].OutputValue | [0]" --output text
}
parameter() {
  aws ssm get-parameter --region "$region" --name "$1" --query Parameter.Value --output text
}

api=$(output ApiUrl)
pool=$(parameter /transport/auth/user-pool-id)
client=$(parameter /transport/auth/web-client-id)
for value in "$api" "$pool" "$client"; do
  if [ -z "$value" ] || [ "$value" = "None" ]; then
    echo "::error::TransportApi or TransportAuth is missing an output or parameter."
    exit 1
  fi
done
echo "API: $api"

USER_A=a8000000-0000-4000-8000-00000000000a
USER_B=a8000000-0000-4000-8000-00000000000b

# Signs a smoke account in (creating its Cognito user first if needed) and
# writes its access and ID tokens to $work/<name>.access and .id.
sign_in() {
  local name=$1 uuid=$2 email="smoke-$1@smoke.transport.invalid" password
  password="Sm0$(openssl rand -hex 24)"
  echo "::add-mask::$password"

  if ! aws cognito-idp admin-get-user --region "$region" --user-pool-id "$pool" \
      --username "$email" >/dev/null 2>&1; then
    aws cognito-idp admin-create-user --region "$region" --user-pool-id "$pool" \
      --username "$email" --message-action SUPPRESS \
      --user-attributes Name=email,Value="$email" Name=email_verified,Value=true \
        Name=custom:app_user_id,Value="$uuid" >/dev/null
  fi
  local attribute
  attribute=$(aws cognito-idp admin-get-user --region "$region" --user-pool-id "$pool" \
    --username "$email" --query "UserAttributes[?Name=='custom:app_user_id'].Value | [0]" --output text)
  if [ "$attribute" != "$uuid" ]; then
    echo "::error::The Cognito user $email does not carry app_user_id $uuid."
    exit 1
  fi

  jq -n --arg pool "$pool" --arg user "$email" --arg password "$password" \
    '{UserPoolId: $pool, Username: $user, Password: $password, Permanent: true}' \
    > "$work/set-password.json"
  aws cognito-idp admin-set-user-password --region "$region" \
    --cli-input-json "file://$work/set-password.json"

  jq -n --arg client "$client" --arg user "$email" --arg password "$password" \
    '{AuthFlow: "USER_PASSWORD_AUTH", ClientId: $client, AuthParameters: {USERNAME: $user, PASSWORD: $password}}' \
    > "$work/auth.json"
  aws cognito-idp initiate-auth --region "$region" --cli-input-json "file://$work/auth.json" \
    > "$work/$name.auth.json"
  rm -f "$work/set-password.json" "$work/auth.json"

  local access id
  access=$(jq -r '.AuthenticationResult.AccessToken // empty' "$work/$name.auth.json")
  id=$(jq -r '.AuthenticationResult.IdToken // empty' "$work/$name.auth.json")
  rm -f "$work/$name.auth.json"
  if [ -z "$access" ] || [ -z "$id" ]; then
    echo "::error::$email did not get tokens (a challenge instead of a session?)."
    exit 1
  fi
  echo "::add-mask::$access"
  echo "::add-mask::$id"
  printf '%s' "$access" > "$work/$name.access"
  printf '%s' "$id" > "$work/$name.id"
}

# GET <url> [token file]: prints "<status> <body>". The body is short (ids only).
request() {
  local url=$1 token_file=${2:-} args=(-s -o "$work/body" -w '%{http_code}' --max-time 30)
  if [ -n "$token_file" ]; then
    printf 'header = "Authorization: Bearer %s"\n' "$(cat "$token_file")" > "$work/curl.conf"
    args+=(-K "$work/curl.conf")
  fi
  local status
  status=$(curl "${args[@]}" "$url" || true)
  rm -f "$work/curl.conf"
  printf '%s %s' "$status" "$(head -c 300 "$work/body" 2>/dev/null)"
}

failures=0
check() {
  local label=$1 ok=$2 detail=$3
  if [ "$ok" = "1" ]; then
    echo "ok   $label"
  else
    echo "FAIL $label: $detail"
    failures=$((failures + 1))
  fi
}

sign_in a "$USER_A"
sign_in b "$USER_B"

profiles="$api/rest/v1/profiles?select=id"

# The first request can wake the staging writer (paused at 0 ACU) and a new
# task may still be loading its schema cache: retry for up to 3 minutes.
for attempt in $(seq 1 18); do
  result=$(request "$profiles" "$work/a.access")
  [ "${result%% *}" = "200" ] && break
  echo "Waiting for the API (attempt $attempt): ${result%% *}"
  sleep 10
done

own() {
  local result body
  result=$(request "$profiles" "$work/$1.access")
  body=${result#* }
  [ "${result%% *}" = "200" ] && [ "$(printf '%s' "$body" | jq -c '[.[].id]' 2>/dev/null)" = "[\"$2\"]" ] \
    && echo 1 || echo "0 $result"
}
a=$(own a "$USER_A")
check "user A reads only its own profile" "${a%% *}" "$a"
b=$(own b "$USER_B")
check "user B reads only its own profile" "${b%% *}" "$b"

anon=$(request "$profiles")
case "$anon" in
  401\ * | 403\ * | "200 []") ok=1 ;;
  *) ok=0 ;;
esac
case "$anon" in *"$USER_A"* | *"$USER_B"*) ok=0 ;; esac
check "no token reads no profile (anon)" "$ok" "$anon"

id=$(request "$profiles" "$work/a.id")
check "an ID token is refused" "$([ "${id%% *}" = "401" ] && echo 1 || echo 0)" "$id"

# The same access token with its signature changed.
token=$(cat "$work/a.access")
signature=${token##*.}
if [ "${signature:0:1}" = "A" ]; then swapped="B${signature:1}"; else swapped="A${signature:1}"; fi
printf '%s' "${token%.*}.$swapped" > "$work/forged"
forged=$(request "$profiles" "$work/forged")
check "a token with a broken signature is refused" "$([ "${forged%% *}" = "401" ] && echo 1 || echo 0)" "$forged"

outside=$(request "$api/profiles?select=id" "$work/a.access")
check "paths outside /rest/v1 never reach PostgREST" "$([ "${outside%% *}" = "404" ] && echo 1 || echo 0)" "$outside"

plain=$(request "http://${api#https://}/rest/v1/profiles?select=id")
check "plain HTTP is refused" "$([ "${plain%% *}" = "403" ] && echo 1 || echo 0)" "$plain"

# AWS13: the service credential (infra/functions/service-token/token.ts).
service_key=$(parameter /transport/service-token/signing-key-arn)
case "$service_key" in
  arn:aws:kms:*:key/*) ;;
  *)
    echo "::error::TransportServiceToken did not publish its signing key."
    exit 1
    ;;
esac
# Right claims and kid, signed by a throwaway key PostgREST does not trust.
KID="transport-service-${service_key##*/}" node --input-type=module -e '
  import { generateKeyPairSync, sign } from "node:crypto";
  const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
  const b64 = (v) => Buffer.from(JSON.stringify(v)).toString("base64url");
  const now = Math.floor(Date.now() / 1000);
  const input = `${b64({ alg: "RS256", typ: "JWT", kid: process.env.KID })}.${b64({
    iss: "transport-service", aud: "transport-postgrest", role: "service_role",
    token_use: "service", sub: "smoke", iat: now, exp: now + 300, jti: "smoke" })}`;
  process.stdout.write(`${input}.${sign("sha256", Buffer.from(input), privateKey).toString("base64url")}`);
' > "$work/foreign-service"
foreign_service=$(request "$profiles" "$work/foreign-service")
check "a service token signed by a foreign key is refused" \
  "$([ "${foreign_service%% *}" = "401" ] && echo 1 || echo 0)" "$foreign_service"

# The key policy denies kms:Sign to any principal without the signer tag,
# this administrator deploy role included.
head -c 32 /dev/urandom > "$work/digest"
if aws kms sign --region "$region" --key-id "$service_key" --message "fileb://$work/digest" \
    --message-type DIGEST --signing-algorithm RSASSA_PKCS1_V1_5_SHA_256 \
    --query KeyId --output text > /dev/null 2> "$work/sign.err"; then
  denied=0
elif grep -q 'AccessDenied' "$work/sign.err"; then
  denied=1
else
  denied=0
fi
check "the deploy role cannot sign service tokens" "$denied" "$(head -c 300 "$work/sign.err")"

if [ "$failures" -gt 0 ]; then
  echo "::error::$failures PostgREST smoke check(s) failed."
  exit 1
fi
{
  echo "### PostgREST on AWS (staging)"
  echo "$api/rest/v1: RLS, anon, ID token, signature, path, HTTPS and service credential checks passed."
} >> "${GITHUB_STEP_SUMMARY:-/dev/null}"
echo "PostgREST smoke test passed."
