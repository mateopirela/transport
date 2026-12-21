-- Client company control transfer (primary admin recovery / transfer).
--
-- Independent of the previous administrator's email: a legal representative
-- submits identity and representation documents, and only a platform admin
-- can verify and approve. Approval keeps the company, its documents and its
-- trips untouched, swaps the primary admin and kills the old admin's sessions.
--
-- Assumes the tables created by 20270101000000_client_team.sql:
--   public.client_members (company_id, user_id, role, status, permissions text[])
--   public.client_activity (company_id, actor_id, event_type, metadata jsonb)
-- and the existing public.companies / public.profiles (role = 'admin').

-- ---------------------------------------------------------------------------
-- Status type
-- ---------------------------------------------------------------------------

do $$
begin
  if not exists (
    select 1 from pg_type t
    join pg_namespace n on n.oid = t.typnamespace
    where t.typname = 'company_control_transfer_status' and n.nspname = 'public'
  ) then
    create type public.company_control_transfer_status as enum (
      'pending',
      'verified',
      'approved',
      'rejected'
    );
  end if;
end
$$;

-- ---------------------------------------------------------------------------
-- Requests table
-- ---------------------------------------------------------------------------

create table public.company_control_transfer_requests (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies (id),
  -- Auth user that will become primary admin if the request is approved.
  proposed_user_id uuid not null references auth.users (id),
  legal_rep_name text not null,
  legal_rep_email text not null,
  -- Private storage object paths (identity document and power of attorney).
  identity_document_path text not null,
  power_of_attorney_path text not null,
  notes text,
  status public.company_control_transfer_status not null default 'pending',
  verified_by uuid references auth.users (id),
  verified_at timestamptz,
  verification_notes text,
  decided_by uuid references auth.users (id),
  decided_at timestamptz,
  rejection_reason text,
  previous_admin_ids uuid[] not null default '{}',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint cctr_legal_rep_name_not_blank check (length(btrim(legal_rep_name)) between 2 and 200),
  constraint cctr_legal_rep_email_format check (legal_rep_email ~* '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
  constraint cctr_identity_path_not_blank check (length(btrim(identity_document_path)) > 0),
  constraint cctr_poa_path_not_blank check (length(btrim(power_of_attorney_path)) > 0),
  constraint cctr_notes_length check (notes is null or length(notes) <= 2000),
  constraint cctr_rejection_reason_required check (
    status <> 'rejected' or length(btrim(coalesce(rejection_reason, ''))) > 0
  ),
  constraint cctr_verified_fields check (
    status = 'pending' or status = 'rejected' or (verified_by is not null and verified_at is not null)
  ),
  constraint cctr_decided_fields check (
    status not in ('approved', 'rejected') or (decided_by is not null and decided_at is not null)
  )
);

-- Only one open request per company at a time.
create unique index company_control_transfer_open_uq
  on public.company_control_transfer_requests (company_id)
  where status in ('pending', 'verified');

create index company_control_transfer_status_idx
  on public.company_control_transfer_requests (status, created_at);

create index company_control_transfer_proposed_user_idx
  on public.company_control_transfer_requests (proposed_user_id);

-- ---------------------------------------------------------------------------
-- Audit trail (append-only, admin readable)
-- ---------------------------------------------------------------------------

create table public.company_control_transfer_audit (
  id uuid primary key default gen_random_uuid(),
  request_id uuid not null references public.company_control_transfer_requests (id),
  company_id uuid not null references public.companies (id),
  actor_id uuid references auth.users (id),
  action text not null check (action in ('requested', 'verified', 'approved', 'rejected')),
  from_status public.company_control_transfer_status,
  to_status public.company_control_transfer_status not null,
  details jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index company_control_transfer_audit_request_idx
  on public.company_control_transfer_audit (request_id, created_at);

-- ---------------------------------------------------------------------------
-- Helpers
-- ---------------------------------------------------------------------------

create or replace function public.ct_is_platform_admin()
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select exists (
    select 1
    from public.profiles p
    where p.id = auth.uid()
      and p.role = 'admin'
  );
$$;

revoke all on function public.ct_is_platform_admin() from public;
grant execute on function public.ct_is_platform_admin() to authenticated;

-- ---------------------------------------------------------------------------
-- RLS: reads only; all writes go through RPCs
-- ---------------------------------------------------------------------------

alter table public.company_control_transfer_requests enable row level security;
alter table public.company_control_transfer_audit enable row level security;

revoke all on public.company_control_transfer_requests from anon, authenticated;
revoke all on public.company_control_transfer_audit from anon, authenticated;
grant select on public.company_control_transfer_requests to authenticated;
grant select on public.company_control_transfer_audit to authenticated;

create policy company_control_transfer_requests_select_admin
  on public.company_control_transfer_requests
  for select
  to authenticated
  using (public.ct_is_platform_admin());

create policy company_control_transfer_requests_select_requester
  on public.company_control_transfer_requests
  for select
  to authenticated
  using (proposed_user_id = auth.uid());

create policy company_control_transfer_audit_select_admin
  on public.company_control_transfer_audit
  for select
  to authenticated
  using (public.ct_is_platform_admin());

-- ---------------------------------------------------------------------------
-- RPC: request (service role only; called by the public recovery server action
-- after it created or identified the legal representative's own account, so
-- it does not depend on the previous administrator's email or session)
-- ---------------------------------------------------------------------------

create or replace function public.request_company_control_transfer(
  p_company_id uuid,
  p_proposed_user_id uuid,
  p_legal_rep_name text,
  p_legal_rep_email text,
  p_identity_document_path text,
  p_power_of_attorney_path text,
  p_notes text default null
)
returns uuid
language plpgsql
security definer
set search_path = public, auth, pg_temp
as $$
declare
  v_id uuid;
begin
  if not exists (select 1 from public.companies c where c.id = p_company_id) then
    raise exception 'company_not_found' using errcode = 'P0002';
  end if;

  if not exists (select 1 from auth.users u where u.id = p_proposed_user_id) then
    raise exception 'proposed_user_not_found' using errcode = 'P0002';
  end if;

  if exists (
    select 1
    from public.company_control_transfer_requests r
    where r.company_id = p_company_id
      and r.status in ('pending', 'verified')
  ) then
    raise exception 'transfer_request_already_open' using errcode = '23505';
  end if;

  insert into public.company_control_transfer_requests (
    company_id,
    proposed_user_id,
    legal_rep_name,
    legal_rep_email,
    identity_document_path,
    power_of_attorney_path,
    notes
  )
  values (
    p_company_id,
    p_proposed_user_id,
    btrim(p_legal_rep_name),
    btrim(p_legal_rep_email),
    btrim(p_identity_document_path),
    btrim(p_power_of_attorney_path),
    nullif(btrim(coalesce(p_notes, '')), '')
  )
  returning id into v_id;

  insert into public.company_control_transfer_audit (
    request_id, company_id, actor_id, action, from_status, to_status, details
  )
  values (
    v_id, p_company_id, p_proposed_user_id, 'requested', null, 'pending',
    jsonb_build_object('legal_rep_email', btrim(p_legal_rep_email))
  );

  return v_id;
end;
$$;

revoke all on function public.request_company_control_transfer(uuid, uuid, text, text, text, text, text) from public, anon, authenticated;
grant execute on function public.request_company_control_transfer(uuid, uuid, text, text, text, text, text) to service_role;

-- ---------------------------------------------------------------------------
-- RPC: verify (platform admin): documents reviewed, pending -> verified
-- ---------------------------------------------------------------------------

create or replace function public.verify_company_control_transfer(
  p_request_id uuid,
  p_notes text default null
)
returns void
language plpgsql
security definer
set search_path = public, auth, pg_temp
as $$
declare
  v_req public.company_control_transfer_requests%rowtype;
begin
  if auth.uid() is null or not public.ct_is_platform_admin() then
    raise exception 'forbidden' using errcode = '42501';
  end if;

  select * into v_req
  from public.company_control_transfer_requests
  where id = p_request_id
  for update;

  if not found then
    raise exception 'transfer_request_not_found' using errcode = 'P0002';
  end if;

  if v_req.status <> 'pending' then
    raise exception 'transfer_request_invalid_state' using errcode = '22023';
  end if;

  update public.company_control_transfer_requests
  set status = 'verified',
      verified_by = auth.uid(),
      verified_at = now(),
      verification_notes = nullif(btrim(coalesce(p_notes, '')), ''),
      updated_at = now()
  where id = p_request_id;

  insert into public.company_control_transfer_audit (
    request_id, company_id, actor_id, action, from_status, to_status, details
  )
  values (
    p_request_id, v_req.company_id, auth.uid(), 'verified', 'pending', 'verified',
    jsonb_build_object('notes', nullif(btrim(coalesce(p_notes, '')), ''))
  );
end;
$$;

revoke all on function public.verify_company_control_transfer(uuid, text) from public, anon;
grant execute on function public.verify_company_control_transfer(uuid, text) to authenticated;

-- ---------------------------------------------------------------------------
-- RPC: reject (platform admin): pending or verified -> rejected
-- ---------------------------------------------------------------------------

create or replace function public.reject_company_control_transfer(
  p_request_id uuid,
  p_reason text
)
returns void
language plpgsql
security definer
set search_path = public, auth, pg_temp
as $$
declare
  v_req public.company_control_transfer_requests%rowtype;
begin
  if auth.uid() is null or not public.ct_is_platform_admin() then
    raise exception 'forbidden' using errcode = '42501';
  end if;

  if length(btrim(coalesce(p_reason, ''))) = 0 then
    raise exception 'rejection_reason_required' using errcode = '22023';
  end if;

  select * into v_req
  from public.company_control_transfer_requests
  where id = p_request_id
  for update;

  if not found then
    raise exception 'transfer_request_not_found' using errcode = 'P0002';
  end if;

  if v_req.status not in ('pending', 'verified') then
    raise exception 'transfer_request_invalid_state' using errcode = '22023';
  end if;

  update public.company_control_transfer_requests
  set status = 'rejected',
      rejection_reason = btrim(p_reason),
      decided_by = auth.uid(),
      decided_at = now(),
      updated_at = now()
  where id = p_request_id;

  insert into public.company_control_transfer_audit (
    request_id, company_id, actor_id, action, from_status, to_status, details
  )
  values (
    p_request_id, v_req.company_id, auth.uid(), 'rejected', v_req.status, 'rejected',
    jsonb_build_object('reason', btrim(p_reason))
  );
end;
$$;

revoke all on function public.reject_company_control_transfer(uuid, text) from public, anon;
grant execute on function public.reject_company_control_transfer(uuid, text) to authenticated;

-- ---------------------------------------------------------------------------
-- RPC: approve (platform admin only): verified -> approved
-- Keeps the company, documents and trips. Replaces the primary admin and
-- invalidates the previous admins' sessions.
-- ---------------------------------------------------------------------------

create or replace function public.approve_company_control_transfer(
  p_request_id uuid
)
returns void
language plpgsql
security definer
set search_path = public, auth, pg_temp
as $$
declare
  v_req public.company_control_transfer_requests%rowtype;
  v_old_admins uuid[];
begin
  if auth.uid() is null or not public.ct_is_platform_admin() then
    raise exception 'forbidden' using errcode = '42501';
  end if;

  select * into v_req
  from public.company_control_transfer_requests
  where id = p_request_id
  for update;

  if not found then
    raise exception 'transfer_request_not_found' using errcode = 'P0002';
  end if;

  if v_req.status <> 'verified' then
    raise exception 'transfer_request_invalid_state' using errcode = '22023';
  end if;

  if v_req.proposed_user_id = auth.uid() then
    raise exception 'approver_cannot_be_proposed_user' using errcode = '42501';
  end if;

  -- Active admins other than the proposed user are the "previous" admins.
  select coalesce(array_agg(m.user_id), '{}')
  into v_old_admins
  from public.client_members m
  where m.company_id = v_req.company_id
    and m.role = 'admin'
    and m.status = 'active'
    and m.user_id <> v_req.proposed_user_id;

  -- Deactivate previous admins (membership rows are kept for history).
  update public.client_members
  set status = 'deactivated'
  where company_id = v_req.company_id
    and user_id = any (v_old_admins);

  -- Make the legal representative the primary admin with full access.
  insert into public.client_members (company_id, user_id, role, status, permissions)
  values (
    v_req.company_id,
    v_req.proposed_user_id,
    'admin',
    'active',
    array['publish_loads', 'accept_quotes', 'review_trips', 'view_payments', 'manage_team']
  )
  on conflict (company_id, user_id) do update
    set role = 'admin',
        status = 'active',
        permissions = excluded.permissions;

  -- Invalidate sessions of the previous admins.
  if coalesce(array_length(v_old_admins, 1), 0) > 0 then
    delete from auth.refresh_tokens
    where user_id = any (array(select x::text from unnest(v_old_admins) as x));

    delete from auth.sessions
    where user_id = any (v_old_admins);
  end if;

  update public.company_control_transfer_requests
  set status = 'approved',
      decided_by = auth.uid(),
      decided_at = now(),
      previous_admin_ids = v_old_admins,
      updated_at = now()
  where id = p_request_id;

  insert into public.company_control_transfer_audit (
    request_id, company_id, actor_id, action, from_status, to_status, details
  )
  values (
    p_request_id, v_req.company_id, auth.uid(), 'approved', 'verified', 'approved',
    jsonb_build_object(
      'new_admin_id', v_req.proposed_user_id,
      'previous_admin_ids', to_jsonb(v_old_admins)
    )
  );

  insert into public.client_activity (company_id, actor_id, event_type, metadata)
  values (
    v_req.company_id,
    auth.uid(),
    'control_transferred',
    jsonb_build_object(
      'request_id', p_request_id,
      'new_admin_id', v_req.proposed_user_id,
      'previous_admin_ids', to_jsonb(v_old_admins)
    )
  );
end;
$$;

revoke all on function public.approve_company_control_transfer(uuid) from public, anon;
grant execute on function public.approve_company_control_transfer(uuid) to authenticated;