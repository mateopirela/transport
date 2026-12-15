-- X8 · A route for every trip (D31-E4; docs/plan-ajustes.md §2, X8).
--   Until now only a pair covered by a corridor of the road catalog got a
--   route (D31-E1). Now a trip without one gets its own, from the load's
--   pickup to its delivery, by the road the provider draws.
--
--   * A corridor still wins when one covers the pair, and nothing of it
--     changes. `catalog_corridor_id` names it; null is a route without one
--     (a "direct" route).
--   * A direct route is stored by assign_trip without segments, kilometres
--     or tolls, and with the line between its ends as its trace. It is NOT
--     mandatory yet (trip_route_mandatory): nothing to confirm, the departure
--     is not blocked and no deviation is measured.
--   * Once `trip-route-path` stores its road, it has the provider's
--     kilometres and tolls and it is mandatory like any other: the same
--     confirmation, the same block on departure and the same alerts.
--   * It is drawn before the trip leaves or not at all: a truck on the road
--     is never given a route its operator did not confirm.
--   * The confirmation is of ONE road. Another operator, unit or end, the
--     unit edited (a truck's trace is drawn again) or another trace clears it,
--     and the app says which one it showed (path_drawn_at), so a road that
--     replaced it meanwhile is not confirmed unseen.
--   * Compatibility: the app published before this migration reads
--     corridor_id, distance_km and segments, and takes a row without any of
--     them for "no route". So while a direct route has no road that app shows
--     none and leaves as before; with its road, the row has a corridor_id
--     (the trip's own id) and one segment between the two ends, which is all
--     that app needs to draw it, confirm it and leave.
--   * Nothing is backfilled: a trip assigned before this keeps what it had.
--   No policy changes: trip_routes is read by whom it was (trip_routes_select)
--   and written only by the same RPCs; route_path_cache stays service role only.

-- ---------------------------------------------------------------------------
-- trip_routes
-- ---------------------------------------------------------------------------
alter table public.trip_routes
  add column catalog_corridor_id uuid references public.road_corridors (id) on delete restrict,
  -- Which road the operator is looking at when they confirm it.
  add column path_drawn_at timestamptz;

-- Every route stored until now is of a corridor.
update public.trip_routes set catalog_corridor_id = corridor_id;

alter table public.trip_routes
  drop constraint trip_routes_corridor_id_fkey,
  drop constraint trip_routes_segments_list,
  alter column distance_km drop not null,
  add constraint trip_routes_corridor check (corridor_id = coalesce(catalog_corridor_id, trip_id)),
  add constraint trip_routes_segments_list check (
    jsonb_typeof(segments) = 'array' and jsonb_array_length(segments) <= 100
  ),
  -- Without a corridor nor a road there is nothing to follow yet; any other
  -- route has its segments and its kilometres.
  add constraint trip_routes_content check (
    case when catalog_corridor_id is null and path_source is distinct from 'road'
         then segments = '[]'::jsonb and distance_km is null and acknowledged_at is null
         else jsonb_array_length(segments) >= 1 and distance_km is not null end
  );

drop index public.trip_routes_corridor_id_idx;
create index trip_routes_catalog_corridor_id_idx on public.trip_routes (catalog_corridor_id);

comment on table public.trip_routes is
  'The route assigned to a trip (D31-E1, D31-E4): a corridor of the road catalog with a copy of its segments, or, without one, the road between the load''s ends; and when its operator confirmed it. Written only by the trip RPCs and trip-route-path.';
comment on column public.trip_routes.catalog_corridor_id is
  'The corridor of the road catalog; null when none covers the pair (X8, D31-E4).';
comment on column public.trip_routes.corridor_id is
  'catalog_corridor_id, or the trip''s own id without one: the published app needs a value here (X8).';
comment on column public.trip_routes.path_drawn_at is
  'When the road trace stored now was drawn (X8): its version, for acknowledge_trip_route. Null while approximate, or for a road of before X8.';
comment on column public.trip_routes.distance_km is
  'By the catalog, or, without a corridor, the kilometres of the road (null until it is drawn).';

-- ---------------------------------------------------------------------------
-- Helpers (internal)
-- ---------------------------------------------------------------------------

-- Whether the operator must follow the route: it has a corridor, or the road
-- was drawn. Mirror: isRouteAvailable (packages/shared/src/roads/assigned.ts).
create function public.trip_route_mandatory(p_catalog_corridor_id uuid, p_path_source text)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select p_catalog_corridor_id is not null or coalesce(p_path_source = 'road', false);
$$;

-- The one segment of a direct route with its road, in the shape of the
-- catalog's. Without a figure of the tolls it counts as "cuota" with an
-- unknown tariff: it is never said to be free.
create function public.trip_route_direct_segments(p_trip_id uuid, p_load public.loads, p_km numeric, p_tolls_cents bigint)
returns jsonb
language sql
immutable
set search_path = ''
as $$
  select jsonb_build_array(jsonb_build_object(
    'id', p_trip_id,
    'code', 'DIRECT',
    'name', p_load.origin_city || ' – ' || p_load.destination_city,
    'highway', null,
    'from', jsonb_build_object('city', p_load.origin_city, 'state', p_load.origin_state,
                               'lat', p_load.origin_lat, 'lng', p_load.origin_lng),
    'to', jsonb_build_object('city', p_load.destination_city, 'state', p_load.destination_state,
                             'lat', p_load.destination_lat, 'lng', p_load.destination_lng),
    'distanceKm', p_km,
    'isToll', p_tolls_cents is distinct from 0,
    'tollCents', p_tolls_cents,
    'dataStatus', 'estimated'
  ));
$$;

revoke all on function public.trip_route_mandatory(uuid, text) from public, anon, authenticated, service_role;
revoke all on function public.trip_route_direct_segments(uuid, public.loads, numeric, bigint)
  from public, anon, authenticated, service_role;

-- As AWS2 (20261215000000_amazon_location_route.sql), plus the direct routes:
-- drawing one again leaves it without road, kilometres, tolls or confirmation.
create or replace function public.trip_routes_approximate_path()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_line extensions.geometry;
begin
  -- X8: without a corridor, an empty list asks for the route from scratch; a
  -- list with its one segment comes with the road (store_trip_route_path_service).
  if tg_op = 'INSERT'
     or (new.catalog_corridor_id is null and jsonb_array_length(new.segments) = 0)
     or (new.catalog_corridor_id is not null and new.segments is distinct from old.segments)
     or (old.path_provider in ('aws', 'here') and old.path_truck is distinct from public.trip_route_truck(new.trip_id)) then
    v_line := public.trip_route_approximate_line(
      (select t.load_id from public.trips t where t.id = new.trip_id), new.segments
    );
    new.path_source := case when v_line is null then null else 'approximate' end;
    new.path_polyline := extensions.st_asencodedpolyline(v_line, 5);
    new.path := v_line::extensions.geography;
    new.path_requested_at := null;
    new.path_provider := null;
    new.path_truck := null;
    new.path_tolls_cents := null;
    new.path_tolls_at := null;
    new.path_drawn_at := null;
    if new.catalog_corridor_id is null then
      new.segments := '[]'::jsonb;
      new.distance_km := null;
      new.tolls_cents := 0;
      new.tolls_missing := true;
      new.acknowledged_at := null;
      new.acknowledged_by := null;
    end if;
    if tg_op = 'UPDATE' then
      perform public.trip_route_watch_reset(new.trip_id);
    end if;
  end if;
  return new;
end;
$$;

-- ---------------------------------------------------------------------------
-- assign_trip stores a route for every trip
-- ---------------------------------------------------------------------------
-- As T1 (20261206000300_trip_routes.sql) with a corridor. Without one the
-- trip used to lose its row; now it gets a direct route, unless its ends are
-- the same point. A road already drawn stays only for the same ends (the
-- trigger above drops it for another truck); the confirmation, only for the
-- same operator and unit too. p_trip is the trip before this assignment.
create or replace function public.trip_route_store(p_trip public.trips, p_vehicle_id uuid, p_operator_changed boolean)
returns void
language plpgsql
set search_path = ''
as $$
declare
  v_plan record;
  v_load public.loads;
  v_unit_changed boolean := p_trip.vehicle_id is distinct from p_vehicle_id;
begin
  select * into v_plan from public.trip_route_plan(p_trip.load_id, p_trip.carrier_company_id, p_vehicle_id);
  if not found then
    if public.trip_route_approximate_line(p_trip.load_id, '[]'::jsonb) is null then
      delete from public.trip_routes where trip_id = p_trip.id;
      return;
    end if;
    select * into v_load from public.loads l where l.id = p_trip.load_id;
    insert into public.trip_routes as r (
      trip_id, corridor_id, catalog_corridor_id, corridor_code, corridor_name, reversed, distance_km, toll_class,
      tolls_cents, tolls_missing, segments
    ) values (
      p_trip.id, p_trip.id, null, 'DIRECT', v_load.origin_city || ' → ' || v_load.destination_city, false, null,
      public.vehicle_toll_class(p_vehicle_id), 0, true, '[]'::jsonb
    )
    on conflict (trip_id) do update
    set corridor_id = excluded.corridor_id,
        catalog_corridor_id = null,
        corridor_code = excluded.corridor_code,
        corridor_name = excluded.corridor_name,
        reversed = false,
        toll_class = excluded.toll_class,
        segments = case when r.catalog_corridor_id is null
                             and (r.segments #>> '{0,from,lat}')::double precision = v_load.origin_lat
                             and (r.segments #>> '{0,from,lng}')::double precision = v_load.origin_lng
                             and (r.segments #>> '{0,to,lat}')::double precision = v_load.destination_lat
                             and (r.segments #>> '{0,to,lng}')::double precision = v_load.destination_lng
                        then r.segments else '[]'::jsonb end,
        assigned_at = now(),
        acknowledged_at = case when p_operator_changed or v_unit_changed or r.catalog_corridor_id is not null
                               then null else r.acknowledged_at end,
        acknowledged_by = case when p_operator_changed or v_unit_changed or r.catalog_corridor_id is not null
                               then null else r.acknowledged_by end;
    return;
  end if;

  insert into public.trip_routes as r (
    trip_id, corridor_id, catalog_corridor_id, corridor_code, corridor_name, reversed, distance_km, toll_class, tolls_cents,
    tolls_missing, segments
  ) values (
    p_trip.id, v_plan.corridor_id, v_plan.corridor_id, v_plan.corridor_code, v_plan.corridor_name, v_plan.reversed, v_plan.distance_km,
    v_plan.toll_class, v_plan.tolls_cents, v_plan.tolls_missing, v_plan.segments
  )
  on conflict (trip_id) do update
  set corridor_id = excluded.corridor_id,
      catalog_corridor_id = excluded.catalog_corridor_id,
      corridor_code = excluded.corridor_code,
      corridor_name = excluded.corridor_name,
      reversed = excluded.reversed,
      distance_km = excluded.distance_km,
      toll_class = excluded.toll_class,
      tolls_cents = excluded.tolls_cents,
      tolls_missing = excluded.tolls_missing,
      segments = excluded.segments,
      assigned_at = now(),
      acknowledged_at = case when p_operator_changed
                                  or r.corridor_id <> excluded.corridor_id
                                  or r.reversed <> excluded.reversed
                                  or public.trip_route_path(r.segments) <> public.trip_route_path(excluded.segments)
                             then null else r.acknowledged_at end,
      acknowledged_by = case when p_operator_changed
                                  or r.corridor_id <> excluded.corridor_id
                                  or r.reversed <> excluded.reversed
                                  or public.trip_route_path(r.segments) <> public.trip_route_path(excluded.segments)
                             then null else r.acknowledged_by end;
end;
$$;

-- ---------------------------------------------------------------------------
-- The confirmation, the departure and the deviations
-- ---------------------------------------------------------------------------
-- As T1, except a route still without its road cannot be confirmed, and,
-- without a corridor, p_path_drawn_at says which road the operator reviewed:
-- another one stored meanwhile is refused (55000), to be reviewed first. The
-- app published before X8 sends none and confirms the one that is stored.
drop function public.acknowledge_trip_route(uuid);
create function public.acknowledge_trip_route(p_trip_id uuid, p_path_drawn_at timestamptz default null)
returns timestamptz
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_trip public.trips := public.lock_trip_as_operator(p_trip_id);
  v_route public.trip_routes;
begin
  select * into v_route from public.trip_routes r where r.trip_id = v_trip.id for update;
  -- X8: one still without its road is not there to confirm yet.
  if not found or not public.trip_route_mandatory(v_route.catalog_corridor_id, v_route.path_source) then
    raise exception 'the trip has no assigned route' using errcode = '55000';
  end if;
  if v_route.catalog_corridor_id is null and p_path_drawn_at is not null
     and v_route.path_drawn_at is distinct from p_path_drawn_at then
    raise exception 'the assigned route changed since it was read' using errcode = '55000';
  end if;
  if v_route.acknowledged_at is not null then
    return v_route.acknowledged_at;
  end if;
  if v_trip.status <> 'assigned' then
    raise exception 'cannot acknowledge the route of a trip in status %', v_trip.status using errcode = '55000';
  end if;

  update public.trip_routes
  set acknowledged_at = now(), acknowledged_by = (select auth.uid())
  where trip_id = v_trip.id
  returning acknowledged_at into v_route.acknowledged_at;
  return v_route.acknowledged_at;
end;
$$;

revoke all on function public.acknowledge_trip_route(uuid, timestamptz) from public, anon;
grant execute on function public.acknowledge_trip_route(uuid, timestamptz) to authenticated;

-- As T1 (20261206000300_trip_routes.sql), except a route still without its
-- road does not hold the departure.
create or replace function public.record_trip_event(
  p_trip_id uuid,
  p_event_type public.trip_event_type,
  p_occurred_at timestamptz,
  p_latitude double precision default null,
  p_longitude double precision default null,
  p_accuracy_m real default null,
  p_estimated_unload_end_at timestamptz default null,
  p_notes text default null,
  p_client_event_id uuid default null,
  p_received_by_name text default null
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_trip public.trips := public.lock_trip_as_operator(p_trip_id);
  v_from public.trip_status;
  v_to public.trip_status;
  v_notes text := nullif(btrim(p_notes), '');
  v_received_by text := nullif(btrim(p_received_by_name), '');
  v_missing integer;
  v_missing_documents text;
  v_event_id uuid;
begin
  if p_client_event_id is not null then
    select e.id into v_event_id from public.trip_events e
    where e.trip_id = v_trip.id and e.client_event_id = p_client_event_id;
    if found then
      return v_event_id;
    end if;
  end if;

  select t.from_status, t.to_status into v_from, v_to from public.trip_event_transition(p_event_type) t;
  if v_to is null then
    raise exception 'event % is not an operator status event', p_event_type using errcode = '22023';
  end if;
  if v_trip.status <> v_from then
    raise exception 'cannot record % on a trip in status %', p_event_type, v_trip.status using errcode = '55000';
  end if;
  perform public.assert_trip_timestamp(v_trip, p_occurred_at, 'occurred_at');
  perform public.assert_trip_event_order(v_trip, p_occurred_at);
  -- D11: every operator status event keeps its time and its location.
  if p_latitude is null or p_longitude is null then
    raise exception 'the location of the event is required' using errcode = '22023';
  end if;
  perform public.assert_coordinates(p_latitude, p_longitude);
  if char_length(v_notes) > 1000 then
    raise exception 'notes are too long' using errcode = '22023';
  end if;
  if (p_event_type = 'unloading_started') <> (p_estimated_unload_end_at is not null) then
    raise exception 'the estimated end of unloading goes only with unloading_started, and is required there'
      using errcode = '22023';
  end if;
  if p_estimated_unload_end_at is not null
     and (p_estimated_unload_end_at < p_occurred_at or p_estimated_unload_end_at > p_occurred_at + interval '30 days') then
    raise exception 'estimated end of unloading is out of range' using errcode = '22023';
  end if;
  -- B23: the receiver's name goes only with the end of unloading, and is required there.
  if (p_event_type = 'unloading_finished') <> (v_received_by is not null) then
    raise exception 'the name of the receiver goes only with unloading_finished, and is required there'
      using errcode = '22023';
  end if;
  if char_length(v_received_by) > 200 then
    raise exception 'the name of the receiver is too long' using errcode = '22023';
  end if;
  -- B23: no leaving the pickup nor finishing the delivery without the minimum photos.
  if p_event_type in ('loading_finished', 'unloading_finished') then
    v_missing := public.trip_evidence_missing(
      v_trip.id,
      case p_event_type when 'loading_finished' then 'pickup' else 'delivery' end::public.evidence_stage
    );
    if v_missing > 0 then
      raise exception 'evidence is missing: % more photos are required', v_missing using errcode = '55000';
    end if;
  end if;
  -- D22: a required document configured to block the departure must be
  -- there; I1: for the cargo insurance, a covering annual policy will do.
  if p_event_type = 'departed' then
    select string_agg(r.kind::text, ', ' order by r.sort_order, r.kind) into v_missing_documents
    from public.trip_document_requirements r
    where r.blocks_departure
      and not exists (select 1 from public.trip_documents d where d.trip_id = v_trip.id and d.kind = r.kind)
      -- At the recorded departure, not at the sync (offline queue, B21).
      and not (r.kind = 'cargo_insurance' and exists (select 1 from public.annual_cargo_policy(v_trip.id, p_occurred_at)));
    if v_missing_documents is not null then
      raise exception 'trip documents are missing: %', v_missing_documents using errcode = '55000';
    end if;
    -- D31-E1: the assigned route is confirmed before leaving. Only a trip
    -- that has one: assigned before T1, or without a corridor and still
    -- without its road (X8, D31-E4), nothing is asked.
    if exists (
      select 1 from public.trip_routes r
      where r.trip_id = v_trip.id and r.acknowledged_at is null and public.trip_route_mandatory(r.catalog_corridor_id, r.path_source)
    ) then
      raise exception 'the assigned route must be acknowledged first' using errcode = '55000';
    end if;
  end if;

  insert into public.trip_events (
    trip_id, event_type, from_status, to_status, occurred_at, latitude, longitude, accuracy_m,
    estimated_unload_end_at, notes, actor_id, actor_role, client_event_id, received_by_name
  ) values (
    v_trip.id, p_event_type, v_from, v_to, p_occurred_at, p_latitude, p_longitude,
    p_accuracy_m, p_estimated_unload_end_at, v_notes, (select auth.uid()), public.auth_role(), p_client_event_id,
    v_received_by
  )
  returning id into v_event_id;

  update public.trips
  set status = v_to,
      started_at = case when p_event_type = 'departed' then p_occurred_at else started_at end,
      delivered_at = case when p_event_type = 'unloading_finished' then p_occurred_at else delivered_at end,
      estimated_unload_end_at = coalesce(p_estimated_unload_end_at, estimated_unload_end_at)
  where id = v_trip.id;

  if p_event_type = 'departed' then
    update public.loads set status = 'in_progress' where id = v_trip.load_id and status = 'contracted';
  elsif p_event_type = 'unloading_started' then
    perform public.set_trip_vehicle_availability(v_trip, p_estimated_unload_end_at);
  elsif p_event_type = 'unloading_finished' then
    -- The real end replaces the estimate.
    perform public.set_trip_vehicle_availability(v_trip, p_occurred_at);
  end if;

  return v_event_id;
end;
$$;

-- As T5 (20261207000100_route_deviation.sql), except nothing is measured
-- against a route that is not mandatory.
create or replace function public.trip_route_watch_points()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_trip_id uuid;
  v_trip public.trips;
  v_path extensions.geography;
  v_source text;
  v_threshold double precision;
  v_streak integer := public.route_deviation_streak();
  v_since timestamptz;
  v_watch public.trip_route_watch;
  v_point record;
begin
  for v_trip_id in select distinct p.trip_id from new_points p loop
    select * into v_trip from public.trips t where t.id = v_trip_id;
    -- Between leaving the pickup and the end of the trip.
    continue when v_trip.status is null or v_trip.status not in ('in_transit', 'at_delivery', 'unloading');
    select r.path, r.path_source into v_path, v_source from public.trip_routes r
    where r.trip_id = v_trip_id and public.trip_route_mandatory(r.catalog_corridor_id, r.path_source);
    continue when v_path is null;
    v_threshold := public.route_deviation_threshold_m(v_source);
    select max(e.occurred_at) into v_since
    from public.trip_events e where e.trip_id = v_trip_id and e.event_type = 'loading_finished';

    insert into public.trip_route_watch (trip_id) values (v_trip_id) on conflict (trip_id) do nothing;
    select * into v_watch from public.trip_route_watch w where w.trip_id = v_trip_id for update;

    for v_point in
      select p.recorded_at, p.latitude, p.longitude, extensions.st_distance(v_path, p.location, false) as distance_m
      from new_points p
      where p.trip_id = v_trip_id
        and (v_watch.last_recorded_at is null or p.recorded_at > v_watch.last_recorded_at)
        and (v_since is null or p.recorded_at >= v_since)
      order by p.recorded_at
    loop
      if v_point.distance_m > v_threshold then
        v_watch.in_streak := 0;
        v_watch.in_since := null;
        if v_watch.out_streak = 0 then
          v_watch.out_since := v_point.recorded_at;
          v_watch.out_max_m := 0;
        end if;
        v_watch.out_streak := least(v_watch.out_streak + 1, 1000000);
        v_watch.out_max_m := greatest(v_watch.out_max_m, v_point.distance_m);
        if v_watch.deviation_id is not null then
          update public.trip_route_deviations
          set max_distance_m = greatest(max_distance_m, round(v_point.distance_m)::integer),
              last_distance_m = round(v_point.distance_m)::integer,
              last_lat = v_point.latitude,
              last_lng = v_point.longitude,
              last_recorded_at = v_point.recorded_at
          where id = v_watch.deviation_id;
        elsif v_watch.out_streak >= v_streak then
          insert into public.trip_route_deviations (
            trip_id, started_at, max_distance_m, last_distance_m, last_lat, last_lng, last_recorded_at,
            threshold_m, path_source
          ) values (
            v_trip_id, v_watch.out_since, round(v_watch.out_max_m)::integer, round(v_point.distance_m)::integer,
            v_point.latitude, v_point.longitude, v_point.recorded_at, round(v_threshold)::integer, v_source
          )
          returning id into v_watch.deviation_id;
          perform public.notify_route_deviation(v_trip, 'trip_route_deviation', v_watch.deviation_id, v_point.distance_m);
        end if;
      else
        v_watch.out_streak := 0;
        v_watch.out_since := null;
        v_watch.out_max_m := 0;
        if v_watch.deviation_id is not null then
          if v_watch.in_streak = 0 then
            v_watch.in_since := v_point.recorded_at;
          end if;
          v_watch.in_streak := v_watch.in_streak + 1;
          if v_watch.in_streak >= v_streak then
            update public.trip_route_deviations
            set ended_at = greatest(v_watch.in_since, started_at), end_reason = 'resumed'
            where id = v_watch.deviation_id;
            perform public.notify_route_deviation(v_trip, 'trip_route_resumed', v_watch.deviation_id, v_point.distance_m);
            v_watch.deviation_id := null;
            v_watch.in_streak := 0;
            v_watch.in_since := null;
          end if;
        end if;
      end if;
      v_watch.last_recorded_at := v_point.recorded_at;
    end loop;

    update public.trip_route_watch w
    set last_recorded_at = v_watch.last_recorded_at,
        out_streak = v_watch.out_streak,
        out_since = v_watch.out_since,
        out_max_m = v_watch.out_max_m,
        in_streak = v_watch.in_streak,
        in_since = v_watch.in_since,
        deviation_id = v_watch.deviation_id
    where w.trip_id = v_trip_id;
  end loop;
  return null;
end;
$$;

-- ---------------------------------------------------------------------------
-- The road of a trip
-- ---------------------------------------------------------------------------
-- As AWS2, except a direct route is asked for only before the trip leaves.
create or replace function public.request_trip_route_path(p_trip_id uuid)
returns table (assigned_at timestamptz, points jsonb, truck jsonb, provider text)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_trip public.trips;
  v_route public.trip_routes;
begin
  select * into v_trip from public.trips t where t.id = p_trip_id;
  -- coalesce: a caller with no company, unit or operator makes it null.
  if not found or not coalesce(
    v_trip.carrier_company_id = public.auth_fleet_company_id()
    or v_trip.business_unit_id = any (public.auth_business_unit_ids()::uuid[])
    or (v_trip.operator_id is not null and v_trip.operator_id = public.auth_operator_id())
    or public.is_admin(),
    false
  ) then
    raise exception 'trip not found' using errcode = '42501';
  end if;
  if v_trip.status = 'cancelled' then
    return;
  end if;
  update public.trip_routes r
  set path_requested_at = now()
  where r.trip_id = v_trip.id
    -- X8: a route without a corridor is drawn before leaving or not at all.
    and (r.catalog_corridor_id is not null or v_trip.status in ('pending_assignment', 'assigned'))
    and case
      when r.path_provider in ('aws', 'here') then false
      when r.path_provider = 'google' then
        v_trip.status in ('pending_assignment', 'assigned')
        and (r.path_requested_at is null or r.path_requested_at < now() - interval '1 hour')
      else r.path_requested_at is null or r.path_requested_at < now() - interval '10 minutes'
    end
  returning r.* into v_route;
  if not found then
    return;
  end if;
  return query
  select v_route.assigned_at,
         coalesce(jsonb_agg(jsonb_build_object('lat', extensions.st_y(d.geom), 'lng', extensions.st_x(d.geom)) order by d.path[1]), '[]'::jsonb),
         public.trip_route_truck(v_trip.id),
         v_route.path_provider
  from extensions.st_dumppoints(public.trip_route_approximate_line(v_trip.load_id, v_route.segments)) d;
end;
$$;

-- As AWS2, plus the kilometres, and what a direct route takes from its road.
drop function public.store_trip_route_path_service(uuid, timestamptz, text, text, jsonb, bigint, timestamptz);
create function public.store_trip_route_path_service(
  p_trip_id uuid,
  p_assigned_at timestamptz,
  p_polyline text,
  p_provider text default 'google',
  p_truck jsonb default null,
  p_tolls_cents bigint default null,
  p_tolls_at timestamptz default null,
  p_distance_m double precision default null
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_line extensions.geometry;
  v_load public.loads;
  v_status public.trip_status;
  v_vehicle_id uuid;
  v_km numeric;
begin
  if (select auth.role()) is distinct from 'service_role' then
    raise exception 'service role required' using errcode = '42501';
  end if;
  if p_provider is null or p_provider not in ('aws', 'here', 'google')
     or (p_provider in ('aws', 'here')) <> (p_truck is not null)
     or (p_tolls_cents is null) <> (p_tolls_at is null)
     or (p_tolls_cents is not null and (p_provider = 'google' or p_tolls_cents < 0))
     or (p_distance_m is not null and not (p_distance_m > 0 and p_distance_m < 20000000)) then
    raise exception 'invalid trace' using errcode = '22023';
  end if;
  if p_polyline is null or char_length(p_polyline) not between 2 and 200000 then
    raise exception 'invalid polyline' using errcode = '22023';
  end if;
  begin
    v_line := extensions.st_setsrid(extensions.st_linefromencodedpolyline(p_polyline, 5), 4326);
  exception when others then
    raise exception 'invalid polyline' using errcode = '22023';
  end;
  select l.* into v_load from public.loads l join public.trips t on t.load_id = l.id where t.id = p_trip_id;
  if not found then
    return false;
  end if;
  if v_line is null or extensions.st_npoints(v_line) < 2
     or extensions.st_xmin(v_line::extensions.box3d) < -180 or extensions.st_xmax(v_line::extensions.box3d) > 180
     or extensions.st_ymin(v_line::extensions.box3d) < -90 or extensions.st_ymax(v_line::extensions.box3d) > 90
     or public.road_haversine_km(extensions.st_y(extensions.st_startpoint(v_line)), extensions.st_x(extensions.st_startpoint(v_line)),
                                 v_load.origin_lat, v_load.origin_lng) > 25
     or public.road_haversine_km(extensions.st_y(extensions.st_endpoint(v_line)), extensions.st_x(extensions.st_endpoint(v_line)),
                                 v_load.destination_lat, v_load.destination_lng) > 25 then
    raise exception 'invalid polyline' using errcode = '22023';
  end if;
  -- FOR SHARE: the trip cannot leave, nor its unit be edited, between these
  -- checks and the update. The order of assign_trip: trip, unit, route.
  select t.status, t.vehicle_id into v_status, v_vehicle_id from public.trips t where t.id = p_trip_id for share;
  perform 1 from public.vehicles v where v.id = v_vehicle_id for share;
  if p_provider in ('aws', 'here') and p_truck is distinct from public.trip_route_truck(p_trip_id) then
    return false;
  end if;
  -- X8: the kilometres the provider counted; without them (a trace cached
  -- before X8), the length of its line.
  v_km := greatest(0.1, round((coalesce(p_distance_m, extensions.st_length(v_line::extensions.geography)) / 1000)::numeric, 1));
  update public.trip_routes r
  set path_source = 'road',
      path_polyline = p_polyline,
      path = extensions.st_simplify(v_line, 0.0005)::extensions.geography,
      path_provider = p_provider,
      path_truck = p_truck,
      path_tolls_cents = p_tolls_cents,
      path_tolls_at = p_tolls_at,
      -- The same road again keeps its version: what the operator sees is still it.
      path_drawn_at = case when r.path_polyline is distinct from p_polyline or r.path_drawn_at is null
                           then clock_timestamp() else r.path_drawn_at end,
      -- After Google's, a truck's provider is asked again an hour later at the soonest.
      path_requested_at = case when p_provider = 'google' then now() end,
      -- X8: without a corridor the road is all the route has, so its
      -- kilometres and tolls are the route's; and another road than the one
      -- the operator confirmed is confirmed again. A corridor keeps its own.
      distance_km = case when r.catalog_corridor_id is null then v_km else r.distance_km end,
      tolls_cents = case when r.catalog_corridor_id is null then coalesce(p_tolls_cents, 0) else r.tolls_cents end,
      tolls_missing = case when r.catalog_corridor_id is null then p_tolls_cents is null else r.tolls_missing end,
      segments = case when r.catalog_corridor_id is null
                      then public.trip_route_direct_segments(r.trip_id, v_load, v_km, p_tolls_cents)
                      else r.segments end,
      acknowledged_at = case when r.catalog_corridor_id is null and r.path_polyline is distinct from p_polyline
                             then null else r.acknowledged_at end,
      acknowledged_by = case when r.catalog_corridor_id is null and r.path_polyline is distinct from p_polyline
                             then null else r.acknowledged_by end
  where r.trip_id = p_trip_id
    and r.assigned_at = p_assigned_at
    and (r.catalog_corridor_id is not null or v_status in ('pending_assignment', 'assigned'))
    and (
      r.path_source is distinct from 'road'
      or (p_provider in ('aws', 'here') and r.path_provider = 'google' and v_status in ('pending_assignment', 'assigned'))
    );
  if not found then
    return false;
  end if;
  -- The streaks were measured against the old trace (and its threshold):
  -- the next positions start them again against this one.
  perform public.trip_route_watch_reset(p_trip_id);
  return true;
end;
$$;

revoke all on function public.store_trip_route_path_service(uuid, timestamptz, text, text, jsonb, bigint, timestamptz, double precision)
  from public, anon, authenticated;
grant execute on function public.store_trip_route_path_service(uuid, timestamptz, text, text, jsonb, bigint, timestamptz, double precision)
  to service_role;

-- ---------------------------------------------------------------------------
-- The cache keeps the kilometres too
-- ---------------------------------------------------------------------------
alter table public.route_path_cache
  add column distance_m double precision constraint route_path_cache_distance_range check (distance_m > 0);

-- As W5 (20261212000000_truck_route.sql), plus distanceM (null for a trace cached before X8).
create or replace function public.get_route_path_service(p_key text)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if (select auth.role()) is distinct from 'service_role' then
    raise exception 'service role required' using errcode = '42501';
  end if;
  return (
    select jsonb_build_object(
      'polyline', c.polyline, 'provider', c.provider, 'tollsCents', c.tolls_cents,
      'distanceM', c.distance_m, 'fetchedAt', c.fetched_at
    )
    from public.route_path_cache c
    where c.cache_key = p_key and c.fetched_at > now() - interval '30 days'
  );
end;
$$;

drop function public.put_route_path_service(text, text, text, bigint);
create function public.put_route_path_service(
  p_key text,
  p_polyline text,
  p_provider text default 'google',
  p_tolls_cents bigint default null,
  p_distance_m double precision default null
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if (select auth.role()) is distinct from 'service_role' then
    raise exception 'service role required' using errcode = '42501';
  end if;
  insert into public.route_path_cache (cache_key, polyline, provider, tolls_cents, distance_m)
  values (p_key, p_polyline, p_provider, p_tolls_cents, p_distance_m)
  on conflict (cache_key) do update
  set polyline = excluded.polyline, provider = excluded.provider, tolls_cents = excluded.tolls_cents,
      distance_m = excluded.distance_m, fetched_at = now();
end;
$$;

revoke all on function public.put_route_path_service(text, text, text, bigint, double precision) from public, anon, authenticated;
grant execute on function public.put_route_path_service(text, text, text, bigint, double precision) to service_role;

-- ---------------------------------------------------------------------------
-- Novedades
-- ---------------------------------------------------------------------------
insert into public.changelog_entries (summary, merged_at) values
  ('Todos los viajes tienen ruta obligatoria.', '2026-12-15 18:00:00-06');
