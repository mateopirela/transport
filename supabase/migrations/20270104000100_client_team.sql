-- N8 · Equipo del cliente, base de datos (N-D8, docs/plan-ola-n.md).
--
-- Until now every `shipper` account of a client company could do everything.
-- From here on each one is a member of its company:
--   * the main administrator (is_principal; exactly one per company, whoever
--     registered it) can do everything, always. No RPC of this block removes,
--     limits or deactivates them. N9 (transferring the administration) moves
--     the flag; nothing else depends on who holds it.
--   * an employee holds permissions of a closed list (client_permission_keys)
--     and only while active.
--
-- How it is enforced, so that no path depends on a screen:
--   * auth_company_id(), auth_shipper_company_id() and is_company_approved()
--     answer nothing for a deactivated employee. Every policy and RPC of a
--     client goes through one of them, so access ends with the transaction
--     that deactivates, also for an access token that has not expired.
--   * client_allows(perm) / auth_client_company_id(perms): what one permission
--     opens. Tables get a RESTRICTIVE policy (it only narrows, and only for
--     the `shipper` role); the RPCs that authorize with
--     auth_shipper_company_id() ask for the permission instead (section 5).
--   * Notices: an employee gets, reads and is sent only those of what they may
--     see (client_notice_reaches).
--
-- Existing accounts keep what they had: the first account of each client
-- company becomes its main administrator and any other one gets every
-- permission of today's screens (section 2).
--
-- Clients only read these tables; every write is an RPC, recorded in audit_log.

-- ---------------------------------------------------------------------------
-- 1. Tables
-- ---------------------------------------------------------------------------
create table public.client_permission_keys (
  perm text primary key
    constraint client_permission_keys_format check (perm ~ '^[a-z]+(\.[a-z_]+)$'),
  -- The permission this one needs (acting on what one cannot see makes no
  -- sense); the RPCs add it on their own.
  requires text references public.client_permission_keys (perm),
  description text not null
);

comment on table public.client_permission_keys is
  'Every permission the main administrator of a client company can give an employee (N8). '
  'packages/shared/src/client-permissions.ts holds the same list.';

insert into public.client_permission_keys (perm, requires, description) values
  ('loads.view', null, 'See the loads, their state and their quotes'),
  ('loads.send', 'loads.view', 'Create, edit and cancel loads, send them to Logística and share them'),
  ('quotes.respond', 'loads.view', 'Accept or reject a quote'),
  ('trips.view', null, 'See trips, map, evidence, documents, incidents and chat'),
  ('trips.manage', 'trips.view', 'Confirm deliveries, cancel, report incidents, upload documents, write in the chat, share the tracking'),
  ('payments.view', null, 'See Cartera: balances, payments and invoices'),
  ('company.manage', null, 'See and update the company data and documents'),
  ('team.manage', null, 'Invite employees, choose their permissions and deactivate them');

create table public.client_members (
  user_id uuid primary key references public.profiles (id) on delete cascade,
  company_id uuid not null references public.companies (id) on delete cascade,
  is_principal boolean not null default false,
  active boolean not null default true,
  invited_by uuid references auth.users (id) on delete set null,
  invitation_id uuid references public.invitations (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deactivated_at timestamptz,
  deactivated_by uuid references auth.users (id) on delete set null,
  constraint client_members_active_matches check (active = (deactivated_at is null)),
  -- The main administrator can never be left out of the company.
  constraint client_members_principal_active check (active or not is_principal)
);

comment on table public.client_members is
  'The accounts of a client company: its main administrator and its employees (N8). Written only by the '
  'RPCs of the team and by client_members_sync.';

create index client_members_company_idx on public.client_members (company_id);
create unique index client_members_one_principal_idx on public.client_members (company_id) where is_principal;

create table public.client_permissions (
  user_id uuid not null references public.client_members (user_id) on delete cascade,
  perm text not null references public.client_permission_keys (perm),
  granted_by uuid references auth.users (id) on delete set null,
  granted_at timestamptz not null default now(),
  primary key (user_id, perm)
);

comment on table public.client_permissions is
  'What each employee of a client company may do, one row per key (N8). The main administrator has no rows: '
  'they can do everything.';

-- ---------------------------------------------------------------------------
-- 2. Who is a member. The company's first account is its main administrator.
--    An account that reaches a company by any other way than an invitation
--    joins without permissions, never with more than it was given.
-- ---------------------------------------------------------------------------
create function public.client_members_sync()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  delete from public.client_members m
  where m.user_id = new.id
    and (new.role <> 'shipper' or m.company_id is distinct from new.company_id);

  if new.role = 'shipper' and new.company_id is not null then
    -- Two accounts entering the same company at once: one waits for the other,
    -- so only one is first.
    perform 1 from public.companies c where c.id = new.company_id for update;
    insert into public.client_members (user_id, company_id, is_principal)
    values (
      new.id, new.company_id,
      not exists (select 1 from public.client_members m where m.company_id = new.company_id)
    )
    on conflict (user_id) do nothing;
  end if;
  return null;
end;
$$;

revoke all on function public.client_members_sync() from public, anon, authenticated, service_role;

insert into public.client_members (user_id, company_id, is_principal, created_at)
select p.id, p.company_id,
       row_number() over (
         partition by p.company_id
         order by (p.id = c.created_by) desc nulls last, p.created_at, p.id
       ) = 1,
       p.created_at
from public.profiles p
join public.companies c on c.id = p.company_id
where p.role = 'shipper';

-- What every account of a client could do before this block.
insert into public.client_permissions (user_id, perm)
select m.user_id, k.perm
from public.client_members m
cross join public.client_permission_keys k
where not m.is_principal and k.perm <> 'team.manage';

create trigger client_members_sync
after insert or update of company_id, role on public.profiles
for each row execute function public.client_members_sync();

-- ---------------------------------------------------------------------------
-- 3. The helpers every policy and RPC of a client goes through
-- ---------------------------------------------------------------------------
-- Same as 20261015040644_identity.sql, except a deactivated employee of a
-- client has no company.
create or replace function public.auth_company_id()
returns uuid
language sql
stable
security definer
set search_path = ''
as $$
  select p.company_id
  from public.profiles p
  where p.id = (select auth.uid())
    and not exists (select 1 from public.client_members m where m.user_id = p.id and not m.active);
$$;

-- Same as before, except the caller is an active member.
create or replace function public.auth_shipper_company_id()
returns uuid
language sql
stable
security definer
set search_path = ''
as $$
  select c.id
  from public.profiles p
  join public.companies c on c.id = p.company_id
  join public.client_members m on m.user_id = p.id and m.company_id = c.id and m.active
  where p.id = (select auth.uid())
    and p.role = 'shipper'
    and c.type = 'shipper'
    and c.archived_at is null;
$$;

-- Same as before, except a deactivated employee of a client is not of an
-- approved company.
create or replace function public.is_company_approved()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.profiles p
    join public.companies c on c.id = p.company_id
    where p.id = (select auth.uid())
      and c.status = 'approved'
      and c.archived_at is null
      and not exists (select 1 from public.client_members m where m.user_id = p.id and not m.active)
  );
