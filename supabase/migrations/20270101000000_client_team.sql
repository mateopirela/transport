-- Client team: members with status and permissions, hashed-token invitations
-- with expiry, and the client activity log. All writes go through RPCs.

-- ---------------------------------------------------------------------------
-- Permission catalogue (mirrors packages/shared/src/client-team.ts)
-- ---------------------------------------------------------------------------

create or replace function public.client_permissions_valid(p_permissions text[])
returns boolean
language sql
immutable
set search_path = public, pg_temp
as $$
  select p_permissions is not null
    and p_permissions <@ array[
      'publish_loads',
      'accept_quotes',
      'review_trips',
      'view_payments',
      'manage_team'
    ]::text[];
$$;

-- ---------------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------------

create table public.client_members (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  role text not null default 'employee'
    check (role in ('primary_admin', 'employee')),
  status text not null default 'active'
    check (status in ('active', 'deactivated')),
  permissions text[] not null default '{}'::text[]
    check (public.client_permissions_valid(permissions)),
  invited_by uuid references auth.users (id) on delete set null,
  deactivated_at timestamptz,
  deactivated_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint client_members_company_user_key unique (company_id, user_id),
  constraint client_members_deactivation_consistent check (
    (status = 'deactivated') = (deactivated_at is not null)
  )
);

-- A user belongs to a single client company.
create unique index client_members_user_key on public.client_members (user_id);
-- A company has exactly one primary administrator at a time.
create unique index client_members_one_primary_key
  on public.client_members (company_id)
  where role = 'primary_admin';
create index client_members_company_idx on public.client_members (company_id, status);

create table public.client_invitations (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies (id) on delete cascade,
  email text not null check (email = lower(email) and position('@' in email) > 1),
  token_hash text not null unique,
  permissions text[] not null
    check (public.client_permissions_valid(permissions) and cardinality(permissions) > 0),
  status text not null default 'pending'
    check (status in ('pending', 'accepted', 'revoked', 'expired')),
  invited_by uuid not null references auth.users (id) on delete cascade,
  expires_at timestamptz not null,
  accepted_by uuid references auth.users (id) on delete set null,
  accepted_at timestamptz,
  revoked_at timestamptz,
  created_at timestamptz not null default now()
);

create unique index client_invitations_one_pending_key
  on public.client_invitations (company_id, email)
  where status = 'pending';
create index client_invitations_company_idx
  on public.client_invitations (company_id, status, created_at desc);

