-- Logistics staff security: immediate deactivation / reactivation by the JP.
--
-- Assumptions (defined by earlier migrations):
--   * public.profiles(id uuid, role) holds accounts; the JP has role 'logistics_lead'
--     and employees have role 'logistics_staff'.
--   * public.logistics_staff_permissions(user_id, tab, feature, granted_by, ...)
--     was created in 20261101090000_logistics_permissions.sql.
-- Session invalidation in Cognito/Supabase is done by the Edge Function
-- (infra/functions/edge/cognito-accounts.ts); this migration makes the database
-- reject the account right away.

-- ---------------------------------------------------------------------------
-- Account status columns
-- ---------------------------------------------------------------------------
alter table public.profiles
  add column if not exists is_active boolean not null default true,
  add column if not exists deactivated_at timestamptz,
  add column if not exists deactivated_by uuid references public.profiles (id);

-- ---------------------------------------------------------------------------
-- Audit table for staff security events (read-only for the JP, written by RPC)
-- ---------------------------------------------------------------------------
create table if not exists public.logistics_staff_events (
  id uuid primary key default gen_random_uuid(),
  actor_id uuid not null references public.profiles (id),
  target_user_id uuid not null references public.profiles (id),
  action text not null check (action in ('deactivated', 'reactivated')),
  reason text,
  created_at timestamptz not null default now()
);

create index if not exists logistics_staff_events_target_idx
  on public.logistics_staff_events (target_user_id, created_at desc);

alter table public.logistics_staff_events enable row level security;

drop policy if exists logistics_staff_events_select_lead on public.logistics_staff_events;
create policy logistics_staff_events_select_lead
  on public.logistics_staff_events
  for select
  to authenticated
  using (public.is_logistics_lead());

revoke all on public.logistics_staff_events from anon, authenticated;
grant select on public.logistics_staff_events to authenticated;

-- ---------------------------------------------------------------------------
-- Helper: is the account active?
-- ---------------------------------------------------------------------------
create or replace function public.is_active_account(p_user uuid default auth.uid())
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(
    (select p.is_active from public.profiles p where p.id = p_user),
    false
  );
$$;

revoke all on function public.is_active_account(uuid) from public;
grant execute on function public.is_active_account(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- Helpers reject inactive users immediately
-- ---------------------------------------------------------------------------
create or replace function public.is_logistics_lead()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.profiles p
    where p.id = auth.uid()
      and p.role::text = 'logistics_lead'
      and p.is_active
  );
$$;

create or replace function public.has_logistics_permission(p_feature text)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select public.is_active_account(auth.uid())
    and (
      public.is_logistics_lead()
      or exists (
        select 1
        from public.logistics_staff_permissions lp
        where lp.user_id = auth.uid()
          and lp.feature = p_feature
      )
    );
$$;

revoke all on function public.is_logistics_lead() from public;
revoke all on function public.has_logistics_permission(text) from public;
grant execute on function public.is_logistics_lead() to authenticated;
grant execute on function public.has_logistics_permission(text) to authenticated;

-- ---------------------------------------------------------------------------
-- Guard: account status can only change through the RPCs below
-- ---------------------------------------------------------------------------
create or replace function public.guard_profile_active_status()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if (new.is_active is distinct from old.is_active
      or new.deactivated_at is distinct from old.deactivated_at
      or new.deactivated_by is distinct from old.deactivated_by)
     and coalesce(current_setting('app.staff_security_rpc', true), '') <> 'on' then
    raise exception 'account status can only be changed through the staff security RPCs'
      using errcode = '42501';
  end if;
  return new;
end;
$$;

drop trigger if exists profiles_guard_active_status on public.profiles;
create trigger profiles_guard_active_status
  before update on public.profiles
  for each row
  execute function public.guard_profile_active_status();

-- ---------------------------------------------------------------------------
-- RPC: deactivate_logistics_staff (JP only)
-- ---------------------------------------------------------------------------
create or replace function public.deactivate_logistics_staff(
  p_user_id uuid,
  p_reason text default null
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_actor uuid := auth.uid();
  v_target_role text;
begin
  if v_actor is null or not public.is_logistics_lead() then
    raise exception 'only the logistics lead can deactivate staff'
      using errcode = '42501';
  end if;

  if p_user_id = v_actor then
    raise exception 'cannot deactivate your own account'
      using errcode = '22023';
  end if;

  select p.role::text into v_target_role
  from public.profiles p
  where p.id = p_user_id
  for update;

  if not found then
    raise exception 'staff member not found' using errcode = 'P0002';
  end if;

  if v_target_role is distinct from 'logistics_staff' then
    raise exception 'target is not a logistics employee' using errcode = '22023';
  end if;

  perform set_config('app.staff_security_rpc', 'on', true);

  update public.profiles
  set is_active = false,
      deactivated_at = now(),
      deactivated_by = v_actor
  where id = p_user_id;

  delete from public.logistics_staff_permissions
  where user_id = p_user_id;

  insert into public.logistics_staff_events (actor_id, target_user_id, action, reason)
  values (v_actor, p_user_id, 'deactivated', nullif(btrim(p_reason), ''));

  perform set_config('app.staff_security_rpc', 'off', true);
end;
$$;

-- ---------------------------------------------------------------------------
-- RPC: reactivate_logistics_staff (JP only). Permissions start empty.
-- ---------------------------------------------------------------------------
create or replace function public.reactivate_logistics_staff(
  p_user_id uuid,
  p_reason text default null
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_actor uuid := auth.uid();
  v_target_role text;
begin
  if v_actor is null or not public.is_logistics_lead() then
    raise exception 'only the logistics lead can reactivate staff'
      using errcode = '42501';
  end if;

  select p.role::text into v_target_role
  from public.profiles p
  where p.id = p_user_id
  for update;

  if not found then
    raise exception 'staff member not found' using errcode = 'P0002';
  end if;

  if v_target_role is distinct from 'logistics_staff' then
    raise exception 'target is not a logistics employee' using errcode = '22023';
  end if;

  perform set_config('app.staff_security_rpc', 'on', true);

  update public.profiles
  set is_active = true,
      deactivated_at = null,
      deactivated_by = null
  where id = p_user_id;

  insert into public.logistics_staff_events (actor_id, target_user_id, action, reason)
  values (v_actor, p_user_id, 'reactivated', nullif(btrim(p_reason), ''));

  perform set_config('app.staff_security_rpc', 'off', true);
end;
$$;

revoke all on function public.deactivate_logistics_staff(uuid, text) from public;
revoke all on function public.reactivate_logistics_staff(uuid, text) from public;
grant execute on function public.deactivate_logistics_staff(uuid, text) to authenticated;
grant execute on function public.reactivate_logistics_staff(uuid, text) to authenticated;