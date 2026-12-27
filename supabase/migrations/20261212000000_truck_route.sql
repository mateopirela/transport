-- W5 · The assigned route drawn for a truck (D31-E3; plan-ola-w.md §1, W5).
--   The Edge Function `trip-route-path` asks HERE Routing first, as a truck
--   (dimensions, weight and axles), then Google Routes (a car) and, without
--   either, the trip keeps the approximate trace of T5.
--
--   * trip_routes says who drew a road trace (path_provider), for which truck
--     (path_truck) and the tolls HERE counted for its axles, with their date.
--     Only HERE's trace is shown as a truck's. `path_source` does not change:
--     `road` is still any trace by road, which is what the detection of T5
--     measures with its 5 km threshold.
--   * A trace for a truck is of THAT truck: before the trip leaves, assigning
--     another unit or editing the body or the axles of the one it has draws
--     it again, even on the same corridor.
--   * A trace of Google is asked for again, so HERE replaces it once its key
--     exists, but only before the trip leaves: the route of a truck that is
--     already on the road is not moved to another road (it would also raise
--     false alerts of leaving it).
--   * The cache keeps the provider and the tolls of each trace. Its key is
--     made of the provider, the truck's profile (with the weight) and the
--     points, by the Edge Function: a car's route is never a truck's.
--   No policy changes: trip_routes is read by whom it was (trip_routes_select)
--   and written only by the same RPCs.

-- ---------------------------------------------------------------------------
-- trip_routes
-- ---------------------------------------------------------------------------
alter table public.trip_routes
  add column path_provider text constraint trip_routes_path_provider_check check (path_provider in ('here', 'google')),
  add column path_truck jsonb,
  add column path_tolls_cents bigint constraint trip_routes_path_tolls_range check (path_tolls_cents >= 0),
  add column path_tolls_at timestamptz;

-- Every road trace stored until now is Google's.
update public.trip_routes set path_provider = 'google' where path_source = 'road';

alter table public.trip_routes
  add constraint trip_routes_path_provider_road check (
    (path_provider is not null) = (path_source is not null and path_source = 'road')
  ),
  add constraint trip_routes_path_truck_here check (
    (path_truck is not null) = (path_provider is not null and path_provider = 'here')
  ),
  add constraint trip_routes_path_tolls_complete check (
    (path_tolls_cents is null) = (path_tolls_at is null)
    and (path_tolls_cents is null or (path_provider is not null and path_provider = 'here'))
  );

comment on column public.trip_routes.path_source is
  'How the trace was drawn (T5): road (by the Edge Function trip-route-path; see path_provider) or approximate (the ends of the segments joined).';
comment on column public.trip_routes.path_provider is
  'Who drew a road trace (W5, D31-E3): here (for a truck: dimensions, weight and axles) or google (for a car). Null when approximate.';
comment on column public.trip_routes.path_truck is
  'The truck and load a trace of HERE was drawn for (trip_route_truck).';
comment on column public.trip_routes.path_tolls_cents is
  'Tolls HERE counted for the truck''s axles, in cents of MXN, at path_tolls_at; null when it gave none.';

-- The admin page reads the latest tolls of HERE against the catalog's.
create index trip_routes_path_tolls_at_idx on public.trip_routes (path_tolls_at desc) where path_tolls_at is not null;

-- ---------------------------------------------------------------------------
-- The truck of a trip
-- ---------------------------------------------------------------------------
-- What the profile of a truck is made from: its unit's kind, its body (a
-- tractor has none: the one the load asks for), its axles with the rule of
-- the tolls (vehicle_toll_class), the weight of the load and whether it is
-- hazardous. Mirror: TripTruck (packages/shared/src/roads/truck.ts).
create function public.trip_route_truck(p_trip_id uuid)
returns jsonb
language sql
stable
set search_path = ''
as $$
  select jsonb_build_object(
    'kind', v.kind,
    'unitType', coalesce(v.unit_type, l.unit_type),
    'axles', substr(public.vehicle_toll_class(t.vehicle_id)::text, 2)::integer,
    'cargoKg', l.weight_kg,
    'hazmat', 'hazmat_permit' = any (l.special_requirements)
  )
  from public.trips t
  join public.loads l on l.id = t.load_id
  left join public.vehicles v on v.id = t.vehicle_id
  where t.id = p_trip_id;
$$;

revoke all on function public.trip_route_truck(uuid) from public, anon, authenticated, service_role;

-- As T5 (20261207000100_route_deviation.sql), plus: a new trace forgets who
-- drew the old one, its truck and its tolls; and a trace for a truck is drawn
-- again when the trip is assigned with another truck. assign_trip writes the
-- trip before its route, so trip_route_truck already sees the new unit.
create or replace function public.trip_routes_approximate_path()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_line extensions.geometry;
begin
  if tg_op = 'INSERT' or new.segments is distinct from old.segments
     or (old.path_provider = 'here' and old.path_truck is distinct from public.trip_route_truck(new.trip_id)) then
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
    if tg_op = 'UPDATE' then
      perform public.trip_route_watch_reset(new.trip_id);
    end if;
  end if;
  return new;
end;
$$;

-- A unit whose body or axles are edited while a trip has not left: the trace
-- drawn for the truck as it was goes. Touching the segments fires the trigger
-- above, which compares the truck. On the road the route is not moved.
-- Locks: the unit (this update), then the route, as assign_trip does. The
-- trip's status needs no lock of its own: the departure takes the unit too,
-- in the same transaction (trips_restore_vehicle_availability), so either it
-- waits for this edit and leaves with the route already redrawn, or this edit
-- waited for it and sees that the trip has left. The trip is not locked here:
-- assign_trip takes it before the unit, and the two could deadlock
-- (85_truck_route_concurrency).
create function public.vehicles_redraw_truck_routes()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.trip_routes r
  set segments = r.segments
  from public.trips t
  where t.id = r.trip_id
    and t.vehicle_id = new.id
    and t.status in ('pending_assignment', 'assigned')
    and r.path_provider = 'here';
  return null;
