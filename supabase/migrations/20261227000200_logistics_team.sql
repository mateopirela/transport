-- L1 · Equipo y permisos de Logística, base de datos (L-D1, L-D7, docs/plan-logistica.md).
--
-- Additive model. The principal (JP, role `logistics`) keeps is_logistics() and
-- sees what he saw. An employee has the role `logistics_employee`, so
-- is_logistics() is false for them, and passes only through
-- has_logistics_permission(perm): true for an active employee, with the second
-- factor (aal2), who holds that permission. Each later block adds
-- `or has_logistics_permission('<perm>')` to what it opens; nothing existing
-- is rewritten and nothing is relaxed for another profile. To revert: drop
-- those `or`s and leave these tables unused.
--
--   * Tables with RLS: logistics_permission_keys (the closed list of keys),
--     logistics_staff (employee, active, who invited, limits) and
--     logistics_permissions (employee x key). Clients only read; every write
--     is an RPC of the principal.
--   * has_logistics_permission(perm) and logistics_recipients(perm) (who a
--     notice of that permission goes to: the principal and the active
--     employees who hold it).
--   * The invitation of an employee on D43: same table, token (SHA-256 only),
--     single use and expiry as the other kinds. It belongs to no company, so
--     invitations.company_id may be null for this kind only (invitations_shape).
--     The employee signs up with name, email, phone and password (as any
--     account), enrolls the second factor, and redeems the link
--     (accept_logistics_employee_invitation). One account per employee.
--   * Deactivating an employee takes every permission, marks them inactive and
--     ends their sessions, all in one transaction and audited. It ends the
--     sessions as revoke_user_sessions_service does (that one answers only to
--     the service role JWT, which an RPC of the principal does not carry).
--   * Everything audited goes to audit_log (action insert/update/delete).

-- ---------------------------------------------------------------------------
-- The employee's identity
-- ---------------------------------------------------------------------------
alter table public.profiles
  add constraint profiles_logistics_employee_without_company
  check (role <> 'logistics_employee' or company_id is null);

-- Same as 20261028000000_registration.sql, except `logistics_employee` is a
-- valid sign-up role. It grants nothing by itself: without a redeemed
-- invitation (logistics_staff row) the account has no permission at all.
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_role text := new.raw_user_meta_data ->> 'role';
  v_phone text := public.normalize_mx_phone(new.raw_user_meta_data ->> 'phone');
  v_nonce text := new.raw_user_meta_data ->> 'provisioning_nonce';
  v_provisioned boolean := new.raw_app_meta_data ->> 'provisioned_by' = 'redeem-invitation';
