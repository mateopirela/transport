#!/usr/bin/env bash
# Uploads a dump of dump-source.sh to the bucket of TransportDataCopy and runs
# the restore task inside the VPC (AWS11), like run-migration-task.sh does for
# the migrations. aws-rehearsal.yml runs it with the OIDC role of the
# environment; nobody runs it with local credentials.
#
#   STAGE=staging COPY_ID=<run id> bash infra/datacopy/run-restore-task.sh <dump dir>
#
# ALLOW_PRODUCTION=1 is passed to the task only when STAGE is production (the
# workflow sets it after the typed confirmation of the run, runbook §4). The
# task itself refuses a dump made for another stage. The log has table names
# and counts, never rows.
set -euo pipefail

dump=${1:?the dump folder is required}
region=${AWS_REGION:?AWS_REGION is required}
stage=${STAGE:?STAGE is required}
copy_id=${COPY_ID:?COPY_ID is required}
case "$copy_id" in *[!A-Za-z0-9-]* | '') echo "::error::COPY_ID may only hold letters, digits and '-'."; exit 1 ;; esac
stack=${DATA_COPY_STACK:-TransportDataCopy}

output() {
  aws cloudformation describe-stacks --region "$region" --stack-name "$stack" \
    --query "Stacks[0].Outputs[?OutputKey=='$1'].OutputValue | [0]" --output text
}

bucket=$(output DumpBucketName)
cluster=$(output RestoreClusterName)
task_definition=$(output RestoreTaskDefinitionArn)
log_group=$(output RestoreLogGroupName)
subnets=$(output RestoreSubnetIds)
security_group=$(output RestoreSecurityGroupId)
for value in "$bucket" "$cluster" "$task_definition" "$log_group" "$subnets" "$security_group"; do
  if [ -z "$value" ] || [ "$value" = "None" ]; then
    echo "::error::Stack $stack has no restore outputs; was it deployed (Deploy AWS)?"
    exit 1
  fi
done

prefix="runs/$copy_id"
echo "Uploading the dump to s3://$bucket/$prefix/"
for file in data.sql auth_users.tsv storage_objects.tsv counts.tsv manifest.json SHA256SUMS; do
  aws s3 cp --region "$region" --only-show-errors "$dump/$file" "s3://$bucket/$prefix/$file"
done

environment=$(jq -cn --arg prefix "$prefix" --arg production "$([ "$stage" = production ] && echo "${ALLOW_PRODUCTION:-0}" || echo 0)" \
  '[{name: "COPY_PREFIX", value: $prefix}, {name: "ALLOW_PRODUCTION", value: $production}]')
overrides=$(jq -cn --argjson env "$environment" '{containerOverrides: [{name: "restore", environment: $env}]}')

echo "Starting the restore task in $cluster"
task_arn=$(aws ecs run-task --region "$region" \
  --overrides "$overrides" \
  --cluster "$cluster" \
  --task-definition "$task_definition" \
  --launch-type FARGATE \
  --count 1 \
  --started-by "aws-rehearsal-${GITHUB_RUN_ID:-manual}" \
  --network-configuration "awsvpcConfiguration={subnets=[$subnets],securityGroups=[$security_group],assignPublicIp=DISABLED}" \
  --query 'tasks[0].taskArn' --output text)
if [ -z "$task_arn" ] || [ "$task_arn" = "None" ]; then
  echo "::error::ECS did not start the restore task."
  exit 1
fi
task_id=${task_arn##*/}
echo "Task $task_id"

deadline=$((SECONDS + 3600))
while :; do
  status=$(aws ecs describe-tasks --region "$region" --cluster "$cluster" --tasks "$task_arn" \
    --query 'tasks[0].lastStatus' --output text)
  [ "$status" = "STOPPED" ] && break
  if [ "$SECONDS" -ge "$deadline" ]; then
    echo "::error::The restore task did not finish in 60 minutes (status $status); stopping it."
    aws ecs stop-task --region "$region" --cluster "$cluster" --task "$task_arn" \
      --reason 'aws-rehearsal timeout' >/dev/null
    exit 1
  fi
  sleep 10
done

echo "----- restore log -----"
aws logs get-log-events --region "$region" --log-group-name "$log_group" \
  --log-stream-name "restore/restore/$task_id" --start-from-head \
  --query 'events[].message' --output text 2>/dev/null | tr '\t' '\n' || true
echo "-----------------------"

read -r exit_code stop_reason < <(aws ecs describe-tasks --region "$region" --cluster "$cluster" \
  --tasks "$task_arn" --query 'tasks[0].[containers[0].exitCode, stoppedReason]' --output text)
if [ "$exit_code" != "0" ]; then
  echo "::error::The restore task failed (exit code $exit_code): $stop_reason. The database is as it was."
  exit 1
fi
echo "Data restored into $stage."
