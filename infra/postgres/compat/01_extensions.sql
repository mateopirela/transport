-- Compatibility layer (AWS5): the `extensions` schema and the search path.
--
-- Supabase installs extensions in their own schema, `extensions`, and puts it
-- on the search path after `public`. The migrations create PostGIS and
-- pgcrypto there (`create extension ... with schema extensions`) and call
-- `extensions.st_*`, `extensions.gen_random_bytes` and friends; the pgTAP
-- suites install pgtap and dblink there too.

create schema if not exists extensions;
grant usage on schema extensions to anon, authenticated, service_role;

-- Same search path as the `postgres` role on Supabase, for every session of
-- this database (it applies to new sessions: this one sets it explicitly).
do $$
begin
  execute format('alter database %I set search_path = "$user", public, extensions', current_database());
end;
$$;
set search_path = "$user", public, extensions;

-- Supabase creates pgcrypto before any migration runs; the first migration
-- also creates it, so this only keeps the same starting point.
create extension if not exists pgcrypto with schema extensions;

-- AWS (Aurora/RDS): `aws_lambda` replaces pg_net (05_net.sql). It exists only
-- on Aurora and RDS, so plain PostgreSQL (CI) skips it.
do $$
begin
  if exists (select 1 from pg_available_extensions where name = 'aws_lambda') then
    create extension if not exists aws_lambda cascade;
  end if;
end;
$$;

-- public is usable by the API roles, as on Supabase (PostgreSQL 15+ only
-- gives it to PUBLIC); what they can do inside is decided by each migration.
grant usage on schema public to anon, authenticated, service_role, supabase_auth_admin;
