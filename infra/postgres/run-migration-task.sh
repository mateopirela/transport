#!/usr/bin/env bash
# Applies the migrations to the Aurora database of the current AWS account
# (AWS5). deploy-aws.yml runs it after `cdk deploy`, with the OIDC role of the
# environment; nobody runs it with local credentials.
#
# The database is in isolated subnets, out of reach of the GitHub runner, so
# this starts the migration task of the TransportDatabase stack (ECS Fargate,
# infra/postgres/migrator.Dockerfile) inside the VPC, waits for it, prints its
# log and fails if the task failed. The log holds file names and PostgreSQL
# messages, never the password (it is injected from Secrets Manager).
#
# SMOKE_FIXTURES=1 (deploy-aws.yml, staging only) asks the task to add the two
# accounts of the PostgREST smoke test (smoke/fixtures.sql, AWS8); the task
# refuses it unless its own STAGE is staging.
set -euo pipefail

stack=${DATABASE_STACK:-TransportDatabase}
region=${AWS_REGION:?AWS_REGION is required}

output() {
  aws cloudformation describe-stacks --region "$region" --stack-name "$stack" \
    --query "Stacks[0].Outputs[?OutputKey=='$1'].OutputValue | [0]" --output text
}

cluster=$(output MigrationClusterName)
task_definition=$(output MigrationTaskDefinitionArn)
log_group=$(output MigrationLogGroupName)
subnets=$(output MigrationSubnetIds)
security_group=$(output MigrationSecurityGroupId)
for value in "$cluster" "$task_definition" "$log_group" "$subnets" "$security_group"; do
  if [ -z "$value" ] || [ "$value" = "None" ]; then
    echo "::error::Stack $stack has no migration outputs; was it deployed?"
    exit 1
  fi
done

overrides=()
if [ "${SMOKE_FIXTURES:-0}" = "1" ]; then
  overrides=(--overrides '{"containerOverrides":[{"name":"migrate","environment":[{"name":"SMOKE_FIXTURES","value":"1"}]}]}')
fi

echo "Starting the migration task in $cluster"
task_arn=$(aws ecs run-task --region "$region" \
  "${overrides[@]}" \
  --cluster "$cluster" \
  --task-definition "$task_definition" \
  --launch-type FARGATE \
  --count 1 \
  --started-by "deploy-aws-${GITHUB_RUN_ID:-manual}" \
  --network-configuration "awsvpcConfiguration={subnets=[$subnets],securityGroups=[$security_group],assignPublicIp=DISABLED}" \
  --query 'tasks[0].taskArn' --output text)
if [ -z "$task_arn" ] || [ "$task_arn" = "None" ]; then
  echo "::error::ECS did not start the migration task."
  exit 1
fi
task_id=${task_arn##*/}
echo "Task $task_id"

# `aws ecs wait tasks-stopped` gives up after 10 minutes; a first run (98
# migrations, a paused writer to wake up) fits, but allow 30.
deadline=$((SECONDS + 1800))
while :; do
  status=$(aws ecs describe-tasks --region "$region" --cluster "$cluster" --tasks "$task_arn" \
    --query 'tasks[0].lastStatus' --output text)
  [ "$status" = "STOPPED" ] && break
  if [ "$SECONDS" -ge "$deadline" ]; then
    echo "::error::The migration task did not finish in 30 minutes (status $status); stopping it."
    aws ecs stop-task --region "$region" --cluster "$cluster" --task "$task_arn" \
      --reason 'deploy-aws timeout' >/dev/null
    exit 1
  fi
  sleep 10
done

echo "----- migration log -----"
aws logs get-log-events --region "$region" --log-group-name "$log_group" \
  --log-stream-name "migrate/migrate/$task_id" --start-from-head \
  --query 'events[].message' --output text 2>/dev/null | tr '\t' '\n' || true
echo "-------------------------"

read -r exit_code stop_reason < <(aws ecs describe-tasks --region "$region" --cluster "$cluster" \
  --tasks "$task_arn" --query 'tasks[0].[containers[0].exitCode, stoppedReason]' --output text)
if [ "$exit_code" != "0" ]; then
  echo "::error::The migration task failed (exit code $exit_code): $stop_reason"
  exit 1
fi
echo "Migrations applied."
