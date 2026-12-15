#!/usr/bin/env bash
# Cognito users for the demo accounts of the rehearsal (AWS11), STAGING only.
# The demo seed's accounts are in the staging database after the copy, but
# not in Cognito: their passwords live in Supabase Auth, and the Migrate user
# trigger of TransportAuth never talks to the rehearsal's local stack. So
# each one gets (or keeps) a Cognito user with its uuid in custom:app_user_id
# (the same thing smoke.sh does for its two accounts) and a NEW random
# password on every run.
#
#   STAGE=staging bash infra/datacopy/rehearsal-accounts.sh <accounts.json> < pairs
#
# stdin: one "<email> <uuid>" per line. Writes <accounts.json> (0600) with
# {"<email>": "<password>"} for the Playwright specs of e2e/aws and masks
# every password in the log. Nothing is kept after the job.
set -euo pipefail

out=${1:?the output file is required}
region=${AWS_REGION:?AWS_REGION is required}
if [ "${STAGE:-}" != "staging" ]; then
  echo "::error::The rehearsal accounts are for staging only (STAGE=${STAGE:-unset})."
  exit 1
fi

pool=$(aws ssm get-parameter --region "$region" --name /transport/auth/user-pool-id \
  --query Parameter.Value --output text)
if [ -z "$pool" ] || [ "$pool" = "None" ]; then
  echo "::error::No user pool (/transport/auth/user-pool-id): is TransportAuth deployed?"
  exit 1
fi

work=$(mktemp -d "${RUNNER_TEMP:-/tmp}/rehearsal-accounts.XXXXXX")
chmod 700 "$work"
trap 'rm -rf "$work"' EXIT
umask 077
echo '{}' > "$out"

count=0
while read -r email uuid; do
  [ -n "$email" ] || continue
  case "$email" in *@demo.test) ;; *)
    echo "::error::Only demo accounts (@demo.test) get a rehearsal user, not $email."
    exit 1
    ;;
  esac
  if ! printf '%s' "$uuid" | grep -Eq '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'; then
    echo "::error::$email has no valid uuid."
    exit 1
  fi
  password="Re$(openssl rand -hex 20)1"
  echo "::add-mask::$password"

  if ! aws cognito-idp admin-get-user --region "$region" --user-pool-id "$pool" \
    --username "$email" >/dev/null 2>&1; then
    aws cognito-idp admin-create-user --region "$region" --user-pool-id "$pool" \
      --username "$email" --message-action SUPPRESS \
      --user-attributes Name=email,Value="$email" Name=email_verified,Value=true \
      Name=custom:app_user_id,Value="$uuid" >/dev/null
  fi
  attribute=$(aws cognito-idp admin-get-user --region "$region" --user-pool-id "$pool" \
    --username "$email" --query "UserAttributes[?Name=='custom:app_user_id'].Value | [0]" --output text)
  if [ "$attribute" != "$uuid" ]; then
    echo "::error::The Cognito user $email does not carry app_user_id $uuid."
    exit 1
  fi

  # The password goes through a file, never the command line.
  jq -n --arg pool "$pool" --arg user "$email" --arg password "$password" \
    '{UserPoolId: $pool, Username: $user, Password: $password, Permanent: true}' \
    > "$work/set-password.json"
  aws cognito-idp admin-set-user-password --region "$region" \
    --cli-input-json "file://$work/set-password.json"
  rm -f "$work/set-password.json"

  # AWS18: every rehearsal enrolls the admins' authenticator apps again, so
  # those of the last run (their keys are gone with that run) are turned off.
  if [ "$email" = "admin@demo.test" ] || [ "$email" = "admin.nuevo@demo.test" ]; then
    aws cognito-idp admin-set-user-mfa-preference --region "$region" --user-pool-id "$pool" \
      --username "$email" --software-token-mfa-settings Enabled=false,PreferredMfa=false
  fi

  jq --arg email "$email" --arg password "$password" '. + {($email): $password}' "$out" > "$work/next.json"
  mv "$work/next.json" "$out"
  count=$((count + 1))
done
chmod 600 "$out"
echo "Rehearsal accounts ready: $count"
