-- Logistics owner (JP) administration.
--
-- Lets the Logistics owner run the platform admin RPCs (settings, incidents,
-- roads, audit, users, subscriptions) without widening access for other
-- profiles (employees, clients, carriers).
--
-- Assumptions:
--   * public.is_admin() is the guard used by the admin RPCs (public.admin_*).
--   * public.is_logistics_owner() (from the Logistics blocks) identifies the
--     Logistics owner. It is resolved at call time, never at creation time.
--
-- Every admin RPC executed by the owner (and not as admin) leaves a row in
-- public.logistics_owner_admin_log.

-- ---------------------------------------------------------------------------
-- Audit log of owner actions
-- ---------------------------------------------------------------------------

create table if not exists public.logistics_owner_admin_log (
  id bigint generated always as identity primary key,
  actor_id uuid not null,
  action text not null,
  created_at timestamptz not null default now()
);

alter table public.logistics_owner_admin_log enable row level security;

revoke all on public.logistics_owner_admin_log from anon, authenticated;
grant select on public.logistics_owner_admin_log to authenticated;

create index if not exists logistics_owner_admin_log_created_idx
  on public.logistics_owner_admin_log (created_at desc);

-- ---------------------------------------------------------------------------
-- Guards
-- ---------------------------------------------------------------------------

-- True only for the Logistics owner. Employees with granted permissions do
-- not qualify: administration is not a delegable permission.
create or replace function public.is_logistics_platform_owner()
returns boolean
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if auth.uid() is null then
    return false;
  end if;
  return coalesce(public.is_logistics_owner(), false);
end;
$$;

-- Guard used by the admin RPCs. Admins pass as before. The Logistics owner
-- passes too, and the action is audited with the name of the calling RPC.
create or replace function public.is_admin_or_logistics_owner(p_action text default null)
returns boolean
language plpgsql
volatile
security definer
set search_path = public
as $$
begin
  if auth.uid() is null then
    return false;
  end if;

  if public.is_admin() then
    return true;
  end if;

  if public.is_logistics_platform_owner() then
    insert into public.logistics_owner_admin_log (actor_id, action)
    values (auth.uid(), coalesce(p_action, 'unknown'));
    return true;
  end if;

  return false;
end;
$$;

revoke all on function public.is_logistics_platform_owner() from public, anon;
grant execute on function public.is_logistics_platform_owner() to authenticated;

revoke all on function public.is_admin_or_logistics_owner(text) from public, anon;
grant execute on function public.is_admin_or_logistics_owner(text) to authenticated;

-- Reading the log: admins and the owner only.
drop policy if exists logistics_owner_admin_log_select on public.logistics_owner_admin_log;
create policy logistics_owner_admin_log_select
  on public.logistics_owner_admin_log
  for select
  to authenticated
  using (public.is_admin() or public.is_logistics_platform_owner());

-- ---------------------------------------------------------------------------
-- Extend the admin RPCs
-- ---------------------------------------------------------------------------
-- Every public.admin_* function that checks public.is_admin() is recreated
-- with the guard public.is_admin_or_logistics_owner('<function name>').
-- Definitions (security definer, search_path, grants) are otherwise preserved.
-- The block is idempotent: already patched functions are skipped.

do $$
declare
  fn record;
  def text;
  patched text;
  patched_count integer := 0;
begin
  for fn in
    select p.oid, p.proname
    from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public'
      and p.prokind = 'f'
      and p.proname like 'admin\_%'
  loop
    def := pg_get_functiondef(fn.oid);

    if def !~ 'is_admin\(\)' then
      continue;
    end if;
    if def like '%is_admin_or_logistics_owner%' then
      continue;
    end if;

    patched := regexp_replace(
      def,
      '(public\.)?is_admin\(\)',
      'public.is_admin_or_logistics_owner(' || quote_literal(fn.proname) || ')',
      'g'
    );

    execute patched;
    patched_count := patched_count + 1;
  end loop;

  raise notice 'logistics_owner_admin: % admin RPC(s) now accept the Logistics owner', patched_count;
end;
$$;