begin
  if not coalesce(v_provisioned, false) and v_nonce is not null then
    delete from public.operator_provisioning_tickets t
    where t.email = lower(new.email)
      and t.nonce_hash = extensions.digest(v_nonce, 'sha256')
      and t.expires_at > now();
    v_provisioned := found;
  end if;
  v_provisioned := coalesce(v_provisioned, false);

  -- Builds from before G1a still sign carriers up as 'carrier'.
  if v_role = 'carrier' then
    v_role := 'manager';
  end if;
  if v_role is null
     or v_role not in ('shipper', 'manager', 'coordinator', 'operator', 'logistics_employee') then
    raise exception 'invalid sign-up role: %', coalesce(v_role, '(missing)')
      using errcode = '22023';
  end if;
  if v_role = 'operator' and not v_provisioned then
    raise exception 'operator accounts are created only through an invitation'
      using errcode = '42501';
  end if;
  -- The synthetic emails of phone-only operators (phoneAuthEmail) belong to
  -- the Edge Function too: a public sign-up with one would squat that phone
  -- (the operator's account could no longer be created).
  if lower(new.email) like '%@tel.transport.invalid' and not v_provisioned then
    raise exception 'operator accounts are created only through an invitation'
      using errcode = '42501';
  end if;
  if v_phone is null then
    raise exception 'phone is required' using errcode = '22023';
  end if;

  insert into public.profiles (id, role, full_name, phone)
  values (
    new.id,
    v_role::public.user_role,
    nullif(btrim(new.raw_user_meta_data ->> 'full_name'), ''),
    v_phone
  );

  return new;
end;
$$;

-- ---------------------------------------------------------------------------
-- The closed list of permission keys (§1.1 of the plan). A later block that
-- needs another key inserts it here; the foreign key keeps the rest closed.
-- `margin.view` is the proposal of §1.2: off unless the principal grants it.
-- ---------------------------------------------------------------------------
create table public.logistics_permission_keys (
  perm text primary key
    constraint logistics_permission_keys_format check (perm ~ '^[a-z]+(\.[a-z_]+)$'),
  tab text not null
    constraint logistics_permission_keys_tab check (tab in ('home', 'loads', 'trips', 'directory', 'notifications')),
  description text not null
);

comment on table public.logistics_permission_keys is
  'Every permission the principal of Logística can give an employee (L1). Not delegable, so absent: team '
  'administration, inviting employees, Finanzas, authorizing payments and approving a margin below the minimum.';

insert into public.logistics_permission_keys (perm, tab, description) values
  ('home.view', 'home', 'See the dashboard (without the finance tiles)'),
  ('loads.view', 'loads', 'See loads, quotes, offers and the available trucks'),
  ('loads.quote', 'loads', 'Quote and update the quote'),
  ('loads.edit_rate', 'loads', 'Change the carrier rate, up to rate_change_limit_cents'),
  ('loads.publish', 'loads', 'Publish to the carriers'),
  ('offers.respond', 'loads', 'Accept, reject or counter an offer, with the minimum margin'),
  ('loads.cancel', 'loads', 'Cancel a load with a reason'),
  ('loads.assign', 'loads', 'Assign the person in charge of a load'),
  ('margin.view', 'loads', 'See the margin as a figure (off by default, L-D1 proposal)'),
  ('trips.view', 'trips', 'See trips, map, events, evidence, documents, timeline and incidents'),
  ('trips.cancel', 'trips', 'Cancel a trip before it is in transit'),
  ('trips.chats', 'trips', 'Read the chat of a contracted trip and step in on incidents'),
  ('directory.view', 'directory', 'See companies and their files'),
  ('directory.verify', 'directory', 'Approve, reject or ask for a correction'),
  ('directory.invite', 'directory', 'Invite clients and carriers'),
  ('notifications.view', 'notifications', 'See their notices');

-- ---------------------------------------------------------------------------
-- The team
-- ---------------------------------------------------------------------------
create table public.logistics_staff (
  user_id uuid primary key references public.profiles (id) on delete cascade,
  active boolean not null default true,
  invited_by uuid references auth.users (id) on delete set null,
  invitation_id uuid references public.invitations (id) on delete set null,
  -- loads.edit_rate: the most the employee may move the carrier rate, in cents.
  rate_change_limit_cents bigint not null default 0
    constraint logistics_staff_rate_limit_nonnegative check (rate_change_limit_cents >= 0),
  -- The employee's own minimum margin (L5); null follows the global one.
  min_margin_cents bigint
    constraint logistics_staff_min_margin_nonnegative check (min_margin_cents is null or min_margin_cents >= 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deactivated_at timestamptz,
  deactivated_by uuid references auth.users (id) on delete set null,
  constraint logistics_staff_active_matches check (active = (deactivated_at is null))
);

comment on table public.logistics_staff is
  'The employees of the principal of Logística (L1). Written only by the RPCs of the principal.';

create table public.logistics_permissions (
  user_id uuid not null references public.logistics_staff (user_id) on delete cascade,
  perm text not null references public.logistics_permission_keys (perm),
  granted_by uuid references auth.users (id) on delete set null,
  granted_at timestamptz not null default now(),
  primary key (user_id, perm)
);

comment on table public.logistics_permissions is
  'What each employee of Logística may do, one row per key (L1). Written only by the RPCs of the principal.';

create index logistics_permissions_perm_idx on public.logistics_permissions (perm);

-- Only an account with the employee role is on the team. Invoker rights: rows
-- are written by the RPCs below (as their owner).
create function public.logistics_staff_check_role()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if not exists (
    select 1 from public.profiles p where p.id = new.user_id and p.role = 'logistics_employee'
  ) then
    raise exception 'only a logistics_employee account can be on the team' using errcode = '23514';
  end if;
  return new;
end;
$$;

revoke all on function public.logistics_staff_check_role() from public, anon, authenticated;

create trigger logistics_staff_check_role
before insert on public.logistics_staff
for each row execute function public.logistics_staff_check_role();

-- ---------------------------------------------------------------------------
-- Invitations of an employee (D43): no company, no business units.
-- ---------------------------------------------------------------------------
alter table public.invitations alter column company_id drop not null;

-- Same as 20261028000000_registration.sql, except every kind that belongs to a
-- company says so and `logistics_employee` belongs to none.
alter table public.invitations drop constraint invitations_shape;
alter table public.invitations add constraint invitations_shape check (
  case kind
    when 'coordinator' then company_id is not null and cardinality(business_unit_ids) >= 1 and operator_id is null
    when 'operator' then company_id is not null and cardinality(business_unit_ids) = 1
      and (accepted_at is null or operator_id is not null)
    when 'operator_access_reset' then company_id is not null and cardinality(business_unit_ids) = 1
      and operator_id is not null
    when 'logistics_employee' then company_id is null and cardinality(business_unit_ids) = 0
      and operator_id is null
  end
);

-- revoke_invitation (20261027000100) matches by company and business units. A
-- `logistics_employee` link has no company and no units, which any account
-- without a company (a shipper, an employee) also "has", so the generic RPC
-- would let them revoke it. Same function, plus: this kind is revoked only by
-- revoke_logistics_employee_invitation (principal, aal2, audited).
create or replace function public.revoke_invitation(p_invitation_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_invitation public.invitations%rowtype;
begin
  if (select auth.uid()) is null then
    raise exception 'not authenticated' using errcode = '42501';
  end if;

  select * into v_invitation from public.invitations where id = p_invitation_id for update;
  if not found
     or v_invitation.kind = 'logistics_employee'
     or v_invitation.company_id is null
     or v_invitation.company_id is distinct from public.auth_carrier_company_id()
     or not (
       public.auth_is_manager()
       or (v_invitation.kind <> 'coordinator'
           and v_invitation.business_unit_ids <@ public.auth_business_unit_ids())
     ) then
    raise exception 'invitation not found' using errcode = '42501';
  end if;
  if v_invitation.accepted_at is not null or v_invitation.revoked_at is not null then
    raise exception 'invitation is no longer pending' using errcode = '22023';
  end if;

  update public.invitations set revoked_at = now() where id = p_invitation_id;
end;
$$;

revoke all on function public.revoke_invitation(uuid) from public, anon;
grant execute on function public.revoke_invitation(uuid) to authenticated;

-- Same as 20261031000000_manager_company.sql, except a `logistics_employee`
-- link is created by an account with the principal role (not by the staff of
-- a company).
create or replace function public.invitations_require_member_creator()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.created_by is null then
    return new;
  end if;
  if new.kind = 'logistics_employee' then
    perform 1 from public.profiles p
    where p.id = new.created_by and p.role = 'logistics'
    for share;
    if not found then
      raise exception 'only the principal of Logística can invite employees' using errcode = '42501';
    end if;
    return new;
  end if;
  perform 1 from public.profiles p
  where p.id = new.created_by and p.company_id = new.company_id
  for share;
  if not found then
    raise exception 'only the staff of a carrier company can invite' using errcode = '42501';
  end if;
  return new;
end;
$$;

-- ---------------------------------------------------------------------------
-- Privileges and RLS. Clients read and never write; every write is an RPC.
-- ---------------------------------------------------------------------------
revoke all on table public.logistics_permission_keys, public.logistics_staff, public.logistics_permissions
  from anon, authenticated;
grant select on table public.logistics_permission_keys, public.logistics_staff, public.logistics_permissions
  to authenticated;

alter table public.logistics_permission_keys enable row level security;
alter table public.logistics_staff enable row level security;
alter table public.logistics_permissions enable row level security;

-- The principal (aal2) reads the whole team; the admin reads it too (support,
-- no write); an employee reads only their own row, with the second factor.
create policy logistics_permission_keys_select
on public.logistics_permission_keys
for select
to authenticated
using ((select public.is_logistics()) or (select public.is_admin()));

create policy logistics_staff_select
on public.logistics_staff
for select
to authenticated
using (
  (select public.is_logistics())
  or (select public.is_admin())
  or (user_id = (select auth.uid()) and coalesce((select auth.jwt()) ->> 'aal', '') = 'aal2')
);

create policy logistics_permissions_select
on public.logistics_permissions
for select
to authenticated
using (
  (select public.is_logistics())
  or (select public.is_admin())
  or (user_id = (select auth.uid()) and coalesce((select auth.jwt()) ->> 'aal', '') = 'aal2')
);

-- Same as 20261027000100_invitations.sql, except it leaves out the employee
-- links. Their `business_unit_ids` is empty, and an empty array is contained in
-- the units of any account (`'{}' <@ x`), so without this every signed-in user
-- would read them.
drop policy invitations_select on public.invitations;
create policy invitations_select
on public.invitations
for select
to authenticated
using (
  company_id = (select public.auth_fleet_company_id())
  or (kind not in ('coordinator', 'logistics_employee')
      and business_unit_ids <@ (select public.auth_business_unit_ids())::uuid[])
  or (select public.is_admin())
);

-- The principal reads the pending and past links of employees (never the
-- token hash: column grants of 20261027000100_invitations.sql).
create policy invitations_select_logistics_employee
on public.invitations
for select
to authenticated
using (kind = 'logistics_employee' and (select public.is_logistics()));

-- ---------------------------------------------------------------------------
-- has_logistics_permission(perm): an active employee, second factor confirmed,
-- who holds the permission. False for the principal (who passes through
-- is_logistics()), for every other role, and for an unknown key.
-- ---------------------------------------------------------------------------
create function public.has_logistics_permission(p_perm text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce((select auth.jwt()) ->> 'aal', '') = 'aal2'
     and exists (
       select 1
       from public.logistics_staff s
       join public.profiles p on p.id = s.user_id
       join public.logistics_permissions lp on lp.user_id = s.user_id
       where s.user_id = (select auth.uid())
         and s.active
         and p.role = 'logistics_employee'
         and lp.perm = p_perm
     );
$$;

comment on function public.has_logistics_permission(text) is
  'True for an active logistics employee, with the second factor (aal2), who holds the permission (L1). '
  'Each block adds `or has_logistics_permission(...)` next to is_logistics(); it is false for the principal.';

revoke all on function public.has_logistics_permission(text) from public, anon;
grant execute on function public.has_logistics_permission(text) to authenticated;

-- ---------------------------------------------------------------------------
-- logistics_recipients(perm): who a notice tied to a permission goes to: the
-- principal(s) and the active employees who hold it. For the triggers of the
-- other blocks (as their owner); no client and no role calls it.
-- ---------------------------------------------------------------------------
create function public.logistics_recipients(p_perm text)
returns setof uuid
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not exists (select 1 from public.logistics_permission_keys k where k.perm = p_perm) then
    raise exception 'unknown logistics permission: %', coalesce(p_perm, '(null)') using errcode = '22023';
  end if;
  return query
  select p.id from public.profiles p where p.role = 'logistics'
  union
  select s.user_id
  from public.logistics_staff s
  join public.profiles p on p.id = s.user_id and p.role = 'logistics_employee'
  join public.logistics_permissions lp on lp.user_id = s.user_id and lp.perm = p_perm
  where s.active;
end;
$$;

comment on function public.logistics_recipients(text) is
  'The principal(s) and the active employees with the permission (L1): the recipients of a Logística notice. '
  'Called by the notification triggers; not granted to any API role.';

revoke all on function public.logistics_recipients(text) from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- RPC: invite an employee. Only the principal. Returns the plain token once.
-- ---------------------------------------------------------------------------
create function public.create_logistics_employee_invitation(
  p_invitee_name text default null,
  p_valid_for_hours integer default 168
)
returns table (invitation_id uuid, token text, expires_at timestamptz)
language plpgsql
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_uid uuid := (select auth.uid());
  v_name text := nullif(btrim(p_invitee_name), '');
  v_token text;
  v_expires_at timestamptz;
  v_id uuid;
begin
  if v_uid is null then
    raise exception 'not authenticated' using errcode = '42501';
  end if;
  if not public.is_logistics() then
    raise exception 'only the principal of Logística invites employees' using errcode = '42501';
  end if;
  if p_valid_for_hours is null or p_valid_for_hours not between 1 and 720 then
    raise exception 'p_valid_for_hours must be between 1 and 720' using errcode = '22023';
  end if;
  if v_name is not null and char_length(v_name) > 200 then
    raise exception 'p_invitee_name is too long' using errcode = '22023';
  end if;

  -- 32 random bytes (256 bits) in base64url: 43 characters, no padding.
  v_token := translate(rtrim(encode(extensions.gen_random_bytes(32), 'base64'), '='), '+/', '-_');
  v_expires_at := now() + make_interval(hours => p_valid_for_hours);

  insert into public.invitations (
    company_id, kind, business_unit_ids, invitee_name, token_hash, expires_at, created_by
  )
  values (
    null, 'logistics_employee', '{}', v_name, public.invitation_token_hash(v_token), v_expires_at, v_uid
  )
  returning id into v_id;

  insert into public.audit_log (actor_id, action, table_name, record_id, new_data)
  values (v_uid, 'insert', 'invitations', v_id,
          jsonb_build_object('id', v_id, 'kind', 'logistics_employee', 'invitee_name', v_name,
                             'expires_at', v_expires_at));

  return query select v_id, v_token, v_expires_at;
end;
$$;

revoke all on function public.create_logistics_employee_invitation(text, integer) from public, anon;
grant execute on function public.create_logistics_employee_invitation(text, integer) to authenticated;

-- ---------------------------------------------------------------------------
-- RPC: revoke a pending employee link. Only the principal.
-- ---------------------------------------------------------------------------
create function public.revoke_logistics_employee_invitation(p_invitation_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_invitation public.invitations%rowtype;
begin
  if v_uid is null then
    raise exception 'not authenticated' using errcode = '42501';
  end if;
  if not public.is_logistics() then
    raise exception 'only the principal of Logística revokes employee invitations' using errcode = '42501';
  end if;

  select * into v_invitation from public.invitations where id = p_invitation_id for update;
  if not found or v_invitation.kind <> 'logistics_employee' then
    raise exception 'invitation not found' using errcode = '42501';
  end if;
  if v_invitation.accepted_at is not null or v_invitation.revoked_at is not null then
    raise exception 'invitation is no longer pending' using errcode = '22023';
  end if;

  update public.invitations set revoked_at = now() where id = p_invitation_id;

  insert into public.audit_log (actor_id, action, table_name, record_id, old_data, new_data)
  values (v_uid, 'update', 'invitations', p_invitation_id,
          jsonb_build_object('id', p_invitation_id, 'revoked_at', null),
          jsonb_build_object('id', p_invitation_id, 'revoked_at', now()));
end;
$$;

revoke all on function public.revoke_logistics_employee_invitation(uuid) from public, anon;
grant execute on function public.revoke_logistics_employee_invitation(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- invitation_preview: Same as 20261206000400_invitation_preview_internal_unit.sql,
-- except a `logistics_employee` link (no company, no units) answers with the
-- inviter and invitee names and the expiry, and is dead when the inviter no
-- longer holds the principal role. Same signature, row type and grants.
-- ---------------------------------------------------------------------------
create or replace function public.invitation_preview(p_token text)
returns table (
  kind public.invitation_kind,
  company_legal_name text,
  business_unit_names text[],
  inviter_name text,
  invitee_name text,
  expires_at timestamptz,
  invitee_phone text
)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_hash bytea := public.invitation_token_hash(p_token);
  v_invitation public.invitations%rowtype;
  v_company public.companies%rowtype;
  v_names text[];
begin
  if v_hash is not null then
    select * into v_invitation from public.invitations i where i.token_hash = v_hash;
  end if;
  if v_invitation.id is null
     or v_invitation.accepted_at is not null
     or v_invitation.revoked_at is not null
     or v_invitation.expires_at <= now() then
    raise exception 'invalid or expired invitation' using errcode = '22023';
  end if;

  if v_invitation.kind = 'logistics_employee' then
    if not exists (
      select 1 from public.profiles p where p.id = v_invitation.created_by and p.role = 'logistics'
    ) then
      raise exception 'invalid or expired invitation' using errcode = '22023';
    end if;
    return query
    select v_invitation.kind,
           null::text,
           '{}'::text[],
           (select p.full_name from public.profiles p where p.id = v_invitation.created_by),
           v_invitation.invitee_name,
           v_invitation.expires_at,
           null::text;
    return;
  end if;

  select * into v_company from public.companies c where c.id = v_invitation.company_id;
  if v_company.archived_at is not null then
    raise exception 'invalid or expired invitation' using errcode = '22023';
  end if;

  -- The link is dead when none of its units is active, internal or not; the
  -- names are only those of the units the company registered.
  if not exists (
    select 1 from public.business_units b
    where b.id = any (v_invitation.business_unit_ids) and b.archived_at is null
  ) then
    raise exception 'invalid or expired invitation' using errcode = '22023';
  end if;
  select coalesce(array_agg(b.name order by b.name), '{}'::text[]) into v_names
  from public.business_units b
  where b.id = any (v_invitation.business_unit_ids) and b.archived_at is null and not b.is_default;

  if v_invitation.kind = 'operator_access_reset' and not exists (
    select 1 from public.operators o
    join public.profiles p on p.id = o.profile_id and p.role = 'operator' and p.company_id = o.company_id
    where o.id = v_invitation.operator_id and o.archived_at is null
  ) then
    raise exception 'invalid or expired invitation' using errcode = '22023';
  end if;
  if v_invitation.kind = 'operator' and v_invitation.operator_id is not null and not exists (
    select 1 from public.operators o
    where o.id = v_invitation.operator_id and o.profile_id is null and o.archived_at is null
      and o.business_unit_id = v_invitation.business_unit_ids[1]
  ) then
    raise exception 'invalid or expired invitation' using errcode = '22023';
  end if;

  return query
  select v_invitation.kind,
         v_company.legal_name,
         v_names,
         (select p.full_name from public.profiles p where p.id = v_invitation.created_by),
         v_invitation.invitee_name,
         v_invitation.expires_at,
         case when v_invitation.kind = 'operator' then v_invitation.invitee_phone end;
end;
$$;

revoke all on function public.invitation_preview(text) from public;
grant execute on function public.invitation_preview(text) to anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- RPC: the signed-in employee account joins the team through a link. The
-- caller signed up with the employee role and confirmed their email; the
-- second factor is enrolled afterwards (it is what every permission asks
-- for). The account starts without permissions. Lock order: invitation, then
-- profile.
-- ---------------------------------------------------------------------------
create function public.accept_logistics_employee_invitation(p_token text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_profile public.profiles%rowtype;
  v_email_confirmed_at timestamptz;
  v_hash bytea := public.invitation_token_hash(p_token);
  v_invitation public.invitations%rowtype;
begin
  if v_uid is null then
    raise exception 'not authenticated' using errcode = '42501';
  end if;

  -- The caller is checked before the token is looked up: a wrong account
  -- learns nothing about the link.
  select * into v_profile from public.profiles where id = v_uid;
  if not found or v_profile.role <> 'logistics_employee' then
    raise exception 'only logistics employee accounts can accept this invitation' using errcode = '42501';
  end if;
  select u.email_confirmed_at into v_email_confirmed_at from auth.users u where u.id = v_uid;
  if v_email_confirmed_at is null then
    raise exception 'email not confirmed' using errcode = '42501';
  end if;

  if v_hash is not null then
    select * into v_invitation from public.invitations where token_hash = v_hash for update;
  end if;
  -- Same error for unknown, malformed, used, revoked and expired tokens, and
  -- for one whose inviter is no longer the principal.
  if v_invitation.id is null
     or v_invitation.kind <> 'logistics_employee'
     or v_invitation.accepted_at is not null
     or v_invitation.revoked_at is not null
     or v_invitation.expires_at <= now()
     or not exists (
       select 1 from public.profiles p where p.id = v_invitation.created_by and p.role = 'logistics'
     ) then
    raise exception 'invalid or expired invitation' using errcode = '22023';
  end if;

  perform 1 from public.profiles where id = v_uid for update;
  if exists (select 1 from public.logistics_staff s where s.user_id = v_uid) then
    raise exception 'account already belongs to the team' using errcode = '42501';
  end if;

  insert into public.logistics_staff (user_id, invited_by, invitation_id)
  values (v_uid, v_invitation.created_by, v_invitation.id);

  update public.invitations
  set accepted_at = now(), accepted_by = v_uid
  where id = v_invitation.id;

  insert into public.audit_log (actor_id, action, table_name, record_id, new_data)
  values (v_uid, 'insert', 'logistics_staff', v_uid,
          jsonb_build_object('user_id', v_uid, 'invited_by', v_invitation.created_by,
                             'invitation_id', v_invitation.id));

  return v_uid;
end;
$$;

revoke all on function public.accept_logistics_employee_invitation(text) from public, anon;
grant execute on function public.accept_logistics_employee_invitation(text) to authenticated;

-- ---------------------------------------------------------------------------
-- RPC: the permissions of an employee, as the full set they should have.
-- Only the principal; the employee must be active; every key must exist.
-- ---------------------------------------------------------------------------
create function public.set_logistics_employee_permissions(p_user_id uuid, p_perms text[])
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_staff public.logistics_staff%rowtype;
  v_new text[];
  v_old text[];
begin
  if v_uid is null then
    raise exception 'not authenticated' using errcode = '42501';
  end if;
  if not public.is_logistics() then
    raise exception 'only the principal of Logística administers the team' using errcode = '42501';
  end if;
  if p_perms is null then
    raise exception 'p_perms is required' using errcode = '22023';
  end if;

  select * into v_staff from public.logistics_staff where user_id = p_user_id for update;
  if not found then
    raise exception 'employee not found' using errcode = 'P0002';
  end if;
  if not v_staff.active then
    raise exception 'employee is not active' using errcode = '55000', detail = 'logistics_employee_inactive';
  end if;

  select coalesce(array_agg(distinct x order by x), '{}') into v_new from unnest(p_perms) x where x is not null;
  if exists (
    select 1 from unnest(v_new) x
    where not exists (select 1 from public.logistics_permission_keys k where k.perm = x)
  ) then
    raise exception 'unknown logistics permission' using errcode = '22023';
  end if;

  select coalesce(array_agg(perm order by perm), '{}') into v_old
  from public.logistics_permissions where user_id = p_user_id;

  delete from public.logistics_permissions where user_id = p_user_id and perm <> all (v_new);
  insert into public.logistics_permissions (user_id, perm, granted_by)
  select p_user_id, x, v_uid from unnest(v_new) x
  on conflict (user_id, perm) do nothing;
  update public.logistics_staff set updated_at = now() where user_id = p_user_id;

  insert into public.audit_log (actor_id, action, table_name, record_id, old_data, new_data)
  values (v_uid, 'update', 'logistics_permissions', p_user_id,
          jsonb_build_object('user_id', p_user_id, 'permissions', to_jsonb(v_old)),
          jsonb_build_object('user_id', p_user_id, 'permissions', to_jsonb(v_new)));
end;
$$;

revoke all on function public.set_logistics_employee_permissions(uuid, text[]) from public, anon;
grant execute on function public.set_logistics_employee_permissions(uuid, text[]) to authenticated;

-- ---------------------------------------------------------------------------
-- RPC: the limits of an employee: how far they may move the carrier rate and
-- their own minimum margin (null: the global one, L5). Only the principal.
-- ---------------------------------------------------------------------------
create function public.set_logistics_employee_limits(
  p_user_id uuid,
  p_rate_change_limit_cents bigint,
  p_min_margin_cents bigint default null
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_staff public.logistics_staff%rowtype;
begin
  if v_uid is null then
    raise exception 'not authenticated' using errcode = '42501';
  end if;
  if not public.is_logistics() then
    raise exception 'only the principal of Logística administers the team' using errcode = '42501';
  end if;
  if p_rate_change_limit_cents is null or p_rate_change_limit_cents < 0 then
    raise exception 'p_rate_change_limit_cents must be zero or more' using errcode = '22023';
  end if;
  if p_min_margin_cents is not null and p_min_margin_cents < 0 then
    raise exception 'p_min_margin_cents must be zero or more' using errcode = '22023';
  end if;

  select * into v_staff from public.logistics_staff where user_id = p_user_id for update;
  if not found then
    raise exception 'employee not found' using errcode = 'P0002';
  end if;
  if not v_staff.active then
    raise exception 'employee is not active' using errcode = '55000', detail = 'logistics_employee_inactive';
  end if;

  update public.logistics_staff
  set rate_change_limit_cents = p_rate_change_limit_cents,
      min_margin_cents = p_min_margin_cents,
      updated_at = now()
  where user_id = p_user_id;

  insert into public.audit_log (actor_id, action, table_name, record_id, old_data, new_data)
  values (v_uid, 'update', 'logistics_staff', p_user_id,
          jsonb_build_object('user_id', p_user_id, 'rate_change_limit_cents', v_staff.rate_change_limit_cents,
                             'min_margin_cents', v_staff.min_margin_cents),
          jsonb_build_object('user_id', p_user_id, 'rate_change_limit_cents', p_rate_change_limit_cents,
                             'min_margin_cents', p_min_margin_cents));
end;
$$;

revoke all on function public.set_logistics_employee_limits(uuid, bigint, bigint) from public, anon;
grant execute on function public.set_logistics_employee_limits(uuid, bigint, bigint) to authenticated;

-- ---------------------------------------------------------------------------
-- RPC: deactivate an employee. One transaction: takes every permission, marks
-- them inactive and ends their sessions (the effect of
-- revoke_user_sessions_service), so they lose access at once: the database
-- already refuses an access token that is still valid, because
-- has_logistics_permission reads the active flag live. Only the principal.
-- Repeating it changes nothing.
-- ---------------------------------------------------------------------------
create function public.deactivate_logistics_employee(p_user_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_staff public.logistics_staff%rowtype;
  v_old text[];
begin
  if v_uid is null then
    raise exception 'not authenticated' using errcode = '42501';
  end if;
  if not public.is_logistics() then
    raise exception 'only the principal of Logística administers the team' using errcode = '42501';
  end if;

  select * into v_staff from public.logistics_staff where user_id = p_user_id for update;
  if not found then
    raise exception 'employee not found' using errcode = 'P0002';
  end if;
  if not v_staff.active then
    return;
  end if;

  select coalesce(array_agg(perm order by perm), '{}') into v_old
  from public.logistics_permissions where user_id = p_user_id;

  delete from public.logistics_permissions where user_id = p_user_id;
  update public.logistics_staff
  set active = false, deactivated_at = now(), deactivated_by = v_uid, updated_at = now()
  where user_id = p_user_id;

  delete from auth.refresh_tokens where user_id = p_user_id::text;
  delete from auth.sessions where user_id = p_user_id;

  insert into public.audit_log (actor_id, action, table_name, record_id, old_data, new_data)
  values (v_uid, 'update', 'logistics_staff', p_user_id,
          jsonb_build_object('user_id', p_user_id, 'active', true, 'permissions', to_jsonb(v_old)),
          jsonb_build_object('user_id', p_user_id, 'active', false, 'permissions', '[]'::jsonb));
end;
$$;

revoke all on function public.deactivate_logistics_employee(uuid) from public, anon;
grant execute on function public.deactivate_logistics_employee(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- RPC: bring a deactivated employee back, without permissions (the principal
-- grants them again). One account per employee, so this is the way back. Only
-- the principal. Repeating it changes nothing.
-- ---------------------------------------------------------------------------
create function public.reactivate_logistics_employee(p_user_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_staff public.logistics_staff%rowtype;
begin
  if v_uid is null then
    raise exception 'not authenticated' using errcode = '42501';
  end if;
  if not public.is_logistics() then
    raise exception 'only the principal of Logística administers the team' using errcode = '42501';
  end if;

  select * into v_staff from public.logistics_staff where user_id = p_user_id for update;
  if not found then
    raise exception 'employee not found' using errcode = 'P0002';
  end if;
  if v_staff.active then
    return;
  end if;

  update public.logistics_staff
  set active = true, deactivated_at = null, deactivated_by = null, updated_at = now()
  where user_id = p_user_id;

  insert into public.audit_log (actor_id, action, table_name, record_id, old_data, new_data)
  values (v_uid, 'update', 'logistics_staff', p_user_id,
          jsonb_build_object('user_id', p_user_id, 'active', false),
          jsonb_build_object('user_id', p_user_id, 'active', true));
end;
$$;

revoke all on function public.reactivate_logistics_employee(uuid) from public, anon;
grant execute on function public.reactivate_logistics_employee(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- RPC: the team with names and contact (profiles and auth are not readable by
-- the principal otherwise). Only the principal.
-- ---------------------------------------------------------------------------
create function public.logistics_team()
returns table (
  user_id uuid,
  full_name text,
  email text,
  phone text,
  active boolean,
  rate_change_limit_cents bigint,
  min_margin_cents bigint,
  permissions text[],
  created_at timestamptz,
  deactivated_at timestamptz
)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
begin
  if (select auth.uid()) is null then
    raise exception 'not authenticated' using errcode = '42501';
  end if;
  if not public.is_logistics() then
    raise exception 'only the principal of Logística reads the team' using errcode = '42501';
  end if;
  return query
  select s.user_id,
         p.full_name,
         u.email::text,
         p.phone,
         s.active,
         s.rate_change_limit_cents,
         s.min_margin_cents,
         coalesce((select array_agg(lp.perm order by lp.perm) from public.logistics_permissions lp
                   where lp.user_id = s.user_id), '{}'::text[]),
         s.created_at,
         s.deactivated_at
  from public.logistics_staff s
  join public.profiles p on p.id = s.user_id
  left join auth.users u on u.id = s.user_id
  order by s.active desc, p.full_name nulls last, s.created_at;
end;
$$;

revoke all on function public.logistics_team() from public, anon;
grant execute on function public.logistics_team() to authenticated;