$$;

-- Whether an account of a client may do any of p_perms: the main administrator,
-- always; an employee, active and holding one. For SQL only.
create function public.client_user_holds(p_user_id uuid, variadic p_perms text[])
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.client_members m
    where m.user_id = p_user_id
      and m.active
      and (
        m.is_principal
        or exists (
          select 1 from public.client_permissions cp
          where cp.user_id = m.user_id and cp.perm = any (p_perms)
        )
      )
  );
$$;

revoke all on function public.client_user_holds(uuid, text[]) from public, anon, authenticated, service_role;

-- The company of the caller if they may do any of p_perms there; null for
-- everyone else (also carriers, Logística and admins).
create function public.auth_client_company_id(variadic p_perms text[])
returns uuid
language sql
stable
security definer
set search_path = ''
as $$
  select s.company_id
  from (select public.auth_shipper_company_id() as company_id) s
  where public.client_user_holds((select auth.uid()), variadic p_perms);
$$;

comment on function public.auth_client_company_id(text[]) is
  'The caller''s client company when they hold any of the permissions (N8), else null. In an RPC of a client '
  'it takes the place of auth_shipper_company_id().';

revoke all on function public.auth_client_company_id(text[]) from public, anon;
grant execute on function public.auth_client_company_id(text[]) to authenticated;

