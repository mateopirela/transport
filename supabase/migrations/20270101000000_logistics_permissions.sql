-- Logistics team permissions.
--
-- The owner (main JP profile) always has every permission; it is derived and never stored.
-- Employees get explicit per-tab and per-function grants stored in
-- logistics_member_permissions. Finanzas and Equipo are owner-only and cannot be granted.
--
-- Assumptions about existing schema (adjust names if they differ):
--   * public.profiles(id uuid, role) where role::text is 'logistics_owner' or 'logistics_employee'
--   * public.audit_log(actor_id, action, entity_type, entity_id, metadata jsonb)
--   * logistics tables public.logistics_loads, public.logistics_trips, public.logistics_notifications
--     (tightened only when they exist)

-- ---------------------------------------------------------------------------
-- Permission keys
-- ---------------------------------------------------------------------------

create or replace function public.logistics_grantable_permission_keys()
returns text[]
language sql
immutable
set search_path = ''
as $$
  select array[
    'tab:cargas',
    'tab:viajes',
    'tab:notificaciones',
    'cargas:create',
    'cargas:edit',
    'cargas:assign',
    'viajes:create',
    'viajes:edit',
    'viajes:close',
    'notificaciones:manage'
  ]::text[];
$$;

create or replace function public.logistics_owner_only_permission_keys()
returns text[]
language sql
immutable
set search_path = ''
as $$
  select array['tab:finanzas', 'tab:equipo']::text[];
$$;

-- ---------------------------------------------------------------------------
-- Table
-- ---------------------------------------------------------------------------

create table if not exists public.logistics_member_permissions (
  user_id uuid not null references auth.users (id) on delete cascade,
  permission text not null,
  granted_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (user_id, permission),
  constraint logistics_member_permissions_key_check check (
    permission = any (
      array[
        'tab:cargas',
        'tab:viajes',
        'tab:notificaciones',
        'cargas:create',
        'cargas:edit',
        'cargas:assign',
        'viajes:create',
        'viajes:edit',
        'viajes:close',
        'notificaciones:manage'
      ]::text[]
    )
  )
);

create index if not exists logistics_member_permissions_user_idx
  on public.logistics_member_permissions (user_id);

alter table public.logistics_member_permissions enable row level security;

-- ---------------------------------------------------------------------------
-- Helpers (SECURITY DEFINER, fixed search_path)
-- ---------------------------------------------------------------------------

create or replace function public.is_logistics_owner()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.profiles p
    where p.id = (select auth.uid())
      and p.role::text = 'logistics_owner'
  );
$$;

create or replace function public.is_logistics_staff()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.profiles p
    where p.id = (select auth.uid())
      and p.role::text in ('logistics_owner', 'logistics_employee')
  );
$$;

create or replace function public.has_logistics_permission(p_key text)
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if (select auth.uid()) is null or p_key is null then
    return false;
  end if;

  if public.is_logistics_owner() then
    return p_key = any (
      public.logistics_grantable_permission_keys() || public.logistics_owner_only_permission_keys()
    );
  end if;

  -- Owner-only keys can never be held by an employee.
  if not (p_key = any (public.logistics_grantable_permission_keys())) then
    return false;
  end if;

  return exists (
    select 1
    from public.logistics_member_permissions m
    where m.user_id = (select auth.uid())
      and m.permission = p_key
  );
end;
$$;

revoke all on function public.is_logistics_owner() from public, anon;
revoke all on function public.is_logistics_staff() from public, anon;
revoke all on function public.has_logistics_permission(text) from public, anon;
grant execute on function public.is_logistics_owner() to authenticated;
grant execute on function public.is_logistics_staff() to authenticated;
grant execute on function public.has_logistics_permission(text) to authenticated;

-- ---------------------------------------------------------------------------
-- RLS on logistics_member_permissions
-- ---------------------------------------------------------------------------

drop policy if exists logistics_member_permissions_select on public.logistics_member_permissions;
create policy logistics_member_permissions_select
  on public.logistics_member_permissions
  for select
  to authenticated
  using (user_id = (select auth.uid()) or public.is_logistics_owner());

drop policy if exists logistics_member_permissions_insert on public.logistics_member_permissions;
create policy logistics_member_permissions_insert
  on public.logistics_member_permissions
  for insert
  to authenticated
  with check (public.is_logistics_owner());

drop policy if exists logistics_member_permissions_update on public.logistics_member_permissions;
create policy logistics_member_permissions_update
  on public.logistics_member_permissions
  for update
  to authenticated
  using (public.is_logistics_owner())
  with check (public.is_logistics_owner());

