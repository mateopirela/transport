#!/usr/bin/env bash
# Checks that no address of an Amplify app opens without its password (AWS23,
# docs/runbook-corte-aws.md §3.2): the address of each environment and the one
# of every deployment, which keeps answering after a newer one replaces it.
# aws-rehearsal.yml runs it before it copies real data to staging.
#
#   amplify-web-closed.sh <app>
#
# Only reads: lists the app's environments and deployments and asks each
# address for /login with no credentials. Closed is 401, 403, 404 or 410
# (password, deleted) or a 302 to the sign-in of IAM Identity Center, which is
# how Amplify's access control answers. Anything else, any other redirect too,
# counts as open, also an address that does not answer: the real data waits
# until a person looks.
set -euo pipefail

app=${1:?usage: amplify-web-closed.sh <app>}

environments=$(aws amplifygen3 env list --app "$app" --output json)
deployments=$(aws amplifygen3 deployment list --app "$app" --output json)
# A page that is not the last one would leave addresses out of the check.
if jq -es 'any(.[]; .nextToken // .NextToken)' <<< "$environments $deployments" > /dev/null; then
  echo "::error::The list of deployments of $app is not complete."
  exit 1
fi
urls=$(jq -rs '[(.[0].environments[].Url), (.[1].deployments[].DomainName)]
  | map(select(. != null and . != "")) | unique[]' <<< "$environments $deployments")
if [ -z "$urls" ]; then
  echo "::error::Amplify lists no address for $app: nothing could be checked."
  exit 1
fi

total=0
open=()
while read -r url; do
  total=$((total + 1))
  case "$url" in
    https://*.amplify.app) ;;
    *) open+=("$url (unexpected address)"); continue ;;
  esac
  answer=$(curl -s -o /dev/null -w '%{http_code} %{redirect_url}' --retry 2 --max-time 30 "$url/login" < /dev/null || true)
  case "$answer" in
    '401 '* | '403 '* | '404 '* | '410 '*) ;;
    '302 https://us-east-1.signin.aws/platform/authorize?'*) ;;
    # Only the status: the rest of a redirect may carry a request token.
    *) open+=("$url (${answer%% *})") ;;
  esac
done <<< "$urls"

if [ "${#open[@]}" -gt 0 ]; then
  # The addresses stay out of the workflow's log, which anybody can read.
  if [ "${GITHUB_ACTIONS:-}" != true ]; then printf '%s\n' "${open[@]}"; fi
  echo "::error::${#open[@]} of $total addresses of $app do not ask for a password (docs/runbook-corte-aws.md §9, De AWS16)."
  exit 1
fi
echo "The $total addresses of $app are closed."