create table public.client_activity (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies (id) on delete cascade,
  actor_id uuid references auth.users (id) on delete set null,
  action text not null check (action in (
    'load_published',
    'quote_accepted',
    'load_amended',
    'load_change_requested',
    'permissions_changed',
    'employee_invited',
    'employee_invitation_revoked',
    'employee_joined',
    'employee_deactivated',
    'employee_reactivated',
    'trip_rated',
    'control_transferred'
  )),
  subject_type text,
  subject_id uuid,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index client_activity_company_idx
  on public.client_activity (company_id, created_at desc);

-- ---------------------------------------------------------------------------
-- Internal helpers
-- ---------------------------------------------------------------------------

-- True when the current user is an active member of the company with manage_team.
create or replace function public.is_client_team_manager(p_company uuid)
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select exists (
    select 1
    from public.client_members m
    where m.company_id = p_company
      and m.user_id = auth.uid()
      and m.status = 'active'
      and 'manage_team' = any (m.permissions)
  );
$$;

revoke all on function public.is_client_team_manager(uuid) from public, anon;
grant execute on function public.is_client_team_manager(uuid) to authenticated;

-- Appends an event to client_activity. Only callable from other SECURITY DEFINER
-- functions (no grants to API roles).
create or replace function public.log_client_activity(
  p_company uuid,
  p_actor uuid,
  p_action text,
  p_subject_type text default null,
  p_subject_id uuid default null,
  p_metadata jsonb default '{}'::jsonb
)
returns uuid
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_id uuid;
begin
  insert into public.client_activity (
    company_id, actor_id, action, subject_type, subject_id, metadata
  )
  values (
    p_company, p_actor, p_action, p_subject_type, p_subject_id,
    coalesce(p_metadata, '{}'::jsonb)
  )
  returning id into v_id;
  return v_id;
end;
$$;

revoke all on function public.log_client_activity(uuid, uuid, text, text, uuid, jsonb)
  from public, anon, authenticated;

-- Counts active members with manage_team in a company, optionally excluding one.
create or replace function public.count_active_client_managers(
  p_company uuid,
  p_exclude_member uuid default null
)
returns integer
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select count(*)::integer
  from public.client_members m
  where m.company_id = p_company
    and m.status = 'active'
    and 'manage_team' = any (m.permissions)
    and (p_exclude_member is null or m.id <> p_exclude_member);
$$;

revoke all on function public.count_active_client_managers(uuid, uuid)
  from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- Primary administrator on company registration
-- ---------------------------------------------------------------------------

-- Extracts the responsible user of a company row, whatever the owner column is
-- called in the companies table.
create or replace function public.client_company_owner(p_row jsonb)
returns uuid
language plpgsql
immutable
set search_path = public, pg_temp
as $$
declare
  v_raw text;
begin
  v_raw := coalesce(
    p_row ->> 'owner_id',
    p_row ->> 'created_by',
    p_row ->> 'owner_user_id',
    p_row ->> 'profile_id',
    p_row ->> 'user_id'
  );
  if v_raw is null then
    return null;
  end if;
  begin
    return v_raw::uuid;
  exception when invalid_text_representation then
    return null;
  end;
end;
$$;

create or replace function public.register_client_primary_admin(
  p_company uuid,
  p_user uuid
)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if p_company is null or p_user is null then
    return;
  end if;
  if not exists (select 1 from auth.users u where u.id = p_user) then
    return;
  end if;

  insert into public.client_members (company_id, user_id, role, status, permissions)
  values (
    p_company,
    p_user,
    'primary_admin',
    'active',
    array['publish_loads', 'accept_quotes', 'review_trips', 'view_payments', 'manage_team']
  )
  on conflict do nothing;
end;
$$;

revoke all on function public.register_client_primary_admin(uuid, uuid)
  from public, anon, authenticated;

create or replace function public.companies_assign_primary_admin()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_row jsonb := to_jsonb(new);
  v_kind text := lower(coalesce(v_row ->> 'kind', v_row ->> 'type', v_row ->> 'company_type', ''));
begin
  if v_kind in ('carrier', 'transportista', 'logistics', 'logistica') then
    return new;
  end if;
  perform public.register_client_primary_admin(new.id, public.client_company_owner(v_row));
  return new;
end;
$$;

revoke all on function public.companies_assign_primary_admin()
  from public, anon, authenticated;

create trigger companies_assign_primary_admin
  after insert on public.companies
  for each row execute function public.companies_assign_primary_admin();

-- Backfill: existing client companies get their responsible user as primary admin.
do $$
declare
  r record;
  v_row jsonb;
  v_kind text;
begin
  for r in select c.id, to_jsonb(c) as row_json from public.companies c loop
    v_row := r.row_json;
    v_kind := lower(coalesce(v_row ->> 'kind', v_row ->> 'type', v_row ->> 'company_type', ''));
    continue when v_kind in ('carrier', 'transportista', 'logistics', 'logistica');
    perform public.register_client_primary_admin(r.id, public.client_company_owner(v_row));
  end loop;
end;
$$;

-- ---------------------------------------------------------------------------
-- RLS: read-only for API roles; every write goes through the RPCs below
-- ---------------------------------------------------------------------------

alter table public.client_members enable row level security;
alter table public.client_invitations enable row level security;
alter table public.client_activity enable row level security;

revoke all on public.client_members from public, anon, authenticated;
revoke all on public.client_invitations from public, anon, authenticated;
revoke all on public.client_activity from public, anon, authenticated;

grant select on public.client_members to authenticated;
grant select (
  id, company_id, email, permissions, status, invited_by,
  expires_at, accepted_at, revoked_at, created_at
) on public.client_invitations to authenticated;
grant select on public.client_activity to authenticated;

create policy client_members_select_self_or_manager
  on public.client_members for select to authenticated
  using (
    user_id = auth.uid()
    or public.is_client_team_manager(company_id)
  );

create policy client_invitations_select_manager
  on public.client_invitations for select to authenticated
  using (public.is_client_team_manager(company_id));

create policy client_activity_select_manager
  on public.client_activity for select to authenticated
  using (public.is_client_team_manager(company_id));

-- ---------------------------------------------------------------------------
-- RPC: invite_client_employee
-- Returns the raw token once; only its SHA-256 hash is stored.
-- ---------------------------------------------------------------------------

create or replace function public.invite_client_employee(
  p_company uuid,
  p_email text,
  p_permissions text[],
  p_expires_in_days integer default 7
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_uid uuid := auth.uid();
  v_email text := lower(btrim(coalesce(p_email, '')));
  v_token text;
  v_id uuid;
  v_expires timestamptz;
begin
  if v_uid is null or not public.is_client_team_manager(p_company) then
    raise exception 'client_team_forbidden' using errcode = '42501';
  end if;

  if v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then
    raise exception 'invalid_email' using errcode = 'P0001';
  end if;

  if p_permissions is null
    or cardinality(p_permissions) = 0
    or not public.client_permissions_valid(p_permissions) then
    raise exception 'invalid_permissions' using errcode = 'P0001';
  end if;

  if p_expires_in_days is null or p_expires_in_days < 1 or p_expires_in_days > 30 then
    raise exception 'invalid_expiry' using errcode = 'P0001';
  end if;

  if exists (
    select 1
    from public.client_members m
    join auth.users u on u.id = m.user_id
    where m.company_id = p_company
      and lower(u.email) = v_email
  ) then
    raise exception 'already_member' using errcode = 'P0001';
  end if;

  -- Close out stale pending invitations so the partial unique index only
  -- blocks genuinely live ones.
  update public.client_invitations
  set status = 'expired'
  where company_id = p_company
    and email = v_email
    and status = 'pending'
    and expires_at <= now();

  if exists (
    select 1
    from public.client_invitations i
    where i.company_id = p_company
      and i.email = v_email
      and i.status = 'pending'
  ) then
    raise exception 'invitation_already_pending' using errcode = 'P0001';
  end if;

  v_token := replace(gen_random_uuid()::text, '-', '')
    || replace(gen_random_uuid()::text, '-', '');
  v_expires := now() + make_interval(days => p_expires_in_days);

  insert into public.client_invitations (
    company_id, email, token_hash, permissions, invited_by, expires_at
  )
  values (
    p_company,
    v_email,
    encode(sha256(convert_to(v_token, 'UTF8')), 'hex'),
    p_permissions,
    v_uid,
    v_expires
  )
  returning id into v_id;

  perform public.log_client_activity(
    p_company, v_uid, 'employee_invited', 'client_invitation', v_id,
    jsonb_build_object('email', v_email, 'permissions', to_jsonb(p_permissions))
  );

  return jsonb_build_object(
    'invitation_id', v_id,
    'token', v_token,
    'expires_at', v_expires
  );
end;
$$;

revoke all on function public.invite_client_employee(uuid, text, text[], integer)
  from public, anon;
grant execute on function public.invite_client_employee(uuid, text, text[], integer)
  to authenticated;

-- ---------------------------------------------------------------------------
-- RPC: revoke_client_invitation
-- ---------------------------------------------------------------------------

create or replace function public.revoke_client_invitation(p_invitation uuid)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_uid uuid := auth.uid();
  v_inv public.client_invitations%rowtype;
begin
  if v_uid is null then
    raise exception 'client_team_forbidden' using errcode = '42501';
  end if;

  select * into v_inv
  from public.client_invitations
  where id = p_invitation
  for update;

  if not found or not public.is_client_team_manager(v_inv.company_id) then
    raise exception 'client_team_forbidden' using errcode = '42501';
  end if;

  if v_inv.status <> 'pending' then
    raise exception 'invitation_not_pending' using errcode = 'P0001';
  end if;

  update public.client_invitations
  set status = 'revoked', revoked_at = now()
  where id = v_inv.id;

  perform public.log_client_activity(
    v_inv.company_id, v_uid, 'employee_invitation_revoked',
    'client_invitation', v_inv.id,
    jsonb_build_object('email', v_inv.email)
  );
end;
$$;

revoke all on function public.revoke_client_invitation(uuid) from public, anon;
grant execute on function public.revoke_client_invitation(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- RPC: set_client_member_permissions
-- ---------------------------------------------------------------------------

create or replace function public.set_client_member_permissions(
  p_member uuid,
  p_permissions text[]
)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_uid uuid := auth.uid();
  v_member public.client_members%rowtype;
begin
  if v_uid is null then
    raise exception 'client_team_forbidden' using errcode = '42501';
  end if;

  select * into v_member
  from public.client_members
  where id = p_member
  for update;

  if not found or not public.is_client_team_manager(v_member.company_id) then
    raise exception 'client_team_forbidden' using errcode = '42501';
  end if;

  if p_permissions is null or not public.client_permissions_valid(p_permissions) then
    raise exception 'invalid_permissions' using errcode = 'P0001';
  end if;

  if v_member.role = 'primary_admin' then
    raise exception 'primary_admin_protected' using errcode = 'P0001';
  end if;

  if v_member.status <> 'active' then
    raise exception 'member_not_active' using errcode = 'P0001';
  end if;

  if 'manage_team' = any (v_member.permissions)
    and not ('manage_team' = any (p_permissions))
    and public.count_active_client_managers(v_member.company_id, v_member.id) = 0 then
    raise exception 'last_admin' using errcode = 'P0001';
  end if;

  update public.client_members
  set permissions = p_permissions, updated_at = now()
  where id = v_member.id;

  perform public.log_client_activity(
    v_member.company_id, v_uid, 'permissions_changed',
    'client_member', v_member.id,
    jsonb_build_object(
      'user_id', v_member.user_id,
      'before', to_jsonb(v_member.permissions),
      'after', to_jsonb(p_permissions)
    )
  );
end;
$$;

revoke all on function public.set_client_member_permissions(uuid, text[])
  from public, anon;
grant execute on function public.set_client_member_permissions(uuid, text[])
  to authenticated;

-- ---------------------------------------------------------------------------
-- RPC: deactivate_client_member
-- ---------------------------------------------------------------------------

create or replace function public.deactivate_client_member(p_member uuid)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_uid uuid := auth.uid();
  v_member public.client_members%rowtype;
begin
  if v_uid is null then
    raise exception 'client_team_forbidden' using errcode = '42501';
  end if;

  select * into v_member
  from public.client_members
  where id = p_member
  for update;

  if not found or not public.is_client_team_manager(v_member.company_id) then
    raise exception 'client_team_forbidden' using errcode = '42501';
  end if;

  if v_member.user_id = v_uid then
    raise exception 'cannot_deactivate_self' using errcode = 'P0001';
  end if;

  if v_member.role = 'primary_admin' then
    raise exception 'primary_admin_protected' using errcode = 'P0001';
  end if;

  if v_member.status <> 'active' then
    raise exception 'member_not_active' using errcode = 'P0001';
  end if;

  if 'manage_team' = any (v_member.permissions)
    and public.count_active_client_managers(v_member.company_id, v_member.id) = 0 then
    raise exception 'last_admin' using errcode = 'P0001';
  end if;

  update public.client_members
  set status = 'deactivated',
      deactivated_at = now(),
      deactivated_by = v_uid,
      updated_at = now()
  where id = v_member.id;

  perform public.log_client_activity(
    v_member.company_id, v_uid, 'employee_deactivated',
    'client_member', v_member.id,
    jsonb_build_object('user_id', v_member.user_id)
  );
end;
$$;

revoke all on function public.deactivate_client_member(uuid) from public, anon;
grant execute on function public.deactivate_client_member(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- RPC: reactivate_client_member
-- ---------------------------------------------------------------------------

create or replace function public.reactivate_client_member(p_member uuid)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_uid uuid := auth.uid();
  v_member public.client_members%rowtype;
begin
  if v_uid is null then
    raise exception 'client_team_forbidden' using errcode = '42501';
  end if;

  select * into v_member
  from public.client_members
  where id = p_member
  for update;

  if not found or not public.is_client_team_manager(v_member.company_id) then
    raise exception 'client_team_forbidden' using errcode = '42501';
  end if;

  if v_member.status <> 'deactivated' then
    raise exception 'member_not_deactivated' using errcode = 'P0001';
  end if;

  update public.client_members
  set status = 'active',
      deactivated_at = null,
      deactivated_by = null,
      updated_at = now()
  where id = v_member.id;

  perform public.log_client_activity(
    v_member.company_id, v_uid, 'employee_reactivated',
    'client_member', v_member.id,
    jsonb_build_object('user_id', v_member.user_id)
  );
end;
$$;

revoke all on function public.reactivate_client_member(uuid) from public, anon;
grant execute on function public.reactivate_client_member(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- accept_client_invitation: called by the redeem flow with the service role,
-- after the employee's account has been created. Not exposed to API users.
-- ---------------------------------------------------------------------------

create or replace function public.accept_client_invitation(
  p_token text,
  p_user_id uuid
)
returns uuid
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_inv public.client_invitations%rowtype;
  v_member_id uuid;
begin
  if p_token is null or p_user_id is null then
    raise exception 'invitation_invalid' using errcode = 'P0001';
  end if;

  select * into v_inv
  from public.client_invitations
  where token_hash = encode(sha256(convert_to(p_token, 'UTF8')), 'hex')
  for update;

  if not found then
    raise exception 'invitation_invalid' using errcode = 'P0001';
  end if;

  if v_inv.status = 'accepted' then
    raise exception 'invitation_used' using errcode = 'P0001';
  end if;

  if v_inv.status = 'revoked' then
    raise exception 'invitation_revoked' using errcode = 'P0001';
  end if;

  if v_inv.status = 'expired' or v_inv.expires_at <= now() then
    raise exception 'invitation_expired' using errcode = 'P0001';
  end if;

  if exists (select 1 from public.client_members m where m.user_id = p_user_id) then
    raise exception 'already_member' using errcode = 'P0001';
  end if;

  insert into public.client_members (
    company_id, user_id, role, status, permissions, invited_by
  )
  values (
    v_inv.company_id, p_user_id, 'employee', 'active', v_inv.permissions, v_inv.invited_by
  )
  returning id into v_member_id;

  update public.client_invitations
  set status = 'accepted', accepted_by = p_user_id, accepted_at = now()
  where id = v_inv.id;

  perform public.log_client_activity(
    v_inv.company_id, p_user_id, 'employee_joined', 'client_member', v_member_id,
    jsonb_build_object('email', v_inv.email, 'invitation_id', v_inv.id)
  );

  return v_inv.company_id;
end;
$$;

revoke all on function public.accept_client_invitation(text, uuid)
  from public, anon, authenticated;
grant execute on function public.accept_client_invitation(text, uuid) to service_role;