-- For the restrictive policies: true for every role but `shipper`.
create function public.client_allows(p_perm text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select public.auth_role() is distinct from 'shipper'
      or public.auth_client_company_id(p_perm) is not null;
$$;

revoke all on function public.client_allows(text) from public, anon;
grant execute on function public.client_allows(text) to authenticated;

-- The caller's company for its documents and data: as auth_company_id(), and a
-- client's account needs `company.manage`.
create function public.auth_managed_company_id()
returns uuid
language sql
stable
security definer
set search_path = ''
as $$
  select case when public.client_allows('company.manage') then public.auth_company_id() end;
$$;

revoke all on function public.auth_managed_company_id() from public, anon;
grant execute on function public.auth_managed_company_id() to authenticated;

-- ---------------------------------------------------------------------------
-- 4. RLS
-- ---------------------------------------------------------------------------
revoke all on table public.client_permission_keys, public.client_members, public.client_permissions
  from anon, authenticated;
grant select on table public.client_permission_keys, public.client_members, public.client_permissions
  to authenticated;

alter table public.client_permission_keys enable row level security;
alter table public.client_members enable row level security;
alter table public.client_permissions enable row level security;

create policy client_permission_keys_select
on public.client_permission_keys
for select
to authenticated
using ((select public.auth_shipper_company_id()) is not null or (select public.is_admin()));

-- Own row (a deactivated employee reads that they are), the whole team for
-- whoever administers it, and the admin (support, no write).
create policy client_members_select
on public.client_members
for select
to authenticated
using (
  user_id = (select auth.uid())
  or company_id = (select public.auth_client_company_id('team.manage'))
  or (select public.is_admin())
);

create policy client_permissions_select
on public.client_permissions
for select
to authenticated
using (exists (select 1 from public.client_members m where m.user_id = client_permissions.user_id));

-- What each permission opens. RESTRICTIVE: the existing policies stay as they
-- are and these only narrow them for the accounts of a client.
create policy loads_client_permission on public.loads
as restrictive for select to authenticated
using ((select public.client_allows('loads.view')));

create policy load_client_prices_client_permission on public.load_client_prices
as restrictive for select to authenticated
using ((select public.client_allows('loads.view')));

create policy negotiations_client_permission on public.negotiations
as restrictive for select to authenticated
using ((select public.client_allows('loads.view')));

create policy offers_client_permission on public.offers
as restrictive for select to authenticated
using ((select public.client_allows('loads.view')));

create policy trips_client_permission on public.trips
as restrictive for select to authenticated
using ((select public.client_allows('trips.view')));

create policy trip_stop_dwells_client_permission on public.trip_stop_dwells
as restrictive for select to authenticated
using ((select public.client_allows('trips.view')));

create policy document_shares_client_permission on public.document_shares
as restrictive for select to authenticated
using ((select public.client_allows('trips.view')));

create policy provider_approvals_client_permission on public.provider_approvals
as restrictive for select to authenticated
using ((select public.client_allows('loads.view')) or (select public.client_allows('trips.view')));

create policy provider_approval_events_client_permission on public.provider_approval_events
as restrictive for select to authenticated
using ((select public.client_allows('loads.view')) or (select public.client_allows('trips.view')));

-- The messages, their reads and the attachments follow the conversation.
create policy conversations_client_permission on public.conversations
as restrictive for select to authenticated
using (
  case when kind = 'negotiation'
    then (select public.client_allows('loads.view'))
    else (select public.client_allows('trips.view'))
  end
);

create policy share_links_client_permission on public.share_links
as restrictive for select to authenticated
using (
  case when trip_id is null
    then (select public.client_allows('loads.view'))
    else (select public.client_allows('trips.view'))
  end
);

create policy documents_client_permission on public.documents
as restrictive for select to authenticated
using ((select public.client_allows('company.manage')));

create policy companies_client_permission on public.companies
as restrictive for update to authenticated
using ((select public.client_allows('company.manage')));

-- Storage: see section 5 (one policy, one bucket: the existing ones change helper).

-- The invoices are Cartera's: read with payments.view alone, so the policy
-- cannot look at `trips` as the caller (who may not hold trips.view).
create function public.client_pays_trip(p_trip_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.trips t
    where t.id = p_trip_id
      and t.shipper_company_id = public.auth_client_company_id('payments.view')
  );
$$;

revoke all on function public.client_pays_trip(uuid) from public, anon;
grant execute on function public.client_pays_trip(uuid) to authenticated;

drop policy freight_invoices_select_shipper on public.freight_invoices;
create policy freight_invoices_select_shipper
on public.freight_invoices
for select
to authenticated
using (direction = 'fulmis_to_client' and public.client_pays_trip(trip_id));

-- ---------------------------------------------------------------------------
-- 5. The RPCs of a client ask for the permission of what they do.
--
-- Each one authorizes the client with auth_shipper_company_id(); the only
-- change is which helper it calls, so the rest of the body stays exactly the
-- one in force (30 functions of 14 migrations, some of which another block of
-- wave N may touch). patch_function replaces the text and stops the migration
-- if it is not there the expected number of times. pgTAP 132 checks each RPC
-- with and without the permission.
-- ---------------------------------------------------------------------------
create function pg_temp.patch_function(p_function regprocedure, p_from text, p_to text, p_times integer)
returns void
language plpgsql
as $$
declare
  v_def text := pg_get_functiondef(p_function);
  v_times integer := (length(v_def) - length(replace(v_def, p_from, ''))) / length(p_from);
begin
  if v_times <> p_times then
    raise exception '% has % times "%", expected %', p_function, v_times, p_from, p_times;
  end if;
  execute replace(v_def, p_from, p_to);
end;
$$;

do $$
declare
  r record;
begin
  for r in
    select * from (values
      -- Cargas
      ('public.create_load(jsonb)', 1, '''loads.send'''),
      ('public.update_load(uuid,jsonb)', 1, '''loads.send'''),
      ('public.publish_load(uuid)', 1, '''loads.send'''),
      ('public.request_brokered_draft(uuid,bigint)', 1, '''loads.send'''),
      ('public.request_brokered_load(jsonb,bigint)', 1, '''loads.send'''),
      ('public.cancel_load(uuid,text)', 1, '''loads.send'''),
      ('public.load_negotiation_carriers(uuid)', 1, '''loads.view'''),
      ('public.load_offer_vehicles(uuid)', 1, '''loads.view'''),
      ('public.realtime_channel_allowed(text)', 1, '''loads.view'''),
      -- Cotizaciones
      ('public.approve_brokered_quote(uuid,bigint)', 1, '''quotes.respond'''),
      ('public.reject_brokered_quote(uuid,bigint,text)', 1, '''quotes.respond'''),
      ('public.lock_offer_for_response(uuid,text)', 1, '''quotes.respond'''),
      ('public.set_provider_status(uuid,public.provider_status,text)', 1, '''quotes.respond'', ''trips.manage'''),
      -- Viajes
      ('public.can_see_trip(uuid)', 1, '''trips.view'''),
      ('public.shipper_trip_parties(uuid[])', 1, '''trips.view'''),
      ('public.trip_estimated_end(uuid)', 2, '''trips.view'''),
      ('public.trip_point_locations(uuid)', 1, '''trips.view'''),
      ('public.trip_shared_documents(uuid)', 2, '''trips.view'''),
      ('public.trip_document_readable(uuid,public.trip_document_kind,uuid)', 1, '''trips.view'''),
      ('public.trip_document_object_readable(text,text)', 1, '''trips.view'''),
      ('public.cancel_trip(uuid,public.trip_cancellation_reason,text)', 3, '''trips.manage'''),
      ('public.confirm_delivery(uuid,text,uuid)', 1, '''trips.manage'''),
      ('public.report_incident(uuid,public.incident_kind,text,timestamptz,double precision,double precision,uuid)',
       2, '''trips.manage'''),
      ('public.add_trip_document(uuid,public.trip_document_kind,text,text)', 1, '''trips.manage'''),
      -- Cartera
      ('public.shipper_freight_ledger()', 1, '''payments.view'''),
      -- A load link needs loads.send and a tracking link trips.manage.
      ('public.create_share_link(public.share_link_kind,uuid,uuid,integer)', 2,
       'case p_kind when ''load_public'' then ''loads.send'' else ''trips.manage'' end')
    ) as v(fn, times, perms)
  loop
    perform pg_temp.patch_function(
      r.fn::regprocedure, 'public.auth_shipper_company_id()',
      format('public.auth_client_company_id(%s)', r.perms), r.times
    );
  end loop;

  -- The documents and data of the company.
  for r in
    select * from (values
      ('public.submit_document(uuid,public.document_owner_type,uuid,text,text,timestamptz)'),
      ('public.request_company_review()'),
      ('public.attach_csf_qr(uuid,text)'),
      ('public.attach_ine_qr(uuid,text)')
    ) as v(fn)
  loop
    perform pg_temp.patch_function(
      r.fn::regprocedure, 'public.auth_company_id()', 'public.auth_managed_company_id()', 1
    );
  end loop;
end;
$$;

-- The same change in the policies of Storage.
create function pg_temp.patch_storage_policy(p_policy name, p_from text, p_to text)
returns void
language plpgsql
set search_path = ''
as $$
declare
  v_using text;
  v_check text;
begin
  -- Without a search_path the expressions come back fully qualified.
  select pg_get_expr(p.polqual, p.polrelid), pg_get_expr(p.polwithcheck, p.polrelid) into v_using, v_check
  from pg_catalog.pg_policy p
  where p.polrelid = 'storage.objects'::regclass and p.polname = p_policy;
  if position(p_from in coalesce(v_using, v_check, '')) = 0 then
    raise exception 'policy % does not have "%"', p_policy, p_from;
  end if;
  execute format('alter policy %I on storage.objects', p_policy)
    || coalesce(' using (' || replace(v_using, p_from, p_to) || ')', '')
    || coalesce(' with check (' || replace(v_check, p_from, p_to) || ')', '');
end;
$$;

select pg_temp.patch_storage_policy('documents_bucket_select_own_company_or_admin',
  'public.auth_company_id()', 'public.auth_managed_company_id()');
select pg_temp.patch_storage_policy('documents_bucket_insert_own_company',
  'public.auth_company_id()', 'public.auth_managed_company_id()');
select pg_temp.patch_storage_policy('trip_documents_bucket_insert_shipper',
  'public.auth_shipper_company_id()', 'public.auth_client_company_id(''trips.manage'')');

-- Revoking a link needs what creating it did.
select pg_temp.patch_function(
  'public.revoke_share_link(uuid)',
  'where s.id = p_id and s.company_id = v_company_id',
  'where s.id = p_id and s.company_id = v_company_id
         and public.client_allows(case when s.trip_id is null then ''loads.send'' else ''trips.manage'' end)',
  1
);

-- The Edge Function that signs a shared document asks for one user.
select pg_temp.patch_function(
  'public.authorize_shared_document_view_service(uuid,uuid)',
  'and p.role = ''shipper''',
  'and p.role = ''shipper''
         and public.client_user_holds(p.id, ''trips.view'')',
  1
);

-- Taking part in a chat (writing, attaching) needs to act on the trip; reading
-- it, only to see it.
select pg_temp.patch_function(
  'public.is_conversation_participant(uuid)',
  'c.shipper_company_id = public.auth_shipper_company_id()',
  'c.shipper_company_id = public.auth_client_company_id(
          case c.kind when ''negotiation'' then ''quotes.respond'' else ''trips.manage'' end)',
  1
);