end;
$$;

revoke all on function public.vehicles_redraw_truck_routes() from public, anon, authenticated, service_role;

create trigger vehicles_redraw_truck_routes
after update of kind, unit_type, axle_count on public.vehicles
for each row
when (old.kind is distinct from new.kind or old.unit_type is distinct from new.unit_type
      or old.axle_count is distinct from new.axle_count)
execute function public.vehicles_redraw_truck_routes();

-- ---------------------------------------------------------------------------
-- RPC: whether a trip needs its road trace, for which points and which truck
-- ---------------------------------------------------------------------------
-- As T5, with the same authorization, plus the truck and who drew the trace
-- it has. Nothing to do (no row) when the trace is already HERE's. A trace of
-- Google is asked for again at most once an hour and only before the trip
-- leaves (see the header); any other, every 10 minutes.
drop function public.request_trip_route_path(uuid);
create function public.request_trip_route_path(p_trip_id uuid)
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
    and case
      when r.path_provider = 'here' then false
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

revoke all on function public.request_trip_route_path(uuid) from public, anon;
grant execute on function public.request_trip_route_path(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- RPC (service role): stores the road trace
-- ---------------------------------------------------------------------------
-- As T5, plus the provider, the truck (only with HERE, and required) and the
-- tolls with their date. Both replace an approximate trace; only HERE
-- replaces one of Google, and only before the trip leaves. A trace for a
-- truck that is no longer the trip's (edited while HERE answered) is not
-- stored. The defaults keep
-- the function deployed before this migration working (Google's trace).
drop function public.store_trip_route_path_service(uuid, timestamptz, text);
create function public.store_trip_route_path_service(
  p_trip_id uuid,
  p_assigned_at timestamptz,
  p_polyline text,
  p_provider text default 'google',
  p_truck jsonb default null,
  p_tolls_cents bigint default null,
  p_tolls_at timestamptz default null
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
begin
  if (select auth.role()) is distinct from 'service_role' then
    raise exception 'service role required' using errcode = '42501';
  end if;
  if p_provider is null or p_provider not in ('here', 'google')
     or (p_provider = 'here') <> (p_truck is not null)
     or (p_tolls_cents is null) <> (p_tolls_at is null)
     or (p_tolls_cents is not null and (p_provider <> 'here' or p_tolls_cents < 0)) then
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
  if p_provider = 'here' and p_truck is distinct from public.trip_route_truck(p_trip_id) then
    return false;
  end if;
  update public.trip_routes r
  set path_source = 'road',
      path_polyline = p_polyline,
      path = extensions.st_simplify(v_line, 0.0005)::extensions.geography,
      path_provider = p_provider,
      path_truck = p_truck,
      path_tolls_cents = p_tolls_cents,
      path_tolls_at = p_tolls_at,
      -- After Google's, HERE is asked again an hour later at the soonest.
      path_requested_at = case when p_provider = 'google' then now() end
  where r.trip_id = p_trip_id
    and r.assigned_at = p_assigned_at
    and (
      r.path_source is distinct from 'road'
      or (p_provider = 'here' and r.path_provider = 'google' and v_status in ('pending_assignment', 'assigned'))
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

revoke all on function public.store_trip_route_path_service(uuid, timestamptz, text, text, jsonb, bigint, timestamptz)
  from public, anon, authenticated;
grant execute on function public.store_trip_route_path_service(uuid, timestamptz, text, text, jsonb, bigint, timestamptz)
  to service_role;

-- ---------------------------------------------------------------------------
-- The cache of road traces
-- ---------------------------------------------------------------------------
-- The keys written before this one carry no provider, so they are never read
-- again: those rows (all Google's) go away.
delete from public.route_path_cache;
alter table public.route_path_cache
  add column provider text not null constraint route_path_cache_provider_check check (provider in ('here', 'google')),
  add column tolls_cents bigint constraint route_path_cache_tolls_range check (
    tolls_cents is null or (tolls_cents >= 0 and provider = 'here')
  );

comment on table public.route_path_cache is
  'Road traces from HERE (truck) and Google Routes (car), with HERE''s tolls (T5, W5). Service role only, through get_route_path_service / put_route_path_service.';

-- Answers { polyline, provider, tollsCents, fetchedAt } or null. The date
-- goes with the tolls: a cached figure is not shown as today's.
drop function public.get_route_path_service(text);
create function public.get_route_path_service(p_key text)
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
      'polyline', c.polyline, 'provider', c.provider, 'tollsCents', c.tolls_cents, 'fetchedAt', c.fetched_at
    )
    from public.route_path_cache c
    where c.cache_key = p_key and c.fetched_at > now() - interval '30 days'
  );
end;
$$;

revoke all on function public.get_route_path_service(text) from public, anon, authenticated;
grant execute on function public.get_route_path_service(text) to service_role;

drop function public.put_route_path_service(text, text);
create function public.put_route_path_service(
  p_key text,
  p_polyline text,
  p_provider text default 'google',
  p_tolls_cents bigint default null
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
  insert into public.route_path_cache (cache_key, polyline, provider, tolls_cents)
  values (p_key, p_polyline, p_provider, p_tolls_cents)
  on conflict (cache_key) do update
  set polyline = excluded.polyline, provider = excluded.provider, tolls_cents = excluded.tolls_cents, fetched_at = now();
end;
$$;

revoke all on function public.put_route_path_service(text, text, text, bigint) from public, anon, authenticated;
grant execute on function public.put_route_path_service(text, text, text, bigint) to service_role;
