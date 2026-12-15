#!/usr/bin/env bash
# Access password of the staging web on Amplify (AWS16, docs/release.md §7.5).
# deploy-aws.yml and aws-rehearsal.yml run it around their web deployment:
#
#   amplify-web-access.sh set <app> <env> <file>   before the deployment: a new
#     random password in <file> (only this user can read it) and in the secret
#     variable WEB_ACCESS_PASSWORD of the Amplify environment. It reaches the
#     web with the next deployment.
#   amplify-web-access.sh publish <file>           after the deployment passed
#     its smoke test: the same password in Secrets Manager, where Mateo reads it.
#
# The password is masked in the log and never an argument of a command. This
# script only writes the secret; nothing here reads it back.
set -euo pipefail

umask 077
case "${1:-}" in
  set)
    app=${2:?app} env=${3:?env} file=${4:?file}
    password=$(openssl rand -hex 16)
    echo "::add-mask::$password"
    printf '%s' "$password" > "$file"
    printf '%s' "$password" |
      aws amplifygen3 var set WEB_ACCESS_PASSWORD --secret --app "$app" -e "$env"
    ;;
  publish)
    file=${2:?file}
    arn=$(aws ssm get-parameter --name /transport/web/access-secret-arn \
      --query Parameter.Value --output text)
    printf '{"username":"transport","password":"%s"}' "$(cat "$file")" > "$file.json"
    trap 'rm -f "$file.json"' EXIT
    aws secretsmanager put-secret-value --secret-id "$arn" \
      --secret-string "file://$file.json" --query VersionId --output text > /dev/null
    echo "Access password of the web stored in Secrets Manager (WebAccessSecret)."
    ;;
  *)
    echo "usage: $0 set <app> <env> <file> | publish <file>" >&2
    exit 2
    ;;
esac
