-- Compatibility layer (AWS5): the starting privileges of a Supabase project.
--
-- On a new Supabase project, what the role `postgres` creates in `public` is
-- granted to the API roles by default. The migrations count on that starting
-- point: 20261019000000_security_hardening revokes the tables and sequences
-- from anon and authenticated (`alter default privileges for role postgres`),
-- and every block grants explicitly what its clients need. So the migrations
-- must run as a role named `postgres` (Aurora's master user is created with
-- that name, infra/src/stacks/database-stack.ts), and the same defaults are
-- set here before them.

do $$
begin
  if current_user <> 'postgres' then
    raise exception 'The migrations must run as the role postgres, not %', current_user;
  end if;
end;
$$;

alter default privileges for role postgres in schema public
  grant all on tables to anon, authenticated, service_role;
alter default privileges for role postgres in schema public
  grant all on sequences to anon, authenticated, service_role;
alter default privileges for role postgres in schema public
  grant all on functions to anon, authenticated, service_role;