drop policy if exists logistics_member_permissions_delete on public.logistics_member_permissions;
create policy logistics_member_permissions_delete
  on public.logistics_member_permissions
  for delete
  to authenticated
  using (public.is_logistics_owner());

-- Direct writes are revoked: all changes go through set_logistics_permissions().
revoke all on public.logistics_member_permissions from public, anon, authenticated;
grant select on public.logistics_member_permissions to authenticated;

-- ---------------------------------------------------------------------------
-- RPCs
-- ---------------------------------------------------------------------------

create or replace function public.set_logistics_permissions(p_user_id uuid, p_keys text[])
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := (select auth.uid());
  v_keys text[];
  v_bad text[];
begin
  if v_actor is null or not public.is_logistics_owner() then
    raise exception 'only the logistics owner can manage permissions'
      using errcode = '42501';
  end if;

  if p_user_id is null then
    raise exception 'user id is required' using errcode = '22023';
  end if;

  if p_user_id = v_actor then
    raise exception 'the owner permissions cannot be changed' using errcode = '42501';
  end if;

  if not exists (
    select 1
    from public.profiles p
    where p.id = p_user_id
      and p.role::text = 'logistics_employee'
  ) then
    raise exception 'target user is not a logistics employee' using errcode = '22023';
  end if;

  select coalesce(array_agg(distinct k), '{}'::text[])
    into v_keys
  from unnest(coalesce(p_keys, '{}'::text[])) as k;

  select coalesce(array_agg(k), '{}'::text[])
    into v_bad
  from unnest(v_keys) as k
  where not (k = any (public.logistics_grantable_permission_keys()));

  if cardinality(v_bad) > 0 then
    raise exception 'invalid or non-grantable permission keys: %', array_to_string(v_bad, ', ')
      using errcode = '22023';
  end if;

  delete from public.logistics_member_permissions m
  where m.user_id = p_user_id
    and not (m.permission = any (v_keys));

  insert into public.logistics_member_permissions (user_id, permission, granted_by)
  select p_user_id, k, v_actor
  from unnest(v_keys) as k
  on conflict (user_id, permission) do nothing;

  insert into public.audit_log (actor_id, action, entity_type, entity_id, metadata)
  values (
    v_actor,
    'logistics.permissions.set',
    'logistics_member_permissions',
    p_user_id,
    jsonb_build_object('target_user_id', p_user_id, 'permissions', to_jsonb(v_keys))
  );
end;
$$;

create or replace function public.list_logistics_team()
returns table (
  user_id uuid,
  email text,
  full_name text,
  permissions text[]
)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if (select auth.uid()) is null or not public.is_logistics_owner() then
    raise exception 'only the logistics owner can list the team'
      using errcode = '42501';
  end if;

  return query
  select
    p.id,
    u.email::text,
    (to_jsonb(p) ->> 'full_name')::text,
    coalesce(
      (
        select array_agg(m.permission order by m.permission)
        from public.logistics_member_permissions m
        where m.user_id = p.id
      ),
      '{}'::text[]
    )
  from public.profiles p
  join auth.users u on u.id = p.id
  where p.role::text = 'logistics_employee'
  order by u.email;
end;
$$;

revoke all on function public.set_logistics_permissions(uuid, text[]) from public, anon;
revoke all on function public.list_logistics_team() from public, anon;
grant execute on function public.set_logistics_permissions(uuid, text[]) to authenticated;
grant execute on function public.list_logistics_team() to authenticated;

-- ---------------------------------------------------------------------------
-- Tighten existing logistics tables.
--
-- RESTRICTIVE policies are ANDed with the existing permissive ones, so current
-- access rules stay in place and logistics staff additionally need the matching
-- tab permission. Users who are not logistics staff (shippers, carriers, ...)
-- are unaffected by these policies.
-- ---------------------------------------------------------------------------

do $$
declare
  v_target record;
begin
  for v_target in
    select *
    from (
      values
        ('logistics_loads', 'tab:cargas'),
        ('logistics_trips', 'tab:viajes'),
        ('logistics_notifications', 'tab:notificaciones')
    ) as t (table_name, permission_key)
  loop
    if to_regclass(format('public.%I', v_target.table_name)) is not null then
      execute format(
        'drop policy if exists %I on public.%I',
        v_target.table_name || '_require_permission',
        v_target.table_name
      );
      execute format(
        'create policy %I on public.%I as restrictive for all to authenticated '
        'using (not public.is_logistics_staff() or public.has_logistics_permission(%L)) '
        'with check (not public.is_logistics_staff() or public.has_logistics_permission(%L))',
        v_target.table_name || '_require_permission',
        v_target.table_name,
        v_target.permission_key,
        v_target.permission_key
      );
    end if;
  end loop;
end;
$$;