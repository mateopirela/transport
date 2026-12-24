-- Granular permissions for Logistics employees.
--
-- Assumptions about the existing schema (documented because this migration
-- only adds to it and never rewrites tables owned by other blocks):
--   * public.profiles(id uuid, role) holds the platform role. The relevant
--     values are 'logistics_owner' (JP), 'logistics_employee' and 'admin'.
--   * Existing Logistics tables are hardened with RESTRICTIVE policies, which
--     are AND-ed with the existing permissive ones. They only restrict
--     Logistics employees; owner, admin, clients and carriers are unaffected.
--   * Tables that do not exist yet are skipped, so the migration is safe to
--     apply in any order.
--
-- The permission catalog mirrors packages/shared/src/logistics-permissions.ts.

-- ---------------------------------------------------------------------------
-- Catalog
-- ---------------------------------------------------------------------------

create or replace function public.logistics_permission_keys()
returns text[]
language sql
immutable
set search_path = public
as $$
  select array[
    'finance_view',
    'finance_register',
    'finance_export',
    'directory',
    'verification',
    'loads',
    'trips',
    'team',
    'settings'
  ]::text[];
$$;

-- ---------------------------------------------------------------------------
-- Role helper
-- ---------------------------------------------------------------------------

create or replace function public.logistics_caller_role()
returns text
language sql
stable
security definer
set search_path = public
as $$
  select p.role::text
  from public.profiles p
  where p.id = auth.uid();
$$;

-- ---------------------------------------------------------------------------
-- Table
-- ---------------------------------------------------------------------------

create table if not exists public.logistics_employee_permissions (
  employee_id uuid not null references auth.users (id) on delete cascade,
  permission_key text not null,
  granted_by uuid references auth.users (id) on delete set null,
  granted_at timestamptz not null default now(),
  primary key (employee_id, permission_key),
  constraint logistics_employee_permissions_key_valid
    check (permission_key = any (public.logistics_permission_keys()))
);

create index if not exists logistics_employee_permissions_key_idx
  on public.logistics_employee_permissions (permission_key);

alter table public.logistics_employee_permissions enable row level security;

-- Writes only through set_employee_permissions (security definer).
revoke all on public.logistics_employee_permissions from anon, authenticated;
grant select on public.logistics_employee_permissions to authenticated;

drop policy if exists logistics_employee_permissions_select
  on public.logistics_employee_permissions;
create policy logistics_employee_permissions_select
  on public.logistics_employee_permissions
  for select
  to authenticated
  using (
    employee_id = auth.uid()
    or public.logistics_caller_role() in ('logistics_owner', 'admin')
  );

-- Audit trail for permission changes.
create table if not exists public.logistics_employee_permission_audit (
  id bigint generated always as identity primary key,
  employee_id uuid not null,
  changed_by uuid not null,
  permissions_before text[] not null default '{}',
  permissions_after text[] not null default '{}',
  created_at timestamptz not null default now()
);

alter table public.logistics_employee_permission_audit enable row level security;

revoke all on public.logistics_employee_permission_audit from anon, authenticated;
grant select on public.logistics_employee_permission_audit to authenticated;

drop policy if exists logistics_employee_permission_audit_select
  on public.logistics_employee_permission_audit;
create policy logistics_employee_permission_audit_select
  on public.logistics_employee_permission_audit
  for select
  to authenticated
  using (public.logistics_caller_role() in ('logistics_owner', 'admin'));

-- ---------------------------------------------------------------------------
-- Permission check
-- ---------------------------------------------------------------------------

create or replace function public.has_logistics_permission(p_key text)
returns boolean
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_role text;
begin
  if v_uid is null or p_key is null then
    return false;
  end if;

  if not (p_key = any (public.logistics_permission_keys())) then
    return false;
  end if;

  select p.role::text into v_role from public.profiles p where p.id = v_uid;

  -- The Logistics owner (JP) always satisfies every permission.
  if v_role = 'logistics_owner' then
    return true;
  end if;

  if v_role <> 'logistics_employee' then
    return false;
  end if;

  return exists (
    select 1
    from public.logistics_employee_permissions lep
    where lep.employee_id = v_uid
      and lep.permission_key = p_key
  );
end;
$$;

-- Raises 42501 when the caller lacks the permission. Intended to be called at
-- the top of Logistics RPCs (security definer functions bypass RLS).
create or replace function public.assert_logistics_permission(p_key text)
returns void
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if not public.has_logistics_permission(p_key) then
    raise exception 'logistics permission required: %', p_key
      using errcode = '42501';
  end if;
end;
$$;

revoke all on function public.logistics_caller_role() from public;
revoke all on function public.has_logistics_permission(text) from public;
revoke all on function public.assert_logistics_permission(text) from public;
grant execute on function public.logistics_permission_keys() to authenticated;
grant execute on function public.logistics_caller_role() to authenticated;
grant execute on function public.has_logistics_permission(text) to authenticated;
grant execute on function public.assert_logistics_permission(text) to authenticated;

-- ---------------------------------------------------------------------------
-- RPC: set_employee_permissions
-- ---------------------------------------------------------------------------