create function public.client_reads_conversation(p_conversation_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.conversations c
    where c.id = p_conversation_id
      and c.kind <> 'trip_internal'
      and (c.kind <> 'negotiation' or not public.load_brokered(c.load_id))
      and c.shipper_company_id = public.auth_client_company_id(
        case c.kind when 'negotiation' then 'loads.view' else 'trips.view' end)
  );
$$;

revoke all on function public.client_reads_conversation(uuid) from public, anon, authenticated, service_role;

select pg_temp.patch_function(
  'public.mark_conversation_read(uuid,uuid)',
  'if not public.is_conversation_participant(p_conversation_id) then',
  'if not (public.is_conversation_participant(p_conversation_id)
          or public.client_reads_conversation(p_conversation_id)) then',
  1
);
select pg_temp.patch_function(
  'public.trip_chat_supervised(uuid)',
  'and public.is_conversation_participant(p_conversation_id)',
  'and (public.is_conversation_participant(p_conversation_id)
         or public.client_reads_conversation(p_conversation_id))',
  1
);

-- client_loads: `loads.view` reads every load. `trips.view` alone reads the
-- loads that are already a trip (the trip shows its route), without prices.
select pg_temp.patch_function(
  'public.client_loads()',
  'where l.shipper_company_id = public.auth_shipper_company_id()',
  'where l.shipper_company_id = (select public.auth_client_company_id(''loads.view''))
     or (t.id is not null and l.shipper_company_id = (select public.auth_client_company_id(''trips.view'')))',
  1
);
select pg_temp.patch_function(
  'public.client_loads()',
  'case when l.brokered then p.client_price_cents else l.proposed_price_cents end,',
  'case
      when (select public.auth_client_company_id(''loads.view'', ''payments.view'')) is null then null
      when l.brokered then p.client_price_cents
      else l.proposed_price_cents
    end,',
  1
);
select pg_temp.patch_function(
  'public.client_loads()',
  'when not l.brokered then l.agreed_price_cents',
  'when (select public.auth_client_company_id(''loads.view'', ''payments.view'')) is null then null
      when not l.brokered then l.agreed_price_cents',
  1
);
select pg_temp.patch_function(
  'public.client_loads()',
  'l.brokered, p.status, p.target_price_cents, p.quoted_at, t.status',
  'l.brokered, p.status,
    case when (select public.auth_client_company_id(''loads.view'', ''payments.view'')) is not null
      then p.target_price_cents end,
    p.quoted_at, t.status',
  1
);

-- ---------------------------------------------------------------------------
-- 6. Notices: created, read and sent only to who may see what they are about
-- ---------------------------------------------------------------------------
-- The permission of each notice of a client; '' is any active member, null
-- only the main administrator (a type nobody has classified yet).
create function public.client_notice_perm(p_type public.notification_type, p_data jsonb)
returns text
language sql
immutable
set search_path = ''
as $$
  select case p_type::text
    when 'offer_received' then 'loads.view'
    when 'counter_offer_received' then 'loads.view'
    when 'offer_accepted' then 'loads.view'
    when 'brokered_load_quoted' then 'loads.view'
    when 'brokered_load_contracted' then 'loads.view'
    when 'trip_assigned' then 'trips.view'
    when 'trip_unassigned' then 'trips.view'
    when 'trip_status_changed' then 'trips.view'
    when 'trip_location_stale' then 'trips.view'
    when 'trip_confirmed_logistics' then 'trips.view'
    when 'incident_reported' then 'trips.view'
    when 'documents_shared' then 'trips.view'
    when 'provider_status_changed' then 'trips.view'
    when 'trip_document_added' then 'trips.view'
    when 'cargo_insurance_missing' then 'trips.view'
    -- Two kinds of chat, each with the permission of its conversation.
    when 'chat_message' then case when p_data ->> 'kind' = 'negotiation' then 'loads.view' else 'trips.view' end
    when 'freight_payment_received' then 'payments.view'
    when 'freight_overdue' then 'payments.view'
    when 'document_approved' then 'company.manage'
    when 'document_rejected' then 'company.manage'
    when 'document_expiring' then 'company.manage'
    when 'correction_requested' then 'company.manage'
    when 'company_approved' then ''
    when 'company_rejected' then ''
    else null
  end;
$$;

revoke all on function public.client_notice_perm(public.notification_type, jsonb) from public, anon, authenticated, service_role;

-- Whether the person may see what the notice is about; which notices a client
-- is told of at all is client_notice_allowed (N6). True for an account that is
-- not of a client company.
create function public.client_notice_reaches(p_user_id uuid, p_type public.notification_type, p_data jsonb)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select not exists (
    select 1
    from public.client_members m
    where m.user_id = p_user_id
      and not m.is_principal
      and (
        not m.active
        or public.client_notice_perm(p_type, p_data) is null
        or (public.client_notice_perm(p_type, p_data) <> ''
            and not public.client_user_holds(p_user_id, public.client_notice_perm(p_type, p_data)))
      )
  );
