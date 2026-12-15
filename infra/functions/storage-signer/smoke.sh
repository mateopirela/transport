#!/usr/bin/env bash
# End-to-end test of the files in S3 (AWS14), run by deploy-aws.yml in STAGING
# after the PostgREST smoke test. Through CloudFront and AWS WAF, with the
# Cognito session of smoke-c (a client with its own company, infra/postgres/
# smoke/fixtures.sql), it proves against the deployed stacks:
#
#   - sign, PUT, confirm and read a document; the bytes come back equal;
#   - before confirm the file carries the pending tag and cannot be read;
#     after confirm the tag is gone;
#   - a PUT without the pending tag header, and a second PUT, are refused;
#   - another user can neither read the file nor upload to that company;
#   - the lifecycle rule that deletes unconfirmed uploads is on.
#
# Each run leaves one small confirmed PDF in staging, and one unconfirmed that
# the lifecycle rule removes. Passwords, tokens and signed URLs are masked or
# kept in files only this job can read.
set -euo pipefail

region=${AWS_REGION:?AWS_REGION is required}
if [ "${STAGE:-}" != "staging" ]; then
  echo "::error::The storage smoke test runs in staging only (STAGE=${STAGE:-unset})."
  exit 1
fi

work=$(mktemp -d "${RUNNER_TEMP:-/tmp}/storage-smoke.XXXXXX")
chmod 700 "$work"
trap 'rm -rf "$work"' EXIT

parameter() {
  aws ssm get-parameter --region "$region" --name "$1" --query Parameter.Value --output text
}
api=$(parameter /transport/api/url)
pool=$(parameter /transport/auth/user-pool-id)
client=$(parameter /transport/auth/web-client-id)
bucket=$(parameter /transport/storage/bucket-name)
signer="${api%/}/functions/v1/storage-signer"

COMPANY=a8000000-0000-4000-8000-0000000000c1

# Signs a smoke account in (creating its Cognito user if needed) and writes
# its access token to $work/<name>.access. Same steps as infra/postgrest/smoke.sh.
sign_in() {
  local name=$1 uuid=$2 email="smoke-$1@smoke.transport.invalid" password access
  password="Sm0$(openssl rand -hex 24)"
  echo "::add-mask::$password"
  if ! aws cognito-idp admin-get-user --region "$region" --user-pool-id "$pool" \
      --username "$email" >/dev/null 2>&1; then
    aws cognito-idp admin-create-user --region "$region" --user-pool-id "$pool" \
      --username "$email" --message-action SUPPRESS \
      --user-attributes Name=email,Value="$email" Name=email_verified,Value=true \
        Name=custom:app_user_id,Value="$uuid" >/dev/null
  fi
  jq -n --arg pool "$pool" --arg user "$email" --arg password "$password" \
    '{UserPoolId: $pool, Username: $user, Password: $password, Permanent: true}' \
    > "$work/set-password.json"
  aws cognito-idp admin-set-user-password --region "$region" \
    --cli-input-json "file://$work/set-password.json"
  jq -n --arg client "$client" --arg user "$email" --arg password "$password" \
    '{AuthFlow: "USER_PASSWORD_AUTH", ClientId: $client, AuthParameters: {USERNAME: $user, PASSWORD: $password}}' \
    > "$work/auth.json"
  access=$(aws cognito-idp initiate-auth --region "$region" \
    --cli-input-json "file://$work/auth.json" \
    --query AuthenticationResult.AccessToken --output text)
  rm -f "$work/set-password.json" "$work/auth.json"
  if [ -z "$access" ] || [ "$access" = "None" ]; then
    echo "::error::$email did not get an access token."
    exit 1
  fi
  echo "::add-mask::$access"
  printf '%s' "$access" > "$work/$name.access"
}

# sign <user> <json>: POST to the signer. Prints the status; body in $work/answer.
sign() {
  printf 'header = "Authorization: Bearer %s"\n' "$(cat "$work/$1.access")" > "$work/curl.conf"
  curl -s -o "$work/answer" -w '%{http_code}' --max-time 30 -K "$work/curl.conf" \
    -H 'Content-Type: application/json' --data "$2" "$signer" || true
  rm -f "$work/curl.conf"
}

# put <file> [skip-tag]: PUT to the URL of the last answer with its headers.
put() {
  local filter='.headers | to_entries[]'
  [ "${2:-}" = "skip-tag" ] && filter='.headers | to_entries[] | select(.key != "x-amz-tagging")'
  {
    jq -r '"url = \(.url | @json)"' "$work/upload"
    jq -r "$filter | \"header = \\(\"\\(.key): \\(.value)\" | @json)\"" "$work/upload"
  } > "$work/put.conf"
  curl -s -o "$work/put.out" -w '%{http_code}' --max-time 60 -K "$work/put.conf" \
    -X PUT --data-binary "@$1" || true
  rm -f "$work/put.conf"
}

