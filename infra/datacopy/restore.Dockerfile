# The one-off task that loads a copy of the data into Aurora (AWS11). Built by
# `cdk deploy` (infra/src/stacks/data-copy-stack.ts) with the repository root
# as context, of which only infra/datacopy is sent, and run by
# .github/workflows/aws-rehearsal.yml as an ECS Fargate task inside the VPC.
# It holds psql (same image as the migration task), the AWS CLI to read the
# dump from S3 through the gateway endpoint, and the scripts.
FROM public.ecr.aws/docker/library/postgres:17-alpine@sha256:69bacad2d537e24ac7f3e54cf875c3f0c2e8a985a40db3f63d27ab777748cd67

# Certificate authorities of Amazon RDS, so psql verifies the server it talks
# to (PGSSLMODE=verify-full in the task definition).
ADD https://truststore.pki.rds.amazonaws.com/global/global-bundle.pem /etc/ssl/rds/global-bundle.pem
RUN chmod 0644 /etc/ssl/rds/global-bundle.pem && apk add --no-cache aws-cli

COPY infra/datacopy/restore-task.sh infra/datacopy/restore.sql \
  infra/datacopy/auth-users.columns infra/datacopy/storage-objects.columns /app/
# The PostgREST smoke test accounts (AWS8), put back after a staging copy.
COPY infra/postgres/smoke/fixtures.sql /app/smoke-fixtures.sql

# Never run as root; the task writes only to /tmp.
USER postgres
ENTRYPOINT ["sh", "/app/restore-task.sh"]
