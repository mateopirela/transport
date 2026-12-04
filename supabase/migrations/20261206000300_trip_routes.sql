-- T1 · The assigned route of a trip (D31-E1; plan-ajustes.md §2, T1).
--   The route the platform gives a trip stops being a suggestion: it is
--   stored with the trip when the trip is assigned, the operator confirms it
--   before leaving and follows it.
--
--   * trip_routes: one row per trip with a corridor of the road catalog (H4)
--     and a COPY of its segments at that moment, in travel order (the catalog
--     is edited by admins and has no versions). Read by the carrier staff of
--     the trip (the Gerente, a Coordinador of its business unit), its
--     operator and the admins; written only by the RPCs below.
--   * trip_route_plan(): which corridor a load follows for a carrier and a
--     unit. The rule of suggestRoute (packages/shared/src/roads/suggest.ts),
--     in SQL, so the route is chosen by the platform and not by the client:
--     corridors whose areas contain the load's origin and destination (in
--     either direction if bidirectional) compete; those with a segment the
--     carrier avoids drop out unless all have one; the rest are ranked by
--     tolls for the unit's class (only when every competitor's total is
--     complete) plus the risk penalty minus the preferred bonus, then the
--     shorter distance, then the code.
--   * assign_trip stores the route (or removes it when no corridor covers
--     the pair). A new operator, corridor or direction, or any change in the
--     road (a segment added, removed or edited: name, highway, ends, length)
--     clears the confirmation.
--   * acknowledge_trip_route(trip): the trip's operator confirms the route
--     ("Seguiré la ruta asignada"). Idempotent.
--   * record_trip_event('departed') needs the confirmation WHEN THE TRIP HAS
--     A ROUTE. A trip without a row here (no corridor for its pair, or
--     assigned before this migration) leaves as before, and a trip already
--     under way never reaches that check again. Nothing is backfilled.
--
--   Lock order: the trip row, then its trip_routes row (assign_trip,
--   acknowledge_trip_route and record_trip_event all lock the trip first).

-- ---------------------------------------------------------------------------
-- trip_routes
-- ---------------------------------------------------------------------------
create table public.trip_routes (
  trip_id uuid primary key references public.trips (id) on delete cascade,
  corridor_id uuid not null references public.road_corridors (id) on delete restrict,
  -- Copied: the corridor may be renamed or archived later.
  corridor_code text not null,
  corridor_name text not null,
  -- The corridor is run from its destination to its origin.
  reversed boolean not null,
  distance_km numeric(7, 1) not null constraint trip_routes_distance_range check (distance_km > 0),
  toll_class public.toll_vehicle_class not null,
  -- Sum of the known tolls of the class; tolls_missing: it is a floor.
  tolls_cents bigint not null constraint trip_routes_tolls_range check (tolls_cents >= 0),
  tolls_missing boolean not null,
  -- The segments in travel order: [{ id, code, name, highway, from: { city,
  -- state, lat, lng }, to: { … }, distanceKm, isToll, tollCents, dataStatus }].
  -- Mirror: AssignedRouteSegment in @transport/shared.
  segments jsonb not null constraint trip_routes_segments_list check (
    jsonb_typeof(segments) = 'array' and jsonb_array_length(segments) between 1 and 100
  ),
  assigned_at timestamptz not null default now(),
  acknowledged_at timestamptz,
  -- Who confirmed it; no foreign key, so erasing an account keeps the row.
  acknowledged_by uuid,
  constraint trip_routes_acknowledgement check ((acknowledged_at is null) = (acknowledged_by is null))
);

comment on table public.trip_routes is
  'The route assigned to a trip (D31-E1): a corridor of the road catalog and a copy of its segments when the trip was assigned, and when its operator confirmed it. Written only by assign_trip and acknowledge_trip_route.';

create index trip_routes_corridor_id_idx on public.trip_routes (corridor_id);

revoke all on table public.trip_routes from anon, authenticated;
grant select on table public.trip_routes to authenticated;

alter table public.trip_routes enable row level security;

