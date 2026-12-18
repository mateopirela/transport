-- Logistics staff permissions (web /logistica).
--
-- Security model:
--   * `logistics_staff_accounts` marks which users belong to the Logistics
--     team, who is the lead (JP) and whether the account is still active.
--     It is intentionally separate from any user-editable profile data so a
--     user can never escalate themselves.
--   * `logistics_staff_permissions` holds one row per (employee, feature).
--   * Neither table accepts direct writes from clients: every change goes
--     through SECURITY DEFINER RPCs that verify the caller is an active JP.
--   * Inactive accounts are rejected by the helpers immediately, so any RLS
--     policy built on them stops granting access on the very next query.
--
-- The feature catalog below mirrors packages/shared/src/logistics-permissions.ts.
-- Finance and Team features are exclusive to the JP and can never be granted.

-- ---------------------------------------------------------------------------
-- Feature catalog
-- ---------------------------------------------------------------------------

create or replace function public.logistics_feature_tab(p_feature text)
returns text
language sql
immutable
set search_path = ''
as $$
  select case p_feature
    when 'home.view' then 'home'
    when 'loads.view' then 'loads'
    when 'loads.manage' then 'loads'
    when 'loads.accept_offer' then 'loads'
    when 'loads.available_trucks' then 'loads'
    when 'trips.view' then 'trips'
    when 'trips.manage' then 'trips'
    when 'trips.incidents' then 'trips'
    when 'trips.documents' then 'trips'
    when 'trips.close' then 'trips'
    when 'trips.view_profit' then 'trips'
    when 'directory.view' then 'directory'
    when 'notifications.view' then 'notifications'
    when 'finance.view' then 'finance'
    when 'finance.authorize_payment' then 'finance'
    when 'finance.margins' then 'finance'
    when 'finance.reports' then 'finance'
    when 'finance.budgets' then 'finance'
    when 'team.manage' then 'team'
    when 'team.activity_log' then 'team'
    else null
  end
$$;

comment on function public.logistics_feature_tab(text) is
  'Maps a logistics feature key to its tab. Returns null for unknown features.';

-- ---------------------------------------------------------------------------
-- Staff accounts
-- ---------------------------------------------------------------------------

create table public.logistics_staff_accounts (
  user_id uuid primary key references auth.users (id) on delete cascade,
  is_lead boolean not null default false,
  is_active boolean not null default true,
  deactivated_at timestamptz,
  deactivated_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint logistics_staff_accounts_inactive_consistent
    check (is_active or deactivated_at is not null)
);

comment on table public.logistics_staff_accounts is
  'Logistics team members. is_lead marks the JP. Written only via SECURITY DEFINER RPCs or service role.';

alter table public.logistics_staff_accounts enable row level security;

-- ---------------------------------------------------------------------------
-- Permissions
-- ---------------------------------------------------------------------------

create table public.logistics_staff_permissions (
  user_id uuid not null references public.logistics_staff_accounts (user_id) on delete cascade,
  tab text not null,
  feature text not null,
  granted_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (user_id, feature),
  constraint logistics_staff_permissions_tab_valid
    check (tab in ('home', 'loads', 'trips', 'directory', 'notifications')),
  constraint logistics_staff_permissions_feature_matches_tab
    check (public.logistics_feature_tab(feature) = tab)
);

comment on table public.logistics_staff_permissions is
  'Per-employee feature grants. Finance and Team tabs are JP-only and cannot be stored here.';

create index logistics_staff_permissions_user_idx
  on public.logistics_staff_permissions (user_id);

alter table public.logistics_staff_permissions enable row level security;

-- updated_at maintenance
create or replace function public.logistics_touch_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

create trigger logistics_staff_accounts_touch_updated_at
  before update on public.logistics_staff_accounts
  for each row execute function public.logistics_touch_updated_at();

create trigger logistics_staff_permissions_touch_updated_at
  before update on public.logistics_staff_permissions
  for each row execute function public.logistics_touch_updated_at();

-- ---------------------------------------------------------------------------
-- Helpers (single place where permission is computed in SQL)
-- ---------------------------------------------------------------------------

create or replace function public.is_logistics_staff()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.logistics_staff_accounts a
    where a.user_id = (select auth.uid())
      and a.is_active
  )
$$;

create or replace function public.is_logistics_lead()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.logistics_staff_accounts a
    where a.user_id = (select auth.uid())
      and a.is_lead
      and a.is_active
  )
$$;

