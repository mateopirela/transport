-- Operator assistant: audit trail of assistant interactions and a read RPC for
-- the trip's site contact / instructions.
--
-- ASSUMPTIONS (verify against the real schema before merging):
--   * public.trips(id, load_id, operator_id, carrier_company_id, status)
--   * public.loads(id, ...)
--   * public.profiles(id, company_id, role) with roles 'carrier_manager' and 'coordinator'
--   * trip status value 'in_transit'
-- All state transitions keep going through the existing RPCs; this migration
-- adds no transition and grants no direct write access to any table.

-- ---------------------------------------------------------------------------
-- Site contact / instructions on loads (only if missing)
-- ---------------------------------------------------------------------------
alter table public.loads
  add column if not exists site_contact_name text,
  add column if not exists site_contact_phone text,
  add column if not exists site_instructions text;

comment on column public.loads.site_contact_name is
  'Destination site contact name, shown to the assigned operator while in transit.';
comment on column public.loads.site_contact_phone is
  'Destination site contact phone number.';
comment on column public.loads.site_instructions is
  'Free-text delivery instructions for the destination site.';

-- ---------------------------------------------------------------------------
-- Audit table
-- ---------------------------------------------------------------------------
create table public.operator_assistant_events (
  id uuid primary key default gen_random_uuid(),
  trip_id uuid not null references public.trips (id) on delete cascade,
  operator_id uuid not null references auth.users (id) on delete cascade,
  intent text,
  tool text,
  confirmed boolean not null default false,
  created_at timestamptz not null default now(),
  constraint operator_assistant_events_intent_check check (
    intent is null
    or intent in ('route', 'trip', 'coordinator', 'documents', 'incidents', 'instructions')
  ),
  constraint operator_assistant_events_tool_check check (
    tool is null
    or tool in (
      'get_route_eta',
      'get_trip',
      'get_documents_checklist',
      'get_site_contact',
      'notify_coordinator_delay',
      'report_incident'
    )
  ),
  constraint operator_assistant_events_intent_or_tool_check check (
    intent is not null or tool is not null
  )
);

comment on table public.operator_assistant_events is
  'Audit log of operator assistant interactions. Stores intent/tool metadata only, never transcripts.';

create index operator_assistant_events_trip_created_idx
  on public.operator_assistant_events (trip_id, created_at desc);

create index operator_assistant_events_operator_created_idx
  on public.operator_assistant_events (operator_id, created_at desc);

-- ---------------------------------------------------------------------------
-- Helper: is the caller carrier staff (manager/coordinator) for this trip?
-- SECURITY DEFINER to avoid RLS recursion through trips/profiles.
-- ---------------------------------------------------------------------------
create or replace function public.is_carrier_staff_for_trip(p_trip_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.trips t
    join public.profiles p
      on p.company_id = t.carrier_company_id
    where t.id = p_trip_id
      and p.id = auth.uid()
      and p.role in ('carrier_manager', 'coordinator')
  );
$$;

revoke all on function public.is_carrier_staff_for_trip(uuid) from public;
revoke all on function public.is_carrier_staff_for_trip(uuid) from anon;
grant execute on function public.is_carrier_staff_for_trip(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- RLS: read-only for clients; writes only through the RPC below
-- ---------------------------------------------------------------------------
alter table public.operator_assistant_events enable row level security;

revoke all on public.operator_assistant_events from anon;
revoke all on public.operator_assistant_events from authenticated;
grant select on public.operator_assistant_events to authenticated;

create policy operator_assistant_events_select_own
  on public.operator_assistant_events
  for select
  to authenticated
  using (operator_id = auth.uid());

create policy operator_assistant_events_select_carrier_staff
  on public.operator_assistant_events
  for select
  to authenticated
  using (public.is_carrier_staff_for_trip(trip_id));

-- ---------------------------------------------------------------------------
-- RPC: record an assistant event (the only write path)
-- ---------------------------------------------------------------------------
create or replace function public.record_operator_assistant_event(
  p_trip_id uuid,
  p_intent text,
  p_tool text,
  p_confirmed boolean default false
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_id uuid;
begin
  if v_uid is null then
    raise exception 'not authenticated' using errcode = '28000';
  end if;

  if not exists (
    select 1
    from public.trips t
    where t.id = p_trip_id
      and t.operator_id = v_uid
  ) then
    raise exception 'trip not assigned to caller' using errcode = '42501';
  end if;

  insert into public.operator_assistant_events (trip_id, operator_id, intent, tool, confirmed)
  values (p_trip_id, v_uid, p_intent, p_tool, coalesce(p_confirmed, false))
  returning id into v_id;

  return v_id;
end;
$$;

revoke all on function public.record_operator_assistant_event(uuid, text, text, boolean) from public;
revoke all on function public.record_operator_assistant_event(uuid, text, text, boolean) from anon;
grant execute on function public.record_operator_assistant_event(uuid, text, text, boolean) to authenticated;

-- ---------------------------------------------------------------------------
-- RPC: read the destination site contact / instructions for an in-transit trip
-- ---------------------------------------------------------------------------
create or replace function public.get_trip_site_contact(p_trip_id uuid)
returns table (
  contact_name text,
  contact_phone text,
  instructions text
)
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
begin
  if v_uid is null then
    raise exception 'not authenticated' using errcode = '28000';
  end if;

  if not exists (
    select 1
    from public.trips t
    where t.id = p_trip_id
      and t.operator_id = v_uid
      and t.status = 'in_transit'
  ) then
    raise exception 'trip not assigned to caller or not in transit' using errcode = '42501';
  end if;

  return query
  select l.site_contact_name, l.site_contact_phone, l.site_instructions
  from public.trips t
  join public.loads l on l.id = t.load_id
  where t.id = p_trip_id;
end;
$$;

revoke all on function public.get_trip_site_contact(uuid) from public;
revoke all on function public.get_trip_site_contact(uuid) from anon;
grant execute on function public.get_trip_site_contact(uuid) to authenticated;