-- The carrier side of the trip and the admins. The inner read of trips is
-- filtered by trips_select too; the conditions here leave the client out
-- (the route is the carrier's operation). No insert, update or delete
-- policy: only the RPCs write.
create policy trip_routes_select
on public.trip_routes
for select
to authenticated
using (
  exists (
    select 1 from public.trips t
    where t.id = trip_routes.trip_id
      and (
        t.carrier_company_id = (select public.auth_fleet_company_id())
        or t.business_unit_id = any ((select public.auth_business_unit_ids())::uuid[])
        or (t.operator_id is not null and t.operator_id = (select public.auth_operator_id()))
        or (select public.is_admin())
      )
  )
);

-- ---------------------------------------------------------------------------
-- Helpers of the plan (internal: called by assign_trip as its owner)
-- ---------------------------------------------------------------------------

-- Great-circle distance in km. Mirror: haversineKm (packages/shared/src/geo.ts).
create function public.road_haversine_km(
  p_lat1 double precision, p_lng1 double precision, p_lat2 double precision, p_lng2 double precision
)
returns double precision
language sql
immutable
set search_path = ''
as $$
  select 2 * 6371.0088 * asin(least(1, sqrt(
    power(sin(radians(p_lat2 - p_lat1) / 2), 2)
    + cos(radians(p_lat1)) * cos(radians(p_lat2)) * power(sin(radians(p_lng2 - p_lng1) / 2), 2)
  )));
$$;

-- Whether an hour of the day (0–24, minutes as a fraction) falls in a band;
-- from > to crosses midnight. Mirror: inHourBand.
create function public.road_in_hour_band(p_hour numeric, p_from smallint, p_to smallint)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select case when p_from < p_to then p_hour >= p_from and p_hour < p_to
              else p_hour >= p_from or p_hour < p_to end;
$$;

-- Whether a crossing between two instants touches a risk band (hours of
-- Mexico City): the start, every whole hour after it and the end are sampled.
-- Mirror: crossesBand.
create function public.road_crosses_band(p_enter timestamptz, p_exit timestamptz, p_from smallint, p_to smallint)
returns boolean
language sql
stable
set search_path = ''
as $$
  select greatest(p_exit, p_enter) - p_enter >= interval '24 hours'
    or exists (
      select 1
      from generate_series(p_enter, greatest(p_exit, p_enter), interval '1 hour') g (t)
      where public.road_in_hour_band(
        extract(hour from g.t at time zone 'America/Mexico_City')
          + extract(minute from g.t at time zone 'America/Mexico_City') / 60.0,
        p_from, p_to
      )
    )
    or public.road_in_hour_band(
      extract(hour from greatest(p_exit, p_enter) at time zone 'America/Mexico_City')
        + extract(minute from greatest(p_exit, p_enter) at time zone 'America/Mexico_City') / 60.0,
      p_from, p_to
    );
$$;

-- The toll class of a unit: its axles, or the default of its kind and body
-- (rabón and 3.5 t 2, torton 3, other rigid trucks 3, tractor-trailer 5),
-- clamped to C2 … C9. A missing unit counts as a tractor-trailer. Mirror:
-- vehicleAxles, defaultAxleCount and tollClassFor.
create function public.vehicle_toll_class(p_vehicle_id uuid)
returns public.toll_vehicle_class
language sql
stable
set search_path = ''
as $$
  select ('c' || least(9, greatest(2, coalesce(
    (select coalesce(
       v.axle_count,
       case
         when v.unit_type::text in ('rabon', 'pickup_3_5t') then 2
         when v.unit_type::text = 'torton' then 3
         when v.kind::text = 'rigid' then 3
         else 5
       end)
     from public.vehicles v where v.id = p_vehicle_id),
    5
  ))))::public.toll_vehicle_class;
$$;

-- Whether one end of a carrier's usual route is the load's: within 50 km
-- when the route keeps its point, else by city name. Mirror: sameEnd and
-- ROUTE_MATCH_RADIUS_KM (packages/shared/src/roads/catalog.ts).
create function public.road_route_end_matches(
  p_location extensions.geography, p_city text, p_lat double precision, p_lng double precision, p_load_city text
)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select case
    when p_location is not null then public.road_haversine_km(
      extensions.st_y(p_location::extensions.geometry), extensions.st_x(p_location::extensions.geometry),
      p_lat, p_lng
    ) <= 50
    else lower(btrim(p_city)) = lower(btrim(p_load_city))
  end;
$$;

-- The corridor a load follows for a carrier company and a unit, with its
-- segments in travel order; no row when no corridor of the catalog covers
-- the pair. See the header for the rule.
create function public.trip_route_plan(p_load_id uuid, p_carrier_company_id uuid, p_vehicle_id uuid)
returns table (
  corridor_id uuid,
  corridor_code text,
  corridor_name text,
  reversed boolean,
  distance_km numeric,
  toll_class public.toll_vehicle_class,
  tolls_cents bigint,
  tolls_missing boolean,
  segments jsonb
)
language sql
stable
set search_path = ''
as $$
  with ld as (
    select l.origin_lat, l.origin_lng, l.origin_city, l.destination_lat, l.destination_lng, l.destination_city,
           l.pickup_window_start
    from public.loads l
    where l.id = p_load_id
  ),
  cls as (
    select public.vehicle_toll_class(p_vehicle_id) as toll_class
  ),
  today as (
    select (now() at time zone 'America/Mexico_City')::date as d
  ),
  -- Corridors that cover the pair; forward wins when both directions do.
  candidate as (
    select c.id, c.code, c.name, not m.forward as reversed
    from public.road_corridors c
    cross join ld
    cross join lateral (
      select public.road_haversine_km(ld.origin_lat, ld.origin_lng, c.origin_lat, c.origin_lng) <= c.origin_radius_km
               and public.road_haversine_km(ld.destination_lat, ld.destination_lng, c.destination_lat, c.destination_lng)
                   <= c.destination_radius_km as forward,
             c.bidirectional
               and public.road_haversine_km(ld.origin_lat, ld.origin_lng, c.destination_lat, c.destination_lng)
                   <= c.destination_radius_km
               and public.road_haversine_km(ld.destination_lat, ld.destination_lng, c.origin_lat, c.origin_lng)
                   <= c.origin_radius_km as backward
    ) m
    where c.archived_at is null
      and (m.forward or m.backward)
      and exists (select 1 from public.road_corridor_segments cs where cs.corridor_id = c.id)
      -- A corridor with an archived segment cannot be followed (as road_catalog).
      and not exists (
        select 1 from public.road_corridor_segments cs
        join public.road_segments s on s.id = cs.segment_id
        where cs.corridor_id = c.id and s.archived_at is not null
      )
  ),
  -- The carrier's preferences that apply to the load: those for every route
  -- and those of its usual routes the load follows, in either direction. A
  -- route's own preference wins over the general one; between two routes'
  -- own, "avoid" wins.
  preference as (
    select distinct on (p.segment_id) p.segment_id, p.preference
    from public.carrier_road_preferences p
    left join public.carrier_routes r on r.id = p.carrier_route_id
    cross join ld
    where p.company_id = p_carrier_company_id
      and p.archived_at is null
      and (
        p.carrier_route_id is null
        or (
          r.archived_at is null
          and (
            (public.road_route_end_matches(r.origin_location, r.origin_city, ld.origin_lat, ld.origin_lng, ld.origin_city)
             and public.road_route_end_matches(r.destination_location, r.destination_city, ld.destination_lat,
                                               ld.destination_lng, ld.destination_city))
            or (public.road_route_end_matches(r.origin_location, r.origin_city, ld.destination_lat,
                                              ld.destination_lng, ld.destination_city)
                and public.road_route_end_matches(r.destination_location, r.destination_city, ld.origin_lat,
                                                  ld.origin_lng, ld.origin_city))
          )
        )
      )
    -- Two usual routes that both match the load may disagree on a segment:
    -- "avoid" wins, whatever their order (as preferencesForLoad).
    order by p.segment_id, (p.carrier_route_id is not null) desc, (p.preference = 'avoid') desc, p.id
  ),
  -- Each candidate's segments in travel order, with the km at which the
  -- truck leaves each one.
  ordered as (
    select k.id as corridor_id, k.reversed, s.id as segment_id, s.code, s.name, s.highway, s.distance_km, s.is_toll,
           s.data_status,
           case when k.reversed then s.to_city else s.from_city end as from_city,
           case when k.reversed then s.to_state else s.from_state end as from_state,
           case when k.reversed then s.to_lat else s.from_lat end as from_lat,
           case when k.reversed then s.to_lng else s.from_lng end as from_lng,
           case when k.reversed then s.from_city else s.to_city end as to_city,
           case when k.reversed then s.from_state else s.to_state end as to_state,
           case when k.reversed then s.from_lat else s.to_lat end as to_lat,
           case when k.reversed then s.from_lng else s.to_lng end as to_lng,
           row_number() over w as position,
           sum(s.distance_km) over w as km_exit
    from candidate k
    join public.road_corridor_segments cs on cs.corridor_id = k.id
    join public.road_segments s on s.id = cs.segment_id
    window w as (partition by k.id order by case when k.reversed then -cs.seq else cs.seq end)
  ),
  -- Leaving when the pickup window opens, at the matching's average truck
  -- speed (60 km/h: ESTIMATED_TRUCK_SPEED_KMH).
  timed as (
    select o.*,
           ld.pickup_window_start + make_interval(secs => ((o.km_exit - o.distance_km) / 60.0 * 3600)::double precision)
             as enter_at,
           ld.pickup_window_start + make_interval(secs => (o.km_exit / 60.0 * 3600)::double precision) as exit_at,
           -- The current tariff of the class: null when the segment charges
           -- and the tariff is unknown, 0 when it does not charge.
           case when o.is_toll then (
             select t.amount_cents
             from public.road_segment_tolls t, today, cls
             where t.segment_id = o.segment_id and t.vehicle_class = cls.toll_class and t.valid_from <= today.d
             order by t.valid_from desc
             limit 1
           ) else 0 end as toll_cents,
           (select p.preference from preference p where p.segment_id = o.segment_id) as preference
    from ordered o
    cross join ld
  ),
  costed as (
    select t.*,
           -- One penalty per segment, its worst risk crossed (ROUTE_RISK_PENALTY_MXN).
           coalesce((
             select max(case r.level::text when 'high' then 2000 when 'medium' then 500 else 0 end)
             from public.road_segment_risks r
             where r.segment_id = t.segment_id and r.archived_at is null
               and public.road_crosses_band(t.enter_at, t.exit_at, r.from_hour, r.to_hour)
           ), 0) as risk_penalty
    from timed t
  ),
  route as (
    select c.corridor_id,
           bool_or(c.reversed) as reversed,
           sum(c.distance_km) as distance_km,
           coalesce(sum(c.toll_cents), 0)::bigint as tolls_cents,
           bool_or(c.toll_cents is null) as tolls_missing,
           count(*) filter (where c.preference = 'avoid') as avoided,
           count(*) filter (where c.preference = 'prefer') as preferred,
           sum(c.risk_penalty) as risk_penalty,
           jsonb_agg(jsonb_build_object(
             'id', c.segment_id,
             'code', c.code,
             'name', case when c.reversed then c.from_city || ' – ' || c.to_city else c.name end,
             'highway', c.highway,
             'from', jsonb_build_object('city', c.from_city, 'state', c.from_state, 'lat', c.from_lat, 'lng', c.from_lng),
             'to', jsonb_build_object('city', c.to_city, 'state', c.to_state, 'lat', c.to_lat, 'lng', c.to_lng),
             'distanceKm', c.distance_km,
             'isToll', c.is_toll,
             'tollCents', c.toll_cents,
             'dataStatus', c.data_status
           ) order by c.position) as segments
    from costed c
    group by c.corridor_id
  ),
  -- Those that avoid nothing, or all of them when none does.
  pool as (
    select r.*, bool_and(not r.tolls_missing) over () as tolls_comparable
    from route r
    where r.avoided = 0 or not exists (select 1 from route x where x.avoided = 0)
  )
  select p.corridor_id, k.code, k.name, p.reversed, p.distance_km, cls.toll_class, p.tolls_cents, p.tolls_missing,
         p.segments
  from pool p
  join candidate k on k.id = p.corridor_id
  cross join cls
  order by p.avoided,
           -- In pesos (ROUTE_PREFERRED_BONUS_MXN = 1000). Tolls only count
           -- when every competitor's total is complete.
           (case when p.tolls_comparable then p.tolls_cents / 100.0 else 0 end) + p.risk_penalty - 1000 * p.preferred,
           p.distance_km,
           k.code collate "C"
  limit 1;
$$;

revoke all on function public.road_haversine_km(double precision, double precision, double precision, double precision)
  from public, anon, authenticated, service_role;
revoke all on function public.road_in_hour_band(numeric, smallint, smallint) from public, anon, authenticated, service_role;
revoke all on function public.road_crosses_band(timestamptz, timestamptz, smallint, smallint)
  from public, anon, authenticated, service_role;
revoke all on function public.vehicle_toll_class(uuid) from public, anon, authenticated, service_role;
revoke all on function public.road_route_end_matches(extensions.geography, text, double precision, double precision, text)
  from public, anon, authenticated, service_role;
revoke all on function public.trip_route_plan(uuid, uuid, uuid) from public, anon, authenticated, service_role;

-- What the operator confirms of a stored route: where it goes. Each segment
-- with its name, its highway, its two ends (city, state and point) and its
-- length, in order. The tolls and the status of the data are left out: a new
-- tariff, or another unit's class, changes the cost and not the road.
create function public.trip_route_path(p_segments jsonb)
returns jsonb
language sql
immutable
set search_path = ''
as $$
  select coalesce(jsonb_agg(s - 'tollCents' - 'dataStatus' order by n), '[]'::jsonb)
  from jsonb_array_elements(p_segments) with ordinality x (s, n);
$$;

revoke all on function public.trip_route_path(jsonb) from public, anon, authenticated, service_role;

-- Stores the route of a trip that is being assigned, or removes it when no
-- corridor covers its pair. The confirmation survives only when the operator,
-- the corridor, the direction and the road itself (trip_route_path: every
-- segment with its name, highway, ends and length) are all the same: if an
-- admin edited a segment of the corridor since, even keeping its id, the
-- operator confirms the route again.
-- Internal: assign_trip calls it under the trip's lock, after authorizing.
create function public.trip_route_store(p_trip public.trips, p_vehicle_id uuid, p_operator_changed boolean)
returns void
language plpgsql
set search_path = ''
as $$
declare
  v_plan record;
begin
  select * into v_plan from public.trip_route_plan(p_trip.load_id, p_trip.carrier_company_id, p_vehicle_id);
  if not found then
    delete from public.trip_routes where trip_id = p_trip.id;
    return;
  end if;

  insert into public.trip_routes as r (
    trip_id, corridor_id, corridor_code, corridor_name, reversed, distance_km, toll_class, tolls_cents,
    tolls_missing, segments
  ) values (
    p_trip.id, v_plan.corridor_id, v_plan.corridor_code, v_plan.corridor_name, v_plan.reversed, v_plan.distance_km,
    v_plan.toll_class, v_plan.tolls_cents, v_plan.tolls_missing, v_plan.segments
  )
  on conflict (trip_id) do update
  set corridor_id = excluded.corridor_id,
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

revoke all on function public.trip_route_store(public.trips, uuid, boolean) from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- assign_trip
-- ---------------------------------------------------------------------------

-- Same as R4 (20261112210100_trip_document_gate.sql), except the trip gets
-- its assigned route (D31-E1) once the assignment is written: the corridor
-- of the catalog for the load, the carrier and the unit, with a copy of its
-- segments (trip_route_store). Authorization, locks, checks and the event
-- are unchanged.
create or replace function public.assign_trip(p_trip_id uuid, p_vehicle_id uuid, p_operator_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_trip public.trips;
  v_is_admin boolean := public.is_admin();
  -- The manager and the admin may use any unit and operator of the company,
  -- and the trip moves to the unit's business unit; a coordinator only those
  -- of the trip's business unit.
  v_any_unit boolean;
  v_operator public.operators;
  v_unit_id uuid;
  v_kind public.vehicle_kind;
  v_previous uuid;
begin
  if not v_is_admin and not exists (
    select 1 from public.trips t
    where t.id = p_trip_id
      and t.carrier_company_id = public.auth_carrier_company_id()
      and public.can_operate_unit(t.business_unit_id)
  ) then
    raise exception 'trip not found' using errcode = '42501';
  end if;
  select * into v_trip from public.trips where id = p_trip_id for update;
  -- Re-checked under the lock: the manager may have moved it meanwhile.
  if not found or not (v_is_admin or public.can_operate_unit(v_trip.business_unit_id)) then
    raise exception 'trip not found' using errcode = '42501';
  end if;
  v_any_unit := v_is_admin or v_trip.carrier_company_id = public.auth_fleet_company_id();
  if v_trip.status not in ('pending_assignment', 'assigned') then
    raise exception 'cannot assign a trip in status %', v_trip.status using errcode = '55000';
  end if;
  if not v_is_admin and not public.lock_company_approved(v_trip.carrier_company_id) then
    raise exception 'company is not approved' using errcode = '42501';
  end if;

  -- Operator first, then units: the same order as archiving an operator
  -- (operators_release_vehicles), so the two never deadlock. Only operators
  -- with an account can record the trip.
  select o.* into v_operator from public.operators o
  where o.id = p_operator_id and o.company_id = v_trip.carrier_company_id
    and (v_any_unit or o.business_unit_id = v_trip.business_unit_id)
    and o.archived_at is null and o.profile_id is not null
  for share;
  if not found then
    raise exception 'operator not found or without account' using errcode = '22023';
  end if;
  v_previous := v_trip.vehicle_id;
  if v_previous is null then
    select o.vehicle_id into v_previous from public.offers o where o.id = v_trip.offer_id;
  end if;
  perform 1 from public.vehicles v
  where v.id in (p_vehicle_id, v_previous) and v.company_id = v_trip.carrier_company_id
  order by v.id
  for update;
  select v.business_unit_id, v.kind into v_unit_id, v_kind from public.vehicles v
  where v.id = p_vehicle_id and v.company_id = v_trip.carrier_company_id and v.archived_at is null
    and (v_any_unit or v.business_unit_id = v_trip.business_unit_id);
  if not found then
    raise exception 'vehicle not found' using errcode = '22023';
  end if;
  -- G5: under the unit lock, which release_vehicle and the cancellation take too.
  if public.vehicle_pending_release(p_vehicle_id) then
    raise exception 'vehicle is pending release' using errcode = '55000';
  end if;
  -- R4 (D45): every required document of the unit, then of the operator.
  perform public.assert_vehicle_documents_ready(p_vehicle_id);
  perform public.assert_operator_documents_ready(v_operator.id);

  -- D16: a current license of the type the unit (and the cargo) needs. The
  -- catalog check above already asks for it; this keeps it a floor.
  if not public.operator_license_current(v_operator.id) then
    raise exception 'operator license is missing or expired: %', v_operator.full_name using errcode = '55000';
  end if;
  if v_operator.license_type is null or not exists (
    select 1 from public.license_unit_compatibility lc
    where lc.license_type = v_operator.license_type and lc.vehicle_kind = v_kind and lc.allowed
  ) then
    raise exception 'operator license is not suitable for this vehicle: %', v_operator.full_name
      using errcode = '55000';
  end if;
  if v_operator.license_type <> 'E' and exists (
    select 1 from public.loads l
    where l.id = v_trip.load_id and 'hazmat_permit' = any (l.special_requirements)
  ) then
    raise exception 'operator license is not suitable for hazardous cargo: %', v_operator.full_name
      using errcode = '55000';
  end if;

  update public.trips
  set status = 'assigned', vehicle_id = p_vehicle_id, operator_id = p_operator_id, assigned_at = now(),
      business_unit_id = v_unit_id
  where id = v_trip.id;

  insert into public.trip_events (trip_id, event_type, from_status, to_status, occurred_at, actor_id, actor_role)
  values (v_trip.id, 'assigned', v_trip.status, 'assigned', now(), (select auth.uid()), public.auth_role());

  -- D31-E1: the route the operator must follow, under the trip's lock.
  perform public.trip_route_store(v_trip, p_vehicle_id, v_trip.operator_id is distinct from p_operator_id);
end;
$$;

-- ---------------------------------------------------------------------------
-- RPC: the operator confirms the assigned route
-- ---------------------------------------------------------------------------

-- Only the operator assigned to the trip (lock_trip_as_operator: 42501 for
-- anyone else, nothing revealed), and only before leaving. Confirming twice
-- answers the first confirmation. A trip without a route has nothing to
-- confirm (55000). Returns when it was confirmed.
create function public.acknowledge_trip_route(p_trip_id uuid)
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
  if not found then
    raise exception 'the trip has no assigned route' using errcode = '55000';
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

revoke all on function public.acknowledge_trip_route(uuid) from public, anon;
grant execute on function public.acknowledge_trip_route(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- record_trip_event: same as I1 (20261110000100_cargo_insurance_terms.sql),
-- except the departure needs the operator's confirmation of the assigned
-- route when the trip has one (D31-E1). A trip without a row in trip_routes
-- leaves as before. Same signature.
-- ---------------------------------------------------------------------------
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
    -- that has one: without a corridor (or assigned before T1) nothing is asked.
    if exists (
      select 1 from public.trip_routes r where r.trip_id = v_trip.id and r.acknowledged_at is null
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
