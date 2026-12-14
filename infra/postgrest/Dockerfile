# PostgREST on ECS Fargate (AWS8): the official image, unchanged, plus the
# certificate authorities of Amazon RDS so libpq verifies the Aurora server
# it connects to (PGSSLMODE=verify-full in infra/src/stacks/api-stack.ts).
# Built by `cdk deploy` with this folder as context.
#
# The official image is a single static binary on `scratch` (no shell), run
# as uid 1000, so the bundle is downloaded and made readable in a build stage.
# Both images are pinned by digest (linux/amd64, the platform of the task).
FROM public.ecr.aws/docker/library/postgres:17-alpine@sha256:69bacad2d537e24ac7f3e54cf875c3f0c2e8a985a40db3f63d27ab777748cd67 AS certs
ADD https://truststore.pki.rds.amazonaws.com/global/global-bundle.pem /global-bundle.pem
RUN chmod 0644 /global-bundle.pem

# postgrest/postgrest:v16.8 (linux/amd64)
FROM docker.io/postgrest/postgrest:v16.8@sha256:5098cf05ce4a0fbbccff855f8d3c05238187db1698267e5d8af0281e24533337
COPY --from=certs /global-bundle.pem /etc/ssl/rds/global-bundle.pem
USER 1000
EXPOSE 3000 3001
CMD ["/bin/postgrest"]
