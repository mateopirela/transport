# Plain PostgreSQL 17 with the extensions the migrations use (AWS5): PostGIS,
# pg_cron and pgTAP (with pg_prove), and nothing from Supabase. CI (job
# `db-aws`) and `sh infra/postgres/test.sh` run the compatibility layer, the
# migrations and the pgTAP suite on it, the same way they run on Aurora.
#
# Same major version as Supabase (supabase/config.toml) and Aurora (infra/src/
# stacks/database-stack.ts). The base image is pinned by digest; the Debian
# packages come from the PGDG repository that the image already trusts.
FROM postgres:17-bookworm@sha256:1eff563f6c868b9b433566e9f3cf6e5c79fbd3b95bf70ec7277d376cdbfc50d7

RUN set -eux; \
  apt-get update; \
  apt-get install -y --no-install-recommends \
    "postgresql-${PG_MAJOR}-postgis-3" \
    "postgresql-${PG_MAJOR}-cron" \
    "postgresql-${PG_MAJOR}-pgtap" \
    libtap-parser-sourcehandler-pgtap-perl; \
  rm -rf /var/lib/apt/lists/*

# pg_cron runs its jobs in the `postgres` database, as on Supabase and on
# Aurora (cron.database_name defaults to postgres there too).
CMD ["postgres", "-c", "shared_preload_libraries=pg_cron", "-c", "cron.database_name=postgres"]