create or replace function public.has_logistics_permission(p_feature text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select public.logistics_feature_tab(p_feature) is not null
    and exists (
      select 1
      from public.logistics_staff_accounts a
      where a.user_id = (select auth.uid())
        and a.is_active
        and (
          a.is_lead
          or (
            -- JP-only tabs are never delegated, even if a stray row existed.
            public.logistics_feature_tab(p_feature) not in ('finance', 'team')
            and exists (
              select 1
              from public.logistics_staff_permissions p
              where p.user_id = a.user_id
                and p.feature = p_feature
            )
          )
        )
    )
$$;

comment on function public.has_logistics_permission(text) is
  'True for an active JP (all features) or an active employee holding the feature. Finance/Team are JP-only.';

-- ---------------------------------------------------------------------------
-- RLS policies (read only; no insert/update/delete policies exist)
-- ---------------------------------------------------------------------------

create policy logistics_staff_accounts_select
  on public.logistics_staff_accounts
  for select
  to authenticated
  using (
    public.is_logistics_lead()
    or (user_id = (select auth.uid()) and is_active)
  );

create policy logistics_staff_permissions_select
  on public.logistics_staff_permissions
  for select
  to authenticated
  using (
    public.is_logistics_lead()
    or (user_id = (select auth.uid()) and public.is_logistics_staff())
  );

-- No direct writes from API roles; everything goes through RPCs.
revoke all on public.logistics_staff_accounts from anon, authenticated;
revoke all on public.logistics_staff_permissions from anon, authenticated;
grant select on public.logistics_staff_accounts to authenticated;
grant select on public.logistics_staff_permissions to authenticated;

-- ---------------------------------------------------------------------------
-- RPC: set_logistics_permissions (JP only)
-- ---------------------------------------------------------------------------

create or replace function public.set_logistics_permissions(
  p_user_id uuid,
  p_features text[]
)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_caller uuid := (select auth.uid());
  v_features text[];
  v_feature text;
  v_target public.logistics_staff_accounts%rowtype;
begin
  if v_caller is null or not public.is_logistics_lead() then
    raise exception 'only the logistics lead can set permissions'
      using errcode = '42501';
  end if;

  if p_user_id is null then
    raise exception 'user id is required' using errcode = '22023';
  end if;

  select * into v_target
  from public.logistics_staff_accounts
  where user_id = p_user_id
  for update;

  if not found then
    raise exception 'logistics employee not found' using errcode = 'P0002';
  end if;

  if not v_target.is_active then
    raise exception 'cannot change permissions of an inactive account'
      using errcode = '22023';
  end if;

  if v_target.is_lead then
    raise exception 'the lead already has every permission and cannot be restricted'
      using errcode = '22023';
  end if;

  select coalesce(array_agg(distinct f), '{}')
    into v_features
  from unnest(coalesce(p_features, '{}')) as f;

  foreach v_feature in array v_features loop
    if public.logistics_feature_tab(v_feature) is null then
      raise exception 'unknown logistics feature: %', v_feature
        using errcode = '22023';
    end if;

    if public.logistics_feature_tab(v_feature) in ('finance', 'team') then
      raise exception 'feature % is exclusive to the logistics lead', v_feature
        using errcode = '42501';
    end if;
  end loop;

  delete from public.logistics_staff_permissions
  where user_id = p_user_id
    and not (feature = any (v_features));

  insert into public.logistics_staff_permissions (user_id, tab, feature, granted_by)
  select p_user_id, public.logistics_feature_tab(f), f, v_caller
  from unnest(v_features) as f
  on conflict (user_id, feature) do update
    set granted_by = excluded.granted_by,
        updated_at = now();

  return coalesce(array_length(v_features, 1), 0);
end;
$$;

comment on function public.set_logistics_permissions(uuid, text[]) is
  'JP only. Replaces the feature set of an active employee. Rejects unknown and JP-only features.';

-- ---------------------------------------------------------------------------
-- Function privileges
-- ---------------------------------------------------------------------------

revoke all on function public.logistics_feature_tab(text) from public, anon;
revoke all on function public.logistics_touch_updated_at() from public, anon, authenticated;
revoke all on function public.is_logistics_staff() from public, anon;
revoke all on function public.is_logistics_lead() from public, anon;
revoke all on function public.has_logistics_permission(text) from public, anon;
revoke all on function public.set_logistics_permissions(uuid, text[]) from public, anon;

grant execute on function public.logistics_feature_tab(text) to authenticated;
grant execute on function public.is_logistics_staff() to authenticated;
grant execute on function public.is_logistics_lead() to authenticated;
grant execute on function public.has_logistics_permission(text) to authenticated;
grant execute on function public.set_logistics_permissions(uuid, text[]) to authenticated;