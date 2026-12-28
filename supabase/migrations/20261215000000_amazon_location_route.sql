-- AWS2 · Amazon Location draws the truck's route (D60; docs/plan-aws.md §8).
--   The Edge Function `trip-route-path` may ask Amazon Location Routes v2
--   (CalculateRoutes as a truck, with the tolls) before HERE and Google, when
--   MAPS_PROVIDER=aws. Its trace is a truck's, like HERE's: it keeps the
--   truck it was drawn for and its tolls, replaces a trace of Google before
--   the trip leaves, and is drawn again when the trip's truck changes.
--
--   * trip_routes.path_provider and route_path_cache.provider take `aws`.
--   * Every rule of W5 (20261212000000_truck_route.sql) that said `here`
--     now says "a truck's provider": `aws` or `here`. Nothing else changes.
--   No table nor RPC is new, no signature changes and no policy changes:
--   trip_routes is read by whom it was (trip_routes_select) and written only
--   by the same RPCs; route_path_cache stays service role only.

-- ---------------------------------------------------------------------------
-- trip_routes
-- ---------------------------------------------------------------------------
alter table public.trip_routes
  drop constraint trip_routes_path_provider_check,
  drop constraint trip_routes_path_truck_here,
  drop constraint trip_routes_path_tolls_complete;

alter table public.trip_routes
  add constraint trip_routes_path_provider_check check (path_provider in ('aws', 'here', 'google')),
  add constraint trip_routes_path_truck_provider check (
    (path_truck is not null) = (path_provider is not null and path_provider in ('aws', 'here'))
  ),
  add constraint trip_routes_path_tolls_complete check (
    (path_tolls_cents is null) = (path_tolls_at is null)
    and (path_tolls_cents is null or (path_provider is not null and path_provider in ('aws', 'here')))
  );

comment on column public.trip_routes.path_provider is
  'Who drew a road trace (W5, D31-E3; AWS2): aws (Amazon Location) or here, for a truck (dimensions, weight and axles), or google (for a car). Null when approximate.';
comment on column public.trip_routes.path_truck is
  'The truck and load a trace of Amazon Location or HERE was drawn for (trip_route_truck).';
comment on column public.trip_routes.path_tolls_cents is
  'Tolls Amazon Location or HERE counted for the truck''s axles, in cents of MXN, at path_tolls_at; null when it gave none.';

-- As W5: a truck's trace (now Amazon Location's too) is drawn again when the
-- trip's truck changes.
create or replace function public.trip_routes_approximate_path()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_line extensions.geometry;
begin
  if tg_op = 'INSERT' or new.segments is distinct from old.segments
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
    if tg_op = 'UPDATE' then
      perform public.trip_route_watch_reset(new.trip_id);
    end if;
  end if;
  return new;
end;
$$;


-- As W5, for the traces of Amazon Location too.
create or replace function public.vehicles_redraw_truck_routes()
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
    and r.path_provider in ('aws', 'here');
  return null;
end;
$$;


-- As W5: nothing to do (no row) when the trace is already a truck's.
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


-- As W5: Amazon Location's trace is a truck's, like HERE's. The grants of
-- W5 stay (same signature).
create or replace function public.store_trip_route_path_service(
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
  if p_provider is null or p_provider not in ('aws', 'here', 'google')
     or (p_provider in ('aws', 'here')) <> (p_truck is not null)
     or (p_tolls_cents is null) <> (p_tolls_at is null)
     or (p_tolls_cents is not null and (p_provider = 'google' or p_tolls_cents < 0)) then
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
  update public.trip_routes r
  set path_source = 'road',
      path_polyline = p_polyline,
      path = extensions.st_simplify(v_line, 0.0005)::extensions.geography,
      path_provider = p_provider,
      path_truck = p_truck,
      path_tolls_cents = p_tolls_cents,
      path_tolls_at = p_tolls_at,
      -- After Google's, a truck's provider is asked again an hour later at the soonest.
      path_requested_at = case when p_provider = 'google' then now() end
  where r.trip_id = p_trip_id
    and r.assigned_at = p_assigned_at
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


-- ---------------------------------------------------------------------------
-- The cache of road traces
-- ---------------------------------------------------------------------------
-- The keys of the Edge Function start with the provider, so an Amazon
-- Location trace is never served for HERE nor the other way round.
alter table public.route_path_cache
  drop constraint route_path_cache_provider_check,
  drop constraint route_path_cache_tolls_range;

alter table public.route_path_cache
  add constraint route_path_cache_provider_check check (provider in ('aws', 'here', 'google')),
  add constraint route_path_cache_tolls_range check (
    tolls_cents is null or (tolls_cents >= 0 and provider in ('aws', 'here'))
  );

comment on table public.route_path_cache is
  'Road traces from Amazon Location and HERE (truck) and Google Routes (car), with the truck''s tolls (T5, W5, AWS2). Service role only, through get_route_path_service / put_route_path_service.';