failures=0
check() {
  if [ "$2" = "$3" ]; then
    echo "ok   $1"
  else
    echo "FAIL $1: expected $3, got $2"
    failures=$((failures + 1))
  fi
}
tags() {
  aws s3api get-object-tagging --region "$region" --bucket "$bucket" --key "documents/$1" \
    --query 'TagSet[].[Key,Value]' --output text | tr '\t' '='
}
uuid() { node -p 'crypto.randomUUID()'; }

sign_in a a8000000-0000-4000-8000-00000000000a
sign_in c a8000000-0000-4000-8000-00000000000c

printf '%%PDF-1.4\n%% storage smoke %s\n%%%%EOF\n' "$(date -u +%FT%TZ)" > "$work/file.pdf"
size=$(wc -c < "$work/file.pdf" | tr -d ' ')
path="$COMPANY/company/$COMPANY/$(uuid).pdf"
request() {
  jq -nc --arg action "$1" --arg path "$2" --argjson size "$size" \
    '{action: $action, bucket: "documents", path: $path}
     + (if $action == "upload" then {contentType: "application/pdf", size: $size} else {} end)'
}

# A new signer version or a paused database can need a moment.
for attempt in $(seq 1 12); do
  status=$(sign c "$(request upload "$path")")
  case "$status" in 502 | 503 | 504 | 000) ;; *) break ;; esac
  echo "Waiting for the signer (attempt $attempt): $status $(head -c 200 "$work/answer")"
  sleep 10
done
check "an upload is signed" "$status" 200
if [ "$status" != "200" ]; then
  echo "::error::The storage signer did not sign an upload: $(head -c 200 "$work/answer")"
  exit 1
fi
cp "$work/answer" "$work/upload"

check "a PUT without the pending tag is refused" "$(put "$work/file.pdf" skip-tag)" 403
status=$(put "$work/file.pdf")
check "the PUT reaches S3" "$status" 200
[ "$status" = "200" ] || sed -n 's/.*<Code>\(.*\)<\/Code>.*/S3 error: \1/p' "$work/put.out"
check "a second PUT never overwrites" "$(put "$work/file.pdf")" 412
check "the upload is pending" "$(tags "$path")" "transport-upload=pending"
check "it cannot be read before confirm" "$(sign c "$(request download "$path")")" 404

check "confirm" "$(sign c "$(request confirm "$path")")" 200
check "confirm again is harmless" "$(sign c "$(request confirm "$path")")" 200
check "the pending tag is gone" "$(tags "$path")" ""

status=$(sign c "$(request download "$path")")
check "a read is signed" "$status" 200
if [ "$status" = "200" ]; then
  jq -r '"url = \(.signedUrl | @json)"' "$work/answer" > "$work/get.conf"
  check "the file downloads" \
    "$(curl -s -o "$work/back.pdf" -w '%{http_code}' --max-time 60 -K "$work/get.conf" || true)" 200
  rm -f "$work/get.conf"
  check "the bytes are the same" \
    "$(cmp -s "$work/file.pdf" "$work/back.pdf" && echo same || echo different)" same
fi

check "another user cannot read it" "$(sign a "$(request download "$path")")" 404
check "another user cannot upload to the company" \
  "$(sign a "$(request upload "$COMPANY/company/$COMPANY/$(uuid).pdf")")" 403

# Left unconfirmed on purpose: the lifecycle rule removes it.
orphan="$COMPANY/company/$COMPANY/$(uuid).pdf"
check "a second upload is signed" "$(sign c "$(request upload "$orphan")")" 200
cp "$work/answer" "$work/upload"
check "the unconfirmed PUT reaches S3" "$(put "$work/file.pdf")" 200
check "the unconfirmed file stays pending" "$(tags "$orphan")" "transport-upload=pending"
check "the lifecycle rule of unconfirmed uploads is on" \
  "$(aws s3api get-bucket-lifecycle-configuration --region "$region" --bucket "$bucket" \
    --query "Rules[?ID=='unconfirmed-uploads'].Status | [0]" --output text)" Enabled

if [ "$failures" -gt 0 ]; then
  echo "::error::$failures storage smoke check(s) failed."
  exit 1
fi
{
  echo "### Files in S3 (staging)"
  echo "Sign, PUT, confirm, read, refusals and cleanup of unconfirmed uploads passed."
} >> "${GITHUB_STEP_SUMMARY:-/dev/null}"
echo "Storage smoke test passed."
