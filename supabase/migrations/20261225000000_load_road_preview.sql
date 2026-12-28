-- X13 · The road of a load before it has a trip (D31-E5; docs/plan-ajustes.md §2, X13).
--   The load detail drew its route joining points with straight lines, which
--   on a street map look like roads that do not exist. Now `trip-route-path`
--   also takes a load and answers its road, drawn for the kind of unit and
--   the weight the load asks for: through the points of the corridor the
--   catalog gives the load, or from the pickup to the delivery without one.
--
--   * request_load_route_path runs as the CALLER (security invoker): whoever
--     can read the load may ask, by the same policies, and nobody else. A
--     client reads its brokered loads through client_loads.
--   * load_route_points_service (service role) answers the points and the
--     truck. They are not given to the client: only the road is.
--   * load_route_plan is the rule of T1 for a toll class. trip_route_plan is
--     now that rule for the class of a unit; what it answers does not change.
--   * Nothing is stored with the load: the road comes from the provider or
--     from route_path_cache (30 days). The trip gets its own when it is
--     assigned, as before.
--   No table, policy nor role is new.

-- The body of trip_route_plan (20261206000300_trip_routes.sql), for a class.
create function public.load_route_plan(p_load_id uuid, p_carrier_company_id uuid, p_toll_class public.toll_vehicle_class)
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
    select p_toll_class as toll_class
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

create or replace function public.trip_route_plan(p_load_id uuid, p_carrier_company_id uuid, p_vehicle_id uuid)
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
  select * from public.load_route_plan(p_load_id, p_carrier_company_id, public.vehicle_toll_class(p_vehicle_id));
$$;

-- The truck a load asks for, in the shape of trip_route_truck. Its axles are
-- the default of the kind. Mirror: loadAxleCount (packages/shared/src/roads/load-route.ts).
create function public.load_route_truck(p_load_id uuid)
returns jsonb
language sql
stable
set search_path = ''
as $$
  select jsonb_build_object(
    'kind', case when l.unit_type::text in ('rabon', 'pickup_3_5t', 'torton') then 'rigid' else 'tractor' end,
    'unitType', l.unit_type,
    'axles', case when l.unit_type::text in ('rabon', 'pickup_3_5t') then 2
                  when l.unit_type::text = 'torton' then 3
                  else 5 end,
    'cargoKg', l.weight_kg,
    'hazmat', 'hazmat_permit' = any (l.special_requirements)
  )
  from public.loads l
  where l.id = p_load_id;
$$;

revoke all on function public.load_route_plan(uuid, uuid, public.toll_vehicle_class)
  from public, anon, authenticated, service_role;
revoke all on function public.load_route_truck(uuid) from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- RPC (the caller's own rights): may I ask for the road of this load?
-- ---------------------------------------------------------------------------
-- Answers the caller's carrier company, whose road preferences apply, or null
-- (a client, an admin, Logística). 42501 for a load the caller cannot read,
-- the same as one that does not exist.
create function public.request_load_route_path(p_load_id uuid)
returns uuid
language plpgsql
stable
security invoker
set search_path = ''
as $$
begin
  if not exists (select 1 from public.loads l where l.id = p_load_id)
     and not exists (select 1 from public.client_loads() c where c.id = p_load_id) then
    raise exception 'load not found' using errcode = '42501';
  end if;
  return public.auth_carrier_company_id();
end;
$$;

revoke all on function public.request_load_route_path(uuid) from public, anon;
grant execute on function public.request_load_route_path(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- RPC (service role): the points of the road, and the truck
-- ---------------------------------------------------------------------------
-- After request_load_route_path, for the company it answered. No row when the
-- load has no two different points.
create function public.load_route_points_service(p_load_id uuid, p_carrier_company_id uuid default null)
returns table (points jsonb, truck jsonb)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_truck jsonb := public.load_route_truck(p_load_id);
  v_segments jsonb;
begin
  if (select auth.role()) is distinct from 'service_role' then
    raise exception 'service role required' using errcode = '42501';
  end if;
  if v_truck is null then
    return;
  end if;
  select p.segments into v_segments
  from public.load_route_plan(p_load_id, p_carrier_company_id,
                              ('c' || (v_truck ->> 'axles'))::public.toll_vehicle_class) p;
  return query
  select jsonb_agg(jsonb_build_object('lat', extensions.st_y(d.geom), 'lng', extensions.st_x(d.geom)) order by d.path[1]),
         v_truck
  from extensions.st_dumppoints(public.trip_route_approximate_line(p_load_id, coalesce(v_segments, '[]'::jsonb))) d
  having count(*) >= 2;
end;
$$;

revoke all on function public.load_route_points_service(uuid, uuid) from public, anon, authenticated;
grant execute on function public.load_route_points_service(uuid, uuid) to service_role;

insert into public.changelog_entries (summary, merged_at) values
  ('La carga muestra su ruta por carretera antes de asignar.', '2026-12-16 18:00:00-06');
