# The one-off task that applies the schema to Aurora (AWS5). Built by
# `cdk deploy` (infra/src/stacks/database-stack.ts) with the repository root as
# context, of which only infra/postgres and supabase/migrations are sent, and
# run by deploy-aws.yml as an ECS Fargate task inside the VPC after each
# deployment. It only holds the psql client, migrate.sh and the SQL files.
FROM public.ecr.aws/docker/library/postgres:17-alpine@sha256:69bacad2d537e24ac7f3e54cf875c3f0c2e8a985a40db3f63d27ab777748cd67

# Certificate authorities of Amazon RDS, so psql verifies the server it talks
# to (PGSSLMODE=verify-full in the task definition).
ADD https://truststore.pki.rds.amazonaws.com/global/global-bundle.pem /etc/ssl/rds/global-bundle.pem
RUN chmod 0644 /etc/ssl/rds/global-bundle.pem

COPY infra/postgres/migrate.sh infra/postgres/migrate-task.sh /app/infra/postgres/
COPY infra/postgres/compat/ /app/infra/postgres/compat/
COPY infra/postgres/rewrites/ /app/infra/postgres/rewrites/
COPY infra/postgres/smoke/ /app/infra/postgres/smoke/
COPY supabase/migrations/ /app/supabase/migrations/

# Never run as root; the image needs no write access outside /tmp.
USER postgres
ENTRYPOINT ["sh", "/app/infra/postgres/migrate-task.sh"]
