-- Compatibility layer (AWS5, docs/plan-aws.md §3.1): roles.
--
-- The migrations grant to the roles that Supabase creates in every project.
-- Here they are created with the same attributes, so the grants, policies and
-- pgTAP suites mean the same thing on plain PostgreSQL and on Aurora:
--
--   anon, authenticated   API roles of PostgREST (no login; statement timeouts
--                         as on Supabase).
--   service_role          server-side role (Edge Functions today, Lambda in
--                         AWS9). Bypasses RLS, as on Supabase.
--   authenticator         the login PostgREST uses (AWS8) and switches from to
--                         the three roles above. Created WITHOUT login here:
--                         AWS8 gives it a password from Secrets Manager.
--   supabase_auth_admin   the role Supabase Auth runs its hooks with
--                         (20261112200000_auth_hardening). No login: nothing
--                         connects as it on AWS; it only keeps the grants.
--
-- Idempotent: every statement can run again on an existing database.

do $$
declare
  v_role text;
begin
  foreach v_role in array array['anon', 'authenticated', 'service_role', 'authenticator', 'supabase_auth_admin'] loop
    if not exists (select 1 from pg_roles where rolname = v_role) then
      execute format('create role %I nologin noinherit', v_role);
    end if;
  end loop;
end;
$$;

-- The API roles inherit nothing and never log in on their own.
alter role anon nologin noinherit;
alter role authenticated nologin noinherit;
alter role service_role nologin noinherit;
alter role supabase_auth_admin nologin noinherit;
-- PostgREST connects as authenticator and runs `set role` to the role of the
-- token; noinherit keeps it without the privileges of those roles meanwhile.
alter role authenticator noinherit;

-- service_role bypasses RLS on Supabase. On Aurora only a role that has
-- BYPASSRLS can grant it (PostgreSQL 16+); if the master user cannot, the role
-- keeps RLS (more restrictive, never less) and the run says so. Still to
-- verify on the staging cluster (docs/plan-aws.md §3.1).
do $$
begin
  alter role service_role bypassrls;
exception
  when insufficient_privilege then
    raise warning 'service_role could not get BYPASSRLS (%): it keeps RLS on this server', sqlerrm;
end;
$$;

-- Same timeouts as the API roles on Supabase.
alter role anon set statement_timeout = '3s';
alter role authenticated set statement_timeout = '8s';
alter role authenticator set statement_timeout = '8s';
alter role authenticator set lock_timeout = '8s';

-- authenticator may become any API role (PostgREST's `set role`), and the
-- user that runs the migrations owns the objects and grants to them.
grant anon, authenticated, service_role to authenticator;
do $$
begin
  execute format('grant anon, authenticated, service_role, supabase_auth_admin to %I', current_user);
exception
  when invalid_grant_operation then
    null; -- current_user is a superuser or already a member.
end;
$$;