$$;

revoke all on function public.client_notice_reaches(uuid, public.notification_type, jsonb) from public, anon, authenticated, service_role;

create function public.client_notice_visible(p_type public.notification_type, p_data jsonb)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select public.client_notice_reaches((select auth.uid()), p_type, p_data);
$$;

revoke all on function public.client_notice_visible(public.notification_type, jsonb) from public, anon;
grant execute on function public.client_notice_visible(public.notification_type, jsonb) to authenticated;

create policy notifications_select_client_by_permission
on public.notifications
as restrictive
for select
to authenticated
using ((select public.auth_role()) is distinct from 'shipper' or public.client_notice_visible(type, data));

create function public.notifications_skip_client_without_permission()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not public.client_notice_reaches(new.user_id, new.type, new.data) then
    return null;
  end if;
  return new;
end;
$$;

revoke all on function public.notifications_skip_client_without_permission() from public, anon, authenticated, service_role;

create trigger notifications_skip_client_without_permission
before insert on public.notifications
for each row execute function public.notifications_skip_client_without_permission();

-- Access lost after the notice was queued: closed, never delivered (as L13).
select pg_temp.patch_function(
  'public.claim_notifications(integer,integer)',
  '  return query
  with due as (',
  '  -- N8: the same for an employee of a client who was deactivated or lost the
  -- permission of the notice.
  update public.notifications n
  set dispatched_at = now(), dispatch_retry_at = null, dispatch_error = ''recipient_inactive''
  where n.id in (
    select s.id from public.notifications s
    join public.client_members m on m.user_id = s.user_id and not m.is_principal
    where s.dispatched_at is null
      and not public.client_notice_reaches(s.user_id, s.type, s.data)
    for update of s skip locked
  );

  return query
  with due as (',
  1
);

-- ---------------------------------------------------------------------------
-- 7. The invitation (D43): the link carries the permissions the employee will
--    have, and only needs an email and a password (JP, df1ca502).
-- ---------------------------------------------------------------------------
alter table public.invitations add column client_permissions text[];
comment on column public.invitations.client_permissions is
  'client_employee: the permissions the employee gets on joining (N8). Null for every other kind.';
grant select (client_permissions) on table public.invitations to authenticated;

-- Same as 20261231000900_logistics_verification.sql, plus `client_employee`.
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
    when 'client_company' then company_id is null and cardinality(business_unit_ids) = 0
      and operator_id is null
    when 'carrier_company' then company_id is null and cardinality(business_unit_ids) = 0
      and operator_id is null
    when 'client_employee' then company_id is not null and cardinality(business_unit_ids) = 0
      and operator_id is null and invitee_name is not null
  end
);
alter table public.invitations add constraint invitations_client_permissions_kind
  check ((kind = 'client_employee') = (client_permissions is not null));

-- Same as 20261231000900, plus `client_employee`: its empty business_unit_ids
-- is contained in anybody's, so without this every account would read it.
drop policy invitations_select on public.invitations;
create policy invitations_select
on public.invitations
for select
to authenticated
using (
  company_id = (select public.auth_fleet_company_id())
  or (kind not in ('coordinator', 'logistics_employee', 'client_company', 'carrier_company', 'client_employee')
      and business_unit_ids <@ (select public.auth_business_unit_ids())::uuid[])
  or (select public.is_admin())
);

create policy invitations_select_client_employee
on public.invitations
for select
to authenticated
using (
  kind = 'client_employee'
  and company_id = (select public.auth_client_company_id('team.manage'))
);

-- The keys of p_perms, once each and with the ones they need. Refuses an
-- unknown key.
create function public.client_permission_set(p_perms text[])
returns text[]
language plpgsql
stable
set search_path = ''
as $$
declare
  v_perms text[];
begin
  if p_perms is null then
    raise exception 'permissions are required' using errcode = '22023';
  end if;
  if exists (
    select 1 from unnest(p_perms) x
    where not exists (select 1 from public.client_permission_keys k where k.perm = x)
  ) then
    raise exception 'unknown client permission' using errcode = '22023';
  end if;
  select coalesce(array_agg(distinct x.perm order by x.perm), '{}') into v_perms
  from public.client_permission_keys k
  cross join lateral (values (k.perm), (k.requires)) x (perm)
  where k.perm = any (p_perms) and x.perm is not null;
  return v_perms;
end;
$$;

revoke all on function public.client_permission_set(text[]) from public, anon, authenticated, service_role;

-- The caller's member row, locked, when they administer the team. The lock
-- comes before the check: whoever is deactivating them at that moment is
-- waited for, and what counts is the result.
create function public.require_client_team_manager()
returns public.client_members
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_member public.client_members;
begin
  if (select auth.uid()) is null then
    raise exception 'not authenticated' using errcode = '42501';
  end if;
  select * into v_member from public.client_members where user_id = (select auth.uid()) for share;
  if not found or public.auth_client_company_id('team.manage') is distinct from v_member.company_id then
    raise exception 'not allowed to administer the team' using errcode = '42501';
  end if;
  return v_member;
end;
$$;

revoke all on function public.require_client_team_manager() from public, anon, authenticated, service_role;

-- The main administrator gives anything. An employee with `team.manage` gives
-- only what they hold and never `team.manage`, so nobody can raise their own
-- access through somebody else's account.
create function public.assert_client_may_grant(p_manager public.client_members, p_perms text[])
returns void
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if p_manager.is_principal then
    return;
  end if;
  if 'team.manage' = any (p_perms) or exists (
    select 1 from unnest(p_perms) x
    where not exists (
      select 1 from public.client_permissions cp where cp.user_id = p_manager.user_id and cp.perm = x
    )
  ) then
    raise exception 'cannot give a permission you do not hold' using errcode = '42501', detail = 'client_grant_exceeds';
  end if;
end;
$$;

revoke all on function public.assert_client_may_grant(public.client_members, text[]) from public, anon, authenticated, service_role;

create function public.create_client_employee_invitation(
  p_invitee_name text,
  p_perms text[],
  p_valid_for_hours integer default 168
)
returns table (invitation_id uuid, token text, expires_at timestamptz)
language plpgsql
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_manager public.client_members := public.require_client_team_manager();
  v_name text := nullif(btrim(p_invitee_name), '');
  v_perms text[] := public.client_permission_set(p_perms);
  v_token text;
  v_expires_at timestamptz;
  v_id uuid;
begin
  if v_name is null or char_length(v_name) > 200 then
    raise exception 'p_invitee_name must have between 1 and 200 characters' using errcode = '22023';
  end if;
  if p_valid_for_hours is null or p_valid_for_hours not between 1 and 720 then
    raise exception 'p_valid_for_hours must be between 1 and 720' using errcode = '22023';
  end if;
  perform public.assert_client_may_grant(v_manager, v_perms);

  -- 32 random bytes (256 bits) in base64url: 43 characters, no padding.
  v_token := translate(rtrim(encode(extensions.gen_random_bytes(32), 'base64'), '='), '+/', '-_');
  v_expires_at := now() + make_interval(hours => p_valid_for_hours);

  insert into public.invitations (
    company_id, kind, business_unit_ids, invitee_name, client_permissions, token_hash, expires_at, created_by
  )
  values (
    v_manager.company_id, 'client_employee', '{}', v_name, v_perms,
    public.invitation_token_hash(v_token), v_expires_at, v_manager.user_id
  )
  returning id into v_id;

  insert into public.audit_log (actor_id, action, table_name, record_id, company_id, new_data)
  values (v_manager.user_id, 'insert', 'invitations', v_id, v_manager.company_id,
          jsonb_build_object('client_event', 'invited', 'invitee_name', v_name, 'permissions', to_jsonb(v_perms),
                             'expires_at', v_expires_at));

  return query select v_id, v_token, v_expires_at;
end;
$$;

revoke all on function public.create_client_employee_invitation(text, text[], integer) from public, anon;
grant execute on function public.create_client_employee_invitation(text, text[], integer) to authenticated;

create function public.revoke_client_employee_invitation(p_invitation_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_manager public.client_members := public.require_client_team_manager();
  v_invitation public.invitations%rowtype;
begin
  select * into v_invitation from public.invitations
  where id = p_invitation_id and kind = 'client_employee' and company_id = v_manager.company_id
  for update;
  if not found then
    raise exception 'invitation not found' using errcode = '42501';
  end if;
  if v_invitation.accepted_at is not null or v_invitation.revoked_at is not null then
    raise exception 'invitation is no longer pending' using errcode = '22023';
  end if;

  update public.invitations set revoked_at = now() where id = v_invitation.id;
  insert into public.audit_log (actor_id, action, table_name, record_id, company_id, new_data)
  values (v_manager.user_id, 'update', 'invitations', v_invitation.id, v_manager.company_id,
          jsonb_build_object('client_event', 'invitation_revoked', 'invitee_name', v_invitation.invitee_name));
end;
$$;

revoke all on function public.revoke_client_employee_invitation(uuid) from public, anon;
grant execute on function public.revoke_client_employee_invitation(uuid) to authenticated;

-- A link lives while whoever sent it may still administer the team.
create function public.client_invitation_alive(p_invitation public.invitations)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select p_invitation.kind = 'client_employee'
     and p_invitation.accepted_at is null
     and p_invitation.revoked_at is null
     and p_invitation.expires_at > now()
     and exists (
       select 1 from public.companies c
       where c.id = p_invitation.company_id and c.type = 'shipper' and c.archived_at is null
     )
     and exists (
       select 1 from public.client_members m
       where m.user_id = p_invitation.created_by and m.company_id = p_invitation.company_id
         and public.client_user_holds(m.user_id, 'team.manage')
     );
$$;

revoke all on function public.client_invitation_alive(public.invitations) from public, anon, authenticated, service_role;

select pg_temp.patch_function(
  'public.invitation_preview(text)',
  '  -- The link is dead when none of its units is active, internal or not; the',
  '  -- N8: the employee of a client. No units; the company and who invites.
  if v_invitation.kind = ''client_employee'' then
    if not public.client_invitation_alive(v_invitation) then
      raise exception ''invalid or expired invitation'' using errcode = ''22023'';
    end if;
    return query
    select v_invitation.kind,
           v_company.legal_name,
           ''{}''::text[],
           (select p.full_name from public.profiles p where p.id = v_invitation.created_by),
           v_invitation.invitee_name,
           v_invitation.expires_at,
           null::text;
    return;
  end if;

  -- The link is dead when none of its units is active, internal or not; the',
  1
);

-- Sign-up without a phone, only with a live link of this kind. The metadata
-- carries the SHA-256 of the token (what the table keeps), never the token.
select pg_temp.patch_function(
  'public.handle_new_user()',
  'if v_phone is null then',
  'if v_phone is null and not (
    v_role = ''shipper''
    and nullif(btrim(new.raw_user_meta_data ->> ''phone''), '''') is null
    and exists (
      select 1 from public.invitations i
      where encode(i.token_hash, ''hex'') = new.raw_user_meta_data ->> ''client_invitation''
        and public.client_invitation_alive(i)
    )
  ) then',
  1
);

create function public.accept_client_employee_invitation(p_token text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_profile public.profiles%rowtype;
  v_hash bytea := public.invitation_token_hash(p_token);
  v_invitation public.invitations%rowtype;
  v_inviter public.client_members;
  v_perms text[];
begin
  if v_uid is null then
    raise exception 'not authenticated' using errcode = '42501';
  end if;

  -- The caller is checked before the token is looked up: a wrong account
  -- learns nothing about the link.
  select * into v_profile from public.profiles where id = v_uid;
  if not found or v_profile.role <> 'shipper' then
    raise exception 'only client accounts can accept this invitation' using errcode = '42501';
  end if;
  if v_profile.company_id is not null then
    raise exception 'user already belongs to a company' using errcode = '42501';
  end if;
  if not exists (select 1 from auth.users u where u.id = v_uid and u.email_confirmed_at is not null) then
    raise exception 'email not confirmed' using errcode = '42501';
  end if;
  if public.phone_verification_required()
     and public.confirmed_phone_at(v_uid, v_profile.phone) is null then
    raise exception 'phone not confirmed' using errcode = '42501';
  end if;

  if v_hash is not null then
    -- Who invited first, then the link: the order of deactivate_client_employee.
    -- Held until the end: deactivating them waits, or came first.
    select m.* into v_inviter
    from public.client_members m
    where m.user_id = (select i.created_by from public.invitations i where i.token_hash = v_hash)
    for share;
    select * into v_invitation from public.invitations where token_hash = v_hash for update;
  end if;
  -- Same error for unknown, malformed, used, revoked and expired tokens, and
  -- for one whose sender no longer administers the team.
  if v_invitation.id is null or not public.client_invitation_alive(v_invitation) then
    raise exception 'invalid or expired invitation' using errcode = '22023';
  end if;

  select * into v_profile from public.profiles where id = v_uid for update;
  if v_profile.company_id is not null then
    raise exception 'user already belongs to a company' using errcode = '42501';
  end if;

  -- Never more than what the sender could give today.
  select coalesce(array_agg(x order by x), '{}') into v_perms
  from unnest(v_invitation.client_permissions) x
  where v_inviter.is_principal
     or (x <> 'team.manage' and public.client_user_holds(v_inviter.user_id, x));

  insert into public.client_members (user_id, company_id, is_principal, invited_by, invitation_id)
  values (v_uid, v_invitation.company_id, false, v_invitation.created_by, v_invitation.id);
  insert into public.client_permissions (user_id, perm, granted_by)
  select v_uid, x, v_invitation.created_by from unnest(v_perms) x;
  update public.profiles set company_id = v_invitation.company_id where id = v_uid;
  update public.invitations set accepted_at = now(), accepted_by = v_uid where id = v_invitation.id;

  insert into public.audit_log (actor_id, action, table_name, record_id, company_id, new_data)
  values (v_uid, 'insert', 'client_members', v_uid, v_invitation.company_id,
          jsonb_build_object('client_event', 'joined', 'invited_by', v_invitation.created_by,
                             'permissions', to_jsonb(v_perms)));
  return v_invitation.company_id;
end;
$$;

revoke all on function public.accept_client_employee_invitation(text) from public, anon;
grant execute on function public.accept_client_employee_invitation(text) to authenticated;

-- ---------------------------------------------------------------------------
-- 8. The team
-- ---------------------------------------------------------------------------
-- The employee p_user_id of the manager's company, locked, if the manager may
-- change them: never the main administrator, never oneself, and another
-- employee with `team.manage` only by the main administrator.
create function public.lock_client_employee(p_manager public.client_members, p_user_id uuid)
returns public.client_members
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_member public.client_members;
begin
  -- Filtered by company: nobody locks a row of another one.
  if p_user_id = p_manager.user_id then
    raise exception 'cannot change your own access' using errcode = '42501', detail = 'client_member_self';
  end if;
  select * into v_member from public.client_members
  where user_id = p_user_id and company_id = p_manager.company_id
  for update;
  if not found then
    raise exception 'employee not found' using errcode = '42501';
  end if;
  if v_member.is_principal then
    raise exception 'the main administrator cannot be changed' using errcode = '42501',
      detail = 'client_member_principal';
  end if;
  if not p_manager.is_principal and exists (
    select 1 from public.client_permissions cp where cp.user_id = p_user_id and cp.perm = 'team.manage'
  ) then
    raise exception 'only the main administrator changes who administers the team' using errcode = '42501',
      detail = 'client_member_manager';
  end if;
  return v_member;
end;
$$;

revoke all on function public.lock_client_employee(public.client_members, uuid) from public, anon, authenticated, service_role;

create function public.set_client_employee_permissions(p_user_id uuid, p_perms text[])
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_manager public.client_members := public.require_client_team_manager();
  v_member public.client_members := public.lock_client_employee(v_manager, p_user_id);
  v_new text[] := public.client_permission_set(p_perms);
  v_old text[];
begin
  if not v_member.active then
    raise exception 'employee is not active' using errcode = '55000', detail = 'client_employee_inactive';
  end if;
  select coalesce(array_agg(perm order by perm), '{}') into v_old
  from public.client_permissions where user_id = p_user_id;
  if v_old = v_new then
    return;
  end if;
  -- Only what is added has to be the manager's to give; what the employee
  -- already had from the main administrator may stay.
  perform public.assert_client_may_grant(
    v_manager, array(select x from unnest(v_new) x where x <> all (v_old))
  );

  delete from public.client_permissions where user_id = p_user_id and perm <> all (v_new);
  insert into public.client_permissions (user_id, perm, granted_by)
  select p_user_id, x, v_manager.user_id from unnest(v_new) x
  on conflict (user_id, perm) do nothing;
  update public.client_members set updated_at = now() where user_id = p_user_id;

  insert into public.audit_log (actor_id, action, table_name, record_id, company_id, old_data, new_data)
  values (v_manager.user_id, 'update', 'client_members', p_user_id, v_manager.company_id,
          jsonb_build_object('permissions', to_jsonb(v_old)),
          jsonb_build_object('client_event', 'permissions_changed', 'permissions', to_jsonb(v_new)));
end;
$$;

revoke all on function public.set_client_employee_permissions(uuid, text[]) from public, anon;
grant execute on function public.set_client_employee_permissions(uuid, text[]) to authenticated;

-- One transaction: takes the permissions, marks the employee inactive, kills
-- the links they sent and ends their sessions. What they did stays with the
-- company. Repeating it changes nothing.
create function public.deactivate_client_employee(p_user_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_manager public.client_members := public.require_client_team_manager();
  v_member public.client_members := public.lock_client_employee(v_manager, p_user_id);
  v_old text[];
begin
  if not v_member.active then
    return;
  end if;
  select coalesce(array_agg(perm order by perm), '{}') into v_old
  from public.client_permissions where user_id = p_user_id;

  delete from public.client_permissions where user_id = p_user_id;
  update public.client_members
  set active = false, deactivated_at = now(), deactivated_by = v_manager.user_id, updated_at = now()
  where user_id = p_user_id;
  update public.invitations set revoked_at = now()
  where company_id = v_manager.company_id and kind = 'client_employee' and created_by = p_user_id
    and accepted_at is null and revoked_at is null;

  delete from auth.refresh_tokens where user_id = p_user_id::text;
  delete from auth.sessions where user_id = p_user_id;

  insert into public.audit_log (actor_id, action, table_name, record_id, company_id, old_data, new_data)
  values (v_manager.user_id, 'update', 'client_members', p_user_id, v_manager.company_id,
          jsonb_build_object('active', true, 'permissions', to_jsonb(v_old)),
          jsonb_build_object('client_event', 'deactivated', 'active', false));
end;
$$;

revoke all on function public.deactivate_client_employee(uuid) from public, anon;
grant execute on function public.deactivate_client_employee(uuid) to authenticated;

-- The way back (one account per person): active again, without permissions.
create function public.reactivate_client_employee(p_user_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_manager public.client_members := public.require_client_team_manager();
  v_member public.client_members := public.lock_client_employee(v_manager, p_user_id);
begin
  if v_member.active then
    return;
  end if;
  update public.client_members
  set active = true, deactivated_at = null, deactivated_by = null, updated_at = now()
  where user_id = p_user_id;
  insert into public.audit_log (actor_id, action, table_name, record_id, company_id, old_data, new_data)
  values (v_manager.user_id, 'update', 'client_members', p_user_id, v_manager.company_id,
          jsonb_build_object('active', false),
          jsonb_build_object('client_event', 'reactivated', 'active', true));
end;
$$;

revoke all on function public.reactivate_client_employee(uuid) from public, anon;
grant execute on function public.reactivate_client_employee(uuid) to authenticated;

-- The team with names and email (auth is not readable otherwise).
create function public.client_team()
returns table (
  user_id uuid,
  full_name text,
  email text,
  is_principal boolean,
  active boolean,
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
declare
  v_company uuid := public.auth_client_company_id('team.manage');
begin
  if v_company is null then
    raise exception 'not allowed to administer the team' using errcode = '42501';
  end if;
  return query
  select m.user_id, p.full_name, u.email::text, m.is_principal, m.active,
         coalesce((select array_agg(cp.perm order by cp.perm) from public.client_permissions cp
                   where cp.user_id = m.user_id), '{}'::text[]),
         m.created_at, m.deactivated_at
  from public.client_members m
  join public.profiles p on p.id = m.user_id
  left join auth.users u on u.id = m.user_id
  where m.company_id = v_company
  order by m.is_principal desc, m.active desc, p.full_name nulls last, m.created_at;
end;
$$;

revoke all on function public.client_team() from public, anon;
grant execute on function public.client_team() to authenticated;

-- ---------------------------------------------------------------------------
-- 9. The history: the changes of the team (written by the RPCs above) and who
--    sent a load, answered a quote or cancelled (JP, df1ca502).
-- ---------------------------------------------------------------------------
create function public.audit_client_action()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_event text;
  v_load uuid;
begin
  if tg_table_name = 'loads' then
    v_load := new.id;
    v_event := case when new.status = 'cancelled' and old.status <> 'cancelled' then 'load_cancelled' end;
  elsif tg_op = 'INSERT' then
    v_load := new.load_id;
    v_event := 'load_sent';
  else
    v_load := new.load_id;
    v_event := case
      when new.status = old.status then null
      when new.status = 'approved' then 'quote_approved'
      when new.status = 'rejected' then 'quote_rejected'
    end;
  end if;
  -- Only what the client itself did: Logística and the admin have their own.
  if v_event is null or not exists (
    select 1 from public.client_members m
    where m.user_id = v_uid and m.company_id = new.shipper_company_id and m.active
  ) then
    return null;
  end if;
  insert into public.audit_log (actor_id, action, table_name, record_id, company_id, new_data)
  values (v_uid, lower(tg_op), tg_table_name, v_load, new.shipper_company_id,
          jsonb_build_object('client_event', v_event));
  return null;
end;
$$;

revoke all on function public.audit_client_action() from public, anon, authenticated, service_role;

create trigger loads_audit_client
after update of status on public.loads
for each row execute function public.audit_client_action();

create trigger load_client_prices_audit_client
after insert or update of status on public.load_client_prices
for each row execute function public.audit_client_action();

-- Newest first, keyset pagination on (occurred_at, id). Only the rows with a
-- `client_event`: audit_log also holds what the admin and Logística did with
-- the company, which is not the client's to read. The activity on loads also
-- needs loads.view.
create function public.client_team_history(
  p_limit integer default 50,
  p_before_at timestamptz default null,
  p_before_id uuid default null
)
returns table (
  id uuid,
  occurred_at timestamptz,
  event text,
  actor_name text,
  subject_name text,
  load_id uuid,
  load_route text,
  permissions_before text[],
  permissions_after text[]
)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_company uuid := public.auth_client_company_id('team.manage');
  v_loads boolean := public.auth_client_company_id('loads.view') is not null;
begin
  if v_company is null then
    raise exception 'not allowed to administer the team' using errcode = '42501';
  end if;
  return query
  select a.id, a.occurred_at, a.new_data ->> 'client_event',
         (select p.full_name from public.profiles p where p.id = a.actor_id),
         case a.table_name
           when 'client_members' then (select p.full_name from public.profiles p where p.id = a.record_id)
           when 'invitations' then a.new_data ->> 'invitee_name'
         end,
         l.id,
         l.origin_city || ' → ' || l.destination_city,
         case when a.old_data ? 'permissions'
           then array(select jsonb_array_elements_text(a.old_data -> 'permissions')) end,
         case when a.new_data ? 'permissions'
           then array(select jsonb_array_elements_text(a.new_data -> 'permissions')) end
  from public.audit_log a
  left join public.loads l
    on a.table_name in ('loads', 'load_client_prices') and l.id = a.record_id and l.shipper_company_id = v_company
  where a.company_id = v_company
    and a.new_data ? 'client_event'
    and (v_loads or a.table_name in ('client_members', 'invitations'))
    and (
      p_before_at is null
      or (a.occurred_at, a.id) < (p_before_at, coalesce(p_before_id, 'ffffffff-ffff-ffff-ffff-ffffffffffff'::uuid))
    )
  order by a.occurred_at desc, a.id desc
  limit least(greatest(coalesce(p_limit, 50), 1), 100);
end;
$$;

revoke all on function public.client_team_history(integer, timestamptz, uuid) from public, anon;
grant execute on function public.client_team_history(integer, timestamptz, uuid) to authenticated;
