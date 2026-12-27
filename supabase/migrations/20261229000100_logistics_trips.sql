-- L7 · Viajes de Logística: mapa, incidencias, cierre y supervisión
-- (L-D1, L-D3, L-D8, docs/plan-logistica.md §L7).
--
-- Additive, and reversible (see the end). Logística reads the trips of the
-- brokered loads: the principal (JP, is_logistics()) and the employees who
-- hold `trips.view` (has_logistics_permission). Nothing is relaxed for any
-- other profile.
--
--   * Reverts what W2 (20261211000200_logistics.sql) closed: trip_events,
--     trip_evidence, incidents and the evidence bucket go back to "whoever
--     sees the trip" (the `not is_logistics()` is gone), and the trip's GPS
--     points, its documents (can_see_trip and the two read checks) and the
--     trip chat get a branch for Logística. The employee gets the trip row
--     with its own policy. All of it only for trips of a brokered load.
--   * The lists, the map, the detail and the incidents come from RPCs that
--     return only the columns of §1.2 of the plan (names of the two
--     companies, the unit and the operator by name, never their documents),
--     so no table is opened to read a name.
--   * logistics_cancel_trip: `trips.cancel` (or the principal), with a reason,
--     only before the trip is in transit (L-D3). A trip in transit is not
--     cancelled: an incident is opened.
--   * Chat supervision (L-D8): Logística reads the chat of the contracted trip
--     (kind `trip`, never the carrier's internal chat nor a negotiation) with
--     `trips.chats`; it writes only while the trip has an open incident
--     (logistics_post_trip_message, audited). trip_chat_supervised tells the
--     participants the chat is supervised (the web shows a permanent notice).
--   * Notices: trip_confirmed_logistics and incident_reported go to
--     logistics_recipients('trips.view') (the principal and the employees with
--     the key), as the other blocks do.
--
-- To revert: drop the functions and policies named here, restore the three
-- functions with their previous bodies and put `and not (select
-- public.is_logistics())` back on the four policies.

-- ---------------------------------------------------------------------------
-- Who reads what
-- ---------------------------------------------------------------------------
-- Whether the caller reads trips as Logística: the principal, or an active
-- employee with the second factor who holds `trips.view`.
create function public.logistics_reads_trips()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select public.is_logistics() or public.has_logistics_permission('trips.view');
$$;

-- Whether the caller reads this trip as Logística: the same, and the trip is
-- of a brokered load (the direct ones are the admin's). Internal to the
-- policies below: it answers false to everyone else.
create function public.logistics_reads_trip(p_trip_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select public.logistics_reads_trips()
    and exists (
      select 1
      from public.trips t
      join public.loads l on l.id = t.load_id
      where t.id = p_trip_id and l.brokered
    );
$$;

-- Whether the caller supervises the chat of this trip: the principal, or an
-- employee with `trips.chats`, on a brokered trip.
create function public.logistics_reads_trip_chat(p_trip_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select (public.is_logistics() or public.has_logistics_permission('trips.chats'))
    and exists (
      select 1
      from public.trips t
      join public.loads l on l.id = t.load_id
      where t.id = p_trip_id and l.brokered
    );
$$;

revoke all on function public.logistics_reads_trips() from public, anon;
revoke all on function public.logistics_reads_trip(uuid) from public, anon;
revoke all on function public.logistics_reads_trip_chat(uuid) from public, anon;
grant execute on function public.logistics_reads_trips() to authenticated;
grant execute on function public.logistics_reads_trip(uuid) to authenticated;
grant execute on function public.logistics_reads_trip_chat(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- Policies: revert W2 and open the employee's reads
-- ---------------------------------------------------------------------------
-- The employee reads the row of a brokered trip with `trips.view` (the
-- principal already does: trips_select_logistics). Timeline, evidence and
-- incidents follow it through their "whoever sees the trip" policies.
create policy trips_select_logistics_employee
on public.trips
for select
to authenticated
using ((select public.has_logistics_permission('trips.view')) and public.logistics_reads_trip(id));

-- Same as 20261015180000_trips.sql: whoever sees the trip (the subquery is
-- filtered by trips_select and its policies for Logística), without the
-- `not is_logistics()` of W2.
alter policy trip_events_select on public.trip_events
using (exists (select 1 from public.trips t where t.id = trip_events.trip_id));

alter policy trip_evidence_select on public.trip_evidence
using (exists (select 1 from public.trips t where t.id = trip_evidence.trip_id));

alter policy incidents_select on public.incidents
using (exists (select 1 from public.trips t where t.id = incidents.trip_id));

alter policy evidence_bucket_select_trip_parties on storage.objects
using (
  bucket_id = 'evidence'
  and exists (select 1 from public.trips t where t.id::text = split_part(objects.name, '/', 1))
);

-- The GPS points: the map of Logística (D31-E1: the client does not see the
-- route of the trip; Logística does).
create policy trip_locations_select_logistics
on public.trip_locations
for select
to authenticated
using ((select public.logistics_reads_trip(trip_id)));

-- The trip chat (kind `trip`), and through it its messages, read markers and
-- the files of the `chat` bucket, which all ask "whoever sees the
-- conversation". Never the carrier's internal chat (`trip_internal`) and never
-- a negotiation (I6: Logística negotiates with offers; there is no chat).
create policy conversations_select_logistics
on public.conversations
for select
to authenticated
using (kind = 'trip' and trip_id is not null and (select public.logistics_reads_trip_chat(trip_id)));

-- ---------------------------------------------------------------------------
-- Documents and checklist of the trip
-- ---------------------------------------------------------------------------
-- Same as 20261110000100_cargo_insurance_terms.sql, except Logística sees the
-- trips of brokered loads (the checklist and the insurance state follow it).
create or replace function public.can_see_trip(p_trip_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce((
    select t.shipper_company_id = public.auth_shipper_company_id()
        or t.carrier_company_id = public.auth_fleet_company_id()
        or t.business_unit_id = any (public.auth_business_unit_ids())
        or (t.operator_id is not null and t.operator_id = public.auth_operator_id())
        or public.is_admin()
        or public.logistics_reads_trip(t.id)
    from public.trips t
    where t.id = p_trip_id
  ), false);
$$;

-- Same as 20261110000100_cargo_insurance_terms.sql, except Logística reads
-- every document of a trip it sees (as the admin).
create or replace function public.trip_document_readable(p_trip_id uuid, p_kind public.trip_document_kind, p_uploaded_by uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce((
    select public.can_see_trip(t.id) and (
      public.is_admin()
      or public.logistics_reads_trip(t.id)
      or p_uploaded_by = (select auth.uid())
      or t.shipper_company_id = public.auth_shipper_company_id()
      or coalesce((select r.shareable_with_carrier from public.trip_document_requirements r where r.kind = p_kind), true)
    )
    from public.trips t
    where t.id = p_trip_id
  ), false);
$$;

create or replace function public.trip_document_object_readable(p_name text, p_owner_id text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce((
    select public.can_see_trip(t.id) and (
      public.is_admin()
      or public.logistics_reads_trip(t.id)
      or p_owner_id = (select auth.uid())::text
      or t.shipper_company_id = public.auth_shipper_company_id()
      or exists (
        select 1 from public.trip_documents d
        left join public.trip_document_requirements r on r.kind = d.kind
        where d.trip_id = t.id and d.storage_path = p_name and coalesce(r.shareable_with_carrier, true)
      )
    )
    from public.trips t
    where t.id::text = split_part(p_name, '/', 1)
  ), false);
$$;

-- ---------------------------------------------------------------------------
-- RPC: the trips of the brokered loads, with filters. The two companies by
-- name, the unit and the operator by name, the last known position and the
-- open incidents. A trip is "delayed" when its current window already passed
-- (the pickup one before it reaches the pickup, the delivery one after).
-- ---------------------------------------------------------------------------
create function public.logistics_trips(
  p_statuses public.trip_status[] default null,
  p_with_open_incidents boolean default false,
  p_delayed boolean default false,
  p_search text default null,
  p_limit integer default 20,
  p_offset integer default 0
)
returns table (
  trip_id uuid,
  load_id uuid,
  status public.trip_status,
  origin_city text,
  origin_state text,
  destination_city text,
  destination_state text,
  pickup_at timestamptz,
  delivery_end_at timestamptz,
  shipper_name text,
  carrier_name text,
  plate text,
  unit_type public.unit_type,
  operator_name text,
  last_latitude double precision,
  last_longitude double precision,
  last_located_at timestamptz,
  open_incidents integer,
  delayed boolean,
  created_at timestamptz,
  total_count bigint
)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_search text := nullif(btrim(p_search), '');
  v_pattern text;
begin
  if (select auth.uid()) is null then
    raise exception 'not authenticated' using errcode = '42501';
  end if;
  if not public.logistics_reads_trips() then
    raise exception 'only Logística reads the trips' using errcode = '42501';
  end if;
  if p_limit is null or p_limit not between 1 and 100 or p_offset is null or p_offset < 0 then
    raise exception 'invalid page' using errcode = '22023';
  end if;
  if char_length(v_search) > 100 then
    raise exception 'the search is too long' using errcode = '22023';
  end if;
  v_pattern := '%' || replace(replace(replace(coalesce(v_search, ''), '\', '\\'), '%', '\%'), '_', '\_') || '%';

  return query
  with base as (
    select t.id as trip_id, t.load_id, t.status,
           l.origin_city, l.origin_state, l.destination_city, l.destination_state,
           l.pickup_window_start as pickup_at, l.delivery_window_end as delivery_end_at,
           sc.legal_name as shipper_name, cc.legal_name as carrier_name,
           v.plate, v.unit_type, o.full_name as operator_name,
           loc.latitude as last_latitude, loc.longitude as last_longitude, loc.recorded_at as last_located_at,
           (select count(*)::integer from public.incidents i where i.trip_id = t.id and i.status = 'open') as open_incidents,
           (
             (t.status in ('pending_assignment', 'assigned', 'en_route_to_pickup') and l.pickup_window_end < now())
             or (t.status in ('at_pickup', 'loading', 'in_transit', 'at_delivery', 'unloading')
                 and l.delivery_window_end < now())
           ) as delayed,
           t.created_at
    from public.trips t
    join public.loads l on l.id = t.load_id and l.brokered
    join public.companies sc on sc.id = t.shipper_company_id
    join public.companies cc on cc.id = t.carrier_company_id
    left join public.vehicles v on v.id = t.vehicle_id
    left join public.operators o on o.id = t.operator_id
    left join lateral (
      select tl.latitude, tl.longitude, tl.recorded_at
      from public.trip_locations tl
      where tl.trip_id = t.id
      order by tl.recorded_at desc
      limit 1
    ) loc on true
  )
  select b.trip_id, b.load_id, b.status, b.origin_city, b.origin_state, b.destination_city, b.destination_state,
         b.pickup_at, b.delivery_end_at, b.shipper_name, b.carrier_name, b.plate, b.unit_type, b.operator_name,
         b.last_latitude, b.last_longitude, b.last_located_at, b.open_incidents, b.delayed, b.created_at,
         count(*) over ()
  from base b
  where (p_statuses is null or b.status = any (p_statuses))
    and (not coalesce(p_with_open_incidents, false) or b.open_incidents > 0)
    and (not coalesce(p_delayed, false) or b.delayed)
    and (
      v_search is null
      or b.origin_city ilike v_pattern or b.destination_city ilike v_pattern
      or b.shipper_name ilike v_pattern or b.carrier_name ilike v_pattern
      or b.plate ilike v_pattern
    )
  order by b.created_at desc, b.trip_id
  limit p_limit offset p_offset;
end;
$$;

-- ---------------------------------------------------------------------------
-- RPC: the general map: the trips on the road (or about to be) of brokered
-- loads, with their last position. At most 300.
-- ---------------------------------------------------------------------------
create function public.logistics_trip_map()
returns table (
  trip_id uuid,
  status public.trip_status,
  origin_city text,
  destination_city text,
  origin_lat double precision,
  origin_lng double precision,
  destination_lat double precision,
  destination_lng double precision,
  carrier_name text,
  plate text,
  last_latitude double precision,
  last_longitude double precision,
  last_located_at timestamptz,
  open_incidents integer,
  delayed boolean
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
  if not public.logistics_reads_trips() then
    raise exception 'only Logística reads the trips' using errcode = '42501';
  end if;
  return query
  select t.id, t.status, l.origin_city, l.destination_city,
         l.origin_lat, l.origin_lng, l.destination_lat, l.destination_lng,
         cc.legal_name, v.plate,
         loc.latitude, loc.longitude, loc.recorded_at,
         (select count(*)::integer from public.incidents i where i.trip_id = t.id and i.status = 'open'),
         (
           (t.status in ('en_route_to_pickup') and l.pickup_window_end < now())
           or (t.status in ('at_pickup', 'loading', 'in_transit', 'at_delivery', 'unloading')
               and l.delivery_window_end < now())
         )
  from public.trips t
  join public.loads l on l.id = t.load_id and l.brokered
  join public.companies cc on cc.id = t.carrier_company_id
  left join public.vehicles v on v.id = t.vehicle_id
  left join lateral (
    select tl.latitude, tl.longitude, tl.recorded_at
    from public.trip_locations tl
    where tl.trip_id = t.id
    order by tl.recorded_at desc
    limit 1
  ) loc on true
  where public.trip_is_active(t.status)
  order by t.created_at desc, t.id
  limit 300;
end;
$$;

-- ---------------------------------------------------------------------------
-- RPC: one trip: who carries it, with which unit and operator, its windows and
-- how it closed. `costs_registered` is only whether the freight ledger of the
-- trip exists (no figure): Finanzas is the principal's. No row for a trip the
-- caller does not read.
-- ---------------------------------------------------------------------------
create function public.logistics_trip_detail(p_trip_id uuid)
returns table (
  trip_id uuid,
  load_id uuid,
  status public.trip_status,
  shipper_name text,
  carrier_name text,
  carrier_status public.verification_status,
  plate text,
  unit_type public.unit_type,
  operator_name text,
  origin_city text,
  origin_state text,
  destination_city text,
  destination_state text,
  origin_lat double precision,
  origin_lng double precision,
  destination_lat double precision,
  destination_lng double precision,
  pickup_start timestamptz,
  pickup_end timestamptz,
  delivery_start timestamptz,
  delivery_end timestamptz,
  estimated_unload_end_at timestamptz,
  started_at timestamptz,
  delivered_at timestamptz,
  closed_at timestamptz,
  cancelled_at timestamptz,
  cancellation_reason text,
  cancellation_reason_code public.trip_cancellation_reason,
  delayed boolean,
  costs_registered boolean,
  created_at timestamptz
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
  if not public.logistics_reads_trips() then
    raise exception 'only Logística reads the trips' using errcode = '42501';
  end if;
  return query
  select t.id, t.load_id, t.status, sc.legal_name, cc.legal_name, cc.status, v.plate, v.unit_type, o.full_name,
         l.origin_city, l.origin_state, l.destination_city, l.destination_state,
         l.origin_lat, l.origin_lng, l.destination_lat, l.destination_lng,
         l.pickup_window_start, l.pickup_window_end, l.delivery_window_start, l.delivery_window_end,
         t.estimated_unload_end_at, t.started_at, t.delivered_at, t.closed_at, t.cancelled_at,
         t.cancellation_reason, t.cancellation_reason_code,
         (
           (t.status in ('pending_assignment', 'assigned', 'en_route_to_pickup') and l.pickup_window_end < now())
           or (t.status in ('at_pickup', 'loading', 'in_transit', 'at_delivery', 'unloading')
               and l.delivery_window_end < now())
         ),
         exists (select 1 from public.freight_ledgers fl where fl.trip_id = t.id),
         t.created_at
  from public.trips t
  join public.loads l on l.id = t.load_id and l.brokered
  join public.companies sc on sc.id = t.shipper_company_id
  join public.companies cc on cc.id = t.carrier_company_id
  left join public.vehicles v on v.id = t.vehicle_id
  left join public.operators o on o.id = t.operator_id
  where t.id = p_trip_id;
end;
$$;

-- ---------------------------------------------------------------------------
-- RPC: the incidents of the brokered trips, newest first, to follow them.
-- ---------------------------------------------------------------------------
create function public.logistics_incidents(
  p_status public.incident_status default null,
  p_limit integer default 20,
  p_offset integer default 0
)
returns table (
  incident_id uuid,
  trip_id uuid,
  trip_status public.trip_status,
  kind public.incident_kind,
  status public.incident_status,
  description text,
  occurred_at timestamptz,
  resolution text,
  resolved_at timestamptz,
  origin_city text,
  destination_city text,
  carrier_name text,
  total_count bigint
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
  if not public.logistics_reads_trips() then
    raise exception 'only Logística reads the trips' using errcode = '42501';
  end if;
  if p_limit is null or p_limit not between 1 and 100 or p_offset is null or p_offset < 0 then
    raise exception 'invalid page' using errcode = '22023';
  end if;
  return query
  select i.id, t.id, t.status, i.kind, i.status, i.description, i.occurred_at, i.resolution, i.resolved_at,
         l.origin_city, l.destination_city, cc.legal_name,
         count(*) over ()
  from public.incidents i
  join public.trips t on t.id = i.trip_id
  join public.loads l on l.id = t.load_id and l.brokered
  join public.companies cc on cc.id = t.carrier_company_id
  where p_status is null or i.status = p_status
  order by i.occurred_at desc, i.id
  limit p_limit offset p_offset;
end;
$$;

-- ---------------------------------------------------------------------------
-- RPC: cancel a trip of a brokered load, with a reason (L-D3). The principal,
-- or an employee with `trips.cancel`. Only before the trip is in transit: the
-- statuses of cancel_trip for the carrier, plus `loading`. In transit it is
-- not cancelled: an incident is opened. Same effects as cancel_trip (the trip
-- and its load are cancelled, the unit that already set off is left pending
-- release by the trigger); the side recorded is `admin` (the platform), and
-- the actor is in audit_log (trips_audit_admin) and in the timeline.
-- ---------------------------------------------------------------------------
create function public.logistics_cancel_trip(
  p_trip_id uuid,
  p_reason_code public.trip_cancellation_reason,
  p_notes text
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_trip public.trips;
  v_notes text := nullif(btrim(p_notes), '');
begin
  if (select auth.uid()) is null then
    raise exception 'not authenticated' using errcode = '42501';
  end if;
  if not (public.is_logistics() or public.has_logistics_permission('trips.cancel')) then
    raise exception 'not allowed to cancel a trip' using errcode = '42501';
  end if;
  if p_trip_id is null
     or not exists (
       select 1 from public.trips t join public.loads l on l.id = t.load_id
       where t.id = p_trip_id and l.brokered
     ) then
    raise exception 'trip not found' using errcode = '42501';
  end if;
  select * into v_trip from public.trips where id = p_trip_id for update;
  if not found then
    raise exception 'trip not found' using errcode = '42501';
  end if;
  if v_trip.status not in ('pending_assignment', 'assigned', 'en_route_to_pickup', 'at_pickup', 'loading') then
    raise exception 'cannot cancel a trip in status %', v_trip.status using errcode = '55000';
  end if;
  if p_reason_code is null then
    raise exception 'a cancellation reason is required' using errcode = '22023';
  end if;
  if (p_reason_code = 'other' and v_notes is null) or char_length(v_notes) > 1000 then
    raise exception 'a reason of at most 1000 characters is required' using errcode = '22023';
  end if;

  update public.trips
  set status = 'cancelled', cancelled_at = now(), cancellation_reason = v_notes,
      cancellation_reason_code = p_reason_code, cancelled_by_side = 'admin'
  where id = v_trip.id;
  update public.loads set status = 'cancelled', cancelled_at = now(), cancellation_reason = v_notes
  where id = v_trip.load_id;

  insert into public.trip_events (trip_id, event_type, from_status, to_status, occurred_at, notes, actor_id, actor_role)
  values (v_trip.id, 'cancelled', v_trip.status, 'cancelled', now(), v_notes, (select auth.uid()), public.auth_role());
end;
$$;

-- ---------------------------------------------------------------------------
-- Chat supervision (L-D8)
-- ---------------------------------------------------------------------------
-- Whether the chat of a trip is supervised by Logística, for its participants
-- (the client and the carrier side of a brokered trip): the web shows them a
-- permanent notice. False for anyone who does not take part in it.
create function public.trip_chat_supervised(p_conversation_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.conversations c
    join public.loads l on l.id = c.load_id
    where c.id = p_conversation_id and c.kind = 'trip' and l.brokered
  ) and public.is_conversation_participant(p_conversation_id);
$$;

-- Logística steps into the chat of a trip with an open incident: text only,
-- from the principal or an employee with `trips.chats`. The message is the
-- sender's own (role `logistics` or `logistics_employee`, which the chat shows
-- as the platform), reaches the participants as any other (chat_message) and
-- is audited.
create function public.logistics_post_trip_message(p_trip_id uuid, p_body text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_body text := nullif(btrim(p_body), '');
  v_conversation public.conversations;
  v_last_at timestamptz;
  v_at timestamptz;
  v_id uuid;
begin
  if v_uid is null then
    raise exception 'not authenticated' using errcode = '42501';
  end if;
  if not (public.is_logistics() or public.has_logistics_permission('trips.chats')) then
    raise exception 'not allowed to write in a trip chat' using errcode = '42501';
  end if;
  if p_trip_id is null or not public.logistics_reads_trip_chat(p_trip_id) then
    raise exception 'trip not found' using errcode = '42501';
  end if;
  select * into v_conversation from public.conversations c where c.trip_id = p_trip_id and c.kind = 'trip';
  if not found then
    raise exception 'trip not found' using errcode = '42501';
  end if;
  if v_body is null then
    raise exception 'a message needs text' using errcode = '22023';
  end if;
  if char_length(v_body) > 4000 then
    raise exception 'the message is too long' using errcode = '22023';
  end if;
  if not exists (select 1 from public.incidents i where i.trip_id = p_trip_id and i.status = 'open') then
    raise exception 'the trip has no open incident' using errcode = '55000', detail = 'no_open_incident';
  end if;

  -- Serializes the sends of the conversation, as send_message does.
  select c.last_message_at into v_last_at from public.conversations c where c.id = v_conversation.id for update;
  v_at := greatest(clock_timestamp(), v_last_at + interval '1 microsecond');

  insert into public.messages (conversation_id, sender_id, sender_role, body, attachments, created_at)
  values (v_conversation.id, v_uid, public.auth_role(), v_body, '[]'::jsonb, v_at)
  returning id into v_id;
  update public.conversations set last_message_at = v_at where id = v_conversation.id;

  insert into public.audit_log (actor_id, action, table_name, record_id, company_id, old_data, new_data)
  values (v_uid, 'insert', 'messages', v_id, v_conversation.shipper_company_id, null,
          jsonb_build_object('conversation_id', v_conversation.id, 'trip_id', p_trip_id, 'on_incident', true));
  return v_id;
end;
$$;

-- ---------------------------------------------------------------------------
-- Notices to Logística: the trip is confirmed, an incident is reported. To the
-- principal and the employees with `trips.view`, not to who did it. Marked
-- `brokered` so taking the role away deletes them (admin_set_logistics).
-- ---------------------------------------------------------------------------
create function public.notify_logistics_trip_confirmed()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op is distinct from 'INSERT' or tg_when is distinct from 'AFTER'
     or tg_table_name is distinct from 'trips' then
    raise exception 'notify_logistics_trip_confirmed runs only after inserting a trip'
      using errcode = '42501';
  end if;
  if not public.load_brokered(new.load_id) then
    return null;
  end if;
  insert into public.notifications (user_id, type, data)
  select r.user_id, 'trip_confirmed_logistics',
         jsonb_build_object('tripId', new.id, 'brokered', true) || public.load_route_data(new.load_id)
  from public.logistics_recipients('trips.view') as r(user_id)
  where r.user_id is distinct from (select auth.uid());
  return null;
end;
$$;

create function public.notify_logistics_incident()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_load_id uuid := (select t.load_id from public.trips t where t.id = new.trip_id);
begin
  if tg_op is distinct from 'INSERT' or tg_when is distinct from 'AFTER'
     or tg_table_name is distinct from 'incidents' then
    raise exception 'notify_logistics_incident runs only after inserting an incident'
      using errcode = '42501';
  end if;
  if v_load_id is null or not public.load_brokered(v_load_id) then
    return null;
  end if;
  insert into public.notifications (user_id, type, data)
  select r.user_id, 'incident_reported',
         jsonb_build_object('tripId', new.trip_id, 'incidentId', new.id, 'kind', new.kind, 'brokered', true)
         || public.load_route_data(v_load_id)
  from public.logistics_recipients('trips.view') as r(user_id)
  where r.user_id is distinct from (select auth.uid());
  return null;
end;
$$;

revoke all on function public.notify_logistics_trip_confirmed() from public, anon, authenticated;
revoke all on function public.notify_logistics_incident() from public, anon, authenticated;

create trigger trips_notify_logistics
after insert on public.trips
for each row execute function public.notify_logistics_trip_confirmed();

create trigger incidents_notify_logistics
after insert on public.incidents
for each row execute function public.notify_logistics_incident();

-- ---------------------------------------------------------------------------
-- Privileges: signed in only; each function checks who the caller is.
-- ---------------------------------------------------------------------------
revoke all on function public.logistics_trips(public.trip_status[], boolean, boolean, text, integer, integer)
  from public, anon;
revoke all on function public.logistics_trip_map() from public, anon;
revoke all on function public.logistics_trip_detail(uuid) from public, anon;
revoke all on function public.logistics_incidents(public.incident_status, integer, integer) from public, anon;
revoke all on function public.logistics_cancel_trip(uuid, public.trip_cancellation_reason, text) from public, anon;
revoke all on function public.trip_chat_supervised(uuid) from public, anon;
revoke all on function public.logistics_post_trip_message(uuid, text) from public, anon;
grant execute on function public.logistics_trips(public.trip_status[], boolean, boolean, text, integer, integer)
  to authenticated;
grant execute on function public.logistics_trip_map() to authenticated;
grant execute on function public.logistics_trip_detail(uuid) to authenticated;
grant execute on function public.logistics_incidents(public.incident_status, integer, integer) to authenticated;
grant execute on function public.logistics_cancel_trip(uuid, public.trip_cancellation_reason, text) to authenticated;
grant execute on function public.trip_chat_supervised(uuid) to authenticated;
grant execute on function public.logistics_post_trip_message(uuid, text) to authenticated;