create or replace function public.set_employee_permissions(
  p_employee_id uuid,
  p_permissions text[]
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_caller uuid := auth.uid();
  v_target_role text;
  v_new text[];
  v_old text[];
  v_unknown text[];
begin
  if v_caller is null then
    raise exception 'authentication required' using errcode = '42501';
  end if;

  -- Only the Logistics owner can grant permissions; nobody can self-grant.
  if public.logistics_caller_role() is distinct from 'logistics_owner' then
    raise exception 'only the logistics owner can set permissions'
      using errcode = '42501';
  end if;

  if p_employee_id is null or p_employee_id = v_caller then
    raise exception 'invalid employee' using errcode = '42501';
  end if;

  select p.role::text into v_target_role
  from public.profiles p
  where p.id = p_employee_id;

  if v_target_role is distinct from 'logistics_employee' then
    raise exception 'target is not a logistics employee' using errcode = '22023';
  end if;

  select coalesce(array_agg(distinct k order by k), '{}')
    into v_new
  from unnest(coalesce(p_permissions, '{}'::text[])) as k;

  select array_agg(k) into v_unknown
  from unnest(v_new) as k
  where not (k = any (public.logistics_permission_keys()));

  if v_unknown is not null then
    raise exception 'unknown permission keys: %', array_to_string(v_unknown, ', ')
      using errcode = '22023';
  end if;

  -- Dependencies: registering or exporting finance requires viewing it.
  if ('finance_register' = any (v_new) or 'finance_export' = any (v_new))
     and not ('finance_view' = any (v_new)) then
    raise exception 'finance_view is required by finance_register and finance_export'
      using errcode = '22023';
  end if;

  select coalesce(array_agg(lep.permission_key order by lep.permission_key), '{}')
    into v_old
  from public.logistics_employee_permissions lep
  where lep.employee_id = p_employee_id;

  delete from public.logistics_employee_permissions lep
  where lep.employee_id = p_employee_id
    and not (lep.permission_key = any (v_new));

  insert into public.logistics_employee_permissions (employee_id, permission_key, granted_by)
  select p_employee_id, k, v_caller
  from unnest(v_new) as k
  on conflict (employee_id, permission_key) do nothing;

  insert into public.logistics_employee_permission_audit
    (employee_id, changed_by, permissions_before, permissions_after)
  values (p_employee_id, v_caller, v_old, v_new);
end;
$$;

revoke all on function public.set_employee_permissions(uuid, text[]) from public;
grant execute on function public.set_employee_permissions(uuid, text[]) to authenticated;

-- ---------------------------------------------------------------------------
-- Backfill: keep existing employees working (everything except team/settings).
-- ---------------------------------------------------------------------------

insert into public.logistics_employee_permissions (employee_id, permission_key)
select p.id, k
from public.profiles p
cross join unnest(array[
  'finance_view',
  'finance_register',
  'finance_export',
  'directory',
  'verification',
  'loads',
  'trips'
]::text[]) as k
where p.role::text = 'logistics_employee'
on conflict (employee_id, permission_key) do nothing;

-- ---------------------------------------------------------------------------
-- Harden existing RLS: restrictive gates for Logistics employees only.
--   read key  -> SELECT
--   write key -> INSERT / UPDATE / DELETE
-- ---------------------------------------------------------------------------

do $$
declare
  r record;
  v_cmd text;
  v_key text;
  v_policy text;
  v_expr text;
begin
  for r in
    select * from (values
      ('finance_budgets',             'finance_view', 'finance_register'),
      ('logistics_payments',          'finance_view', 'finance_register'),
      ('logistics_payment_movements', 'finance_view', 'finance_register'),
      ('logistics_margins',           'finance_view', 'finance_register'),
      ('logistics_directory',         'directory',    'directory'),
      ('logistics_directory_entries', 'directory',    'directory'),
      ('carrier_verifications',       'verification', 'verification'),
      ('loads',                       'loads',        'loads'),
      ('trips',                       'trips',        'trips')
    ) as t (tbl, read_key, write_key)
  loop
    if to_regclass(format('public.%I', r.tbl)) is null then
      raise notice 'skipping permission gate on missing table %', r.tbl;
      continue;
    end if;

    execute format('alter table public.%I enable row level security', r.tbl);

    foreach v_cmd in array array['select', 'insert', 'update', 'delete'] loop
      v_key := case when v_cmd = 'select' then r.read_key else r.write_key end;
      v_policy := format('logistics_perm_gate_%s', v_cmd);
      v_expr := format(
        'public.logistics_caller_role() is distinct from ''logistics_employee'' or public.has_logistics_permission(%L)',
        v_key
      );

      execute format('drop policy if exists %I on public.%I', v_policy, r.tbl);

      if v_cmd = 'insert' then
        execute format(
          'create policy %I on public.%I as restrictive for insert to authenticated with check (%s)',
          v_policy, r.tbl, v_expr
        );
      elsif v_cmd = 'update' then
        execute format(
          'create policy %I on public.%I as restrictive for update to authenticated using (%s) with check (%s)',
          v_policy, r.tbl, v_expr, v_expr
        );
      else
        execute format(
          'create policy %I on public.%I as restrictive for %s to authenticated using (%s)',
          v_policy, r.tbl, v_cmd, v_expr
        );
      end if;
    end loop;
  end loop;
end;
$$;