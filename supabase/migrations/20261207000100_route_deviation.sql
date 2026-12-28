-- T5 · Alert on leaving the assigned route (D31-E2; plan-ajustes.md §2, T5).
--   "Mandatory" means that, besides the operator's confirmation (D31-E1),
--   the platform tells the carrier staff and the operator when the truck
--   leaves the assigned route and when it comes back. It never blocks nor
--   penalizes the trip, and the client is never told.
--
--   * The trace of the route (trip_routes.path…): when a route is stored,
--     a trigger draws it APPROXIMATELY, from the load's pickup through the
--     ends of its segments to the delivery (what the catalog has). The
--     Edge Function `trip-route-path` asks Google Routes, from the server
--     (GOOGLE_ROUTES_API_KEY never reaches a client), for the road through
--     those same points and stores it (store_trip_route_path_service). The
--     screens call it lazily, so the trips assigned before T5 are filled in
--     too; without the key everything works with the approximate trace.
--     `path` keeps the trace for the detection, simplified to ~50 m;
--     `path_polyline` keeps the whole of it (encoded polyline, precision 5)
--     for the maps.
--   * The detection lives here, in a statement trigger on trip_locations
--     (the only writer is record_trip_locations): each new point of a trip
--     between leaving the pickup (loading_finished) and the end of the trip
--     (in_transit, at_delivery, unloading) is measured against the trace.
--     The truck is off route when it is farther than the threshold (5 km
--     with the road trace, 15 km with the approximate one; admin settings
--     `route_deviation.road_km` and `route_deviation.approximate_km`) in 2
--     positions in a row; it is back when it is within the threshold in 2
--     positions in a row. Points are taken in the order they were recorded
--     and only newer than the last one measured (a late batch of older
--     points does not rewrite the past). Before the pickup the truck is
--     still on its way to the route's start, so nothing is measured then.
--   * trip_route_deviations: one row per episode (start, end, greatest and
--     last distance, last position). One open episode per trip at most, so
--     the alert is sent once while it lasts. The end of the trip (delivered,
--     cancelled…) closes an open episode without an alert.
--   * The alerts: trip_route_deviation and trip_route_resumed to the
--     Gerente and the coordinators of the trip's unit (notify_carrier_staff:
--     email and push like the others) and to the operator (push only, the
--     dispatcher sends no email to operators), never to the client.
--   * RLS: the episodes are read by those who read the trip's route
--     (trip_routes_select: the Gerente, a Coordinador of its unit, its
--     operator, the admins); only this backend writes them. trip_route_watch
--     (the state of the detection) is read by nobody.
--
--   Lock order: record_trip_locations holds the trip FOR SHARE when its
--   insert fires the trigger, which then locks the trip's trip_route_watch
--   row. Nothing else locks that row. store_trip_route_path_service only
--   locks the trip_routes row (assign_trip locks the trip first, then it).

-- ---------------------------------------------------------------------------
-- The trace of the assigned route
-- ---------------------------------------------------------------------------
alter table public.trip_routes
  -- road: by Google Routes; approximate: the ends of the segments joined.
  add column path_source text constraint trip_routes_path_source_check check (path_source in ('road', 'approximate')),
  -- The whole trace for the maps: Google's encoded polyline, precision 5.
  add column path_polyline text constraint trip_routes_path_polyline_length check (char_length(path_polyline) <= 200000),
  -- The trace the detection measures against, simplified to about 50 m.
  add column path extensions.geography(LineString, 4326),
  -- When the road was last asked for: one request at a time per trip.
  add column path_requested_at timestamptz,
  add constraint trip_routes_path_complete check (
    (path_source is null) = (path_polyline is null) and (path_source is null) = (path is null)
  );

comment on column public.trip_routes.path_source is
  'How the trace was drawn (T5): road (Google Routes, by the Edge Function trip-route-path) or approximate (the ends of the segments joined).';

-- The approximate trace: from the load's pickup through the points between
-- the segments to its delivery (the two ends of the corridor are the load's
-- own cities, so its exact points stand in for them). Mirror: mapRouteOf
-- (apps/web) and routeLine (apps/mobile). Null when it has no two points.
create function public.trip_route_approximate_line(p_load_id uuid, p_segments jsonb)
returns extensions.geometry
language sql
stable
set search_path = ''
as $$
  with seg as (
    select x.n, x.s from jsonb_array_elements(p_segments) with ordinality x (s, n)
  ),
  total as (
    select count(*) as k from seg
  ),
  pts as (
    select 0::bigint as ord, l.origin_lng as lng, l.origin_lat as lat
    from public.loads l where l.id = p_load_id
    union all
    select seg.n * 2 + e.k, (seg.s -> e.side ->> 'lng')::double precision, (seg.s -> e.side ->> 'lat')::double precision
    from seg
    cross join total
    cross join (values (0, 'from'), (1, 'to')) e (k, side)
    where not (seg.n = 1 and e.k = 0) and not (seg.n = total.k and e.k = 1)
    union all
    select total.k * 2 + 2, l.destination_lng, l.destination_lat
    from public.loads l cross join total where l.id = p_load_id
  ),
  line as (
    select extensions.st_removerepeatedpoints(
             extensions.st_setsrid(extensions.st_makeline(array_agg(extensions.st_makepoint(pts.lng, pts.lat) order by pts.ord)), 4326)
           ) as g
    from pts
    where pts.lng between -180 and 180 and pts.lat between -90 and 90
  )
  select case when extensions.st_npoints(line.g) >= 2 then line.g end from line;
$$;

revoke all on function public.trip_route_approximate_line(uuid, jsonb) from public, anon, authenticated, service_role;

-- A stored route gets its approximate trace; a new list of segments (another
-- corridor or road) draws it again and forgets the road trace, which was of
-- the old points.
create function public.trip_routes_approximate_path()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_line extensions.geometry;
begin
  if tg_op = 'INSERT' or new.segments is distinct from old.segments then
    v_line := public.trip_route_approximate_line(
      (select t.load_id from public.trips t where t.id = new.trip_id), new.segments
    );
    new.path_source := case when v_line is null then null else 'approximate' end;
    new.path_polyline := extensions.st_asencodedpolyline(v_line, 5);
    new.path := v_line::extensions.geography;
    new.path_requested_at := null;
    if tg_op = 'UPDATE' then
      perform public.trip_route_watch_reset(new.trip_id);
    end if;
  end if;
  return new;
end;
$$;

revoke all on function public.trip_routes_approximate_path() from public, anon, authenticated, service_role;

create trigger trip_routes_approximate_path
before insert or update of segments on public.trip_routes
for each row execute function public.trip_routes_approximate_path();

-- The routes stored before T5 get theirs now (the road comes lazily).
with x as (
  select r.trip_id, public.trip_route_approximate_line(t.load_id, r.segments) as line
  from public.trip_routes r
  join public.trips t on t.id = r.trip_id
  where r.path is null
)
update public.trip_routes r
set path_source = 'approximate',
    path_polyline = extensions.st_asencodedpolyline(x.line, 5),
    path = x.line::extensions.geography
from x
where x.trip_id = r.trip_id and x.line is not null;

-- ---------------------------------------------------------------------------
-- RPC: the Edge Function asks, with the user's JWT, whether a trip needs its
-- road trace, and for which points
-- ---------------------------------------------------------------------------
-- Only who reads the trip's route (as trip_routes_select): its Gerente, a
-- Coordinador of its unit, its operator or an admin; anyone else gets
-- 42501, the same as an unknown trip. Answers nothing to do (no row) when
-- the trip has no route, its trace is already by road, it was cancelled, or
-- the road was asked for in the last 10 minutes (one request at a time; a
-- failed one is retried after that). Otherwise marks the request and returns
-- the points the road must go through, pickup first and delivery last, and
-- when the route was stored, which store_trip_route_path_service checks.
create function public.request_trip_route_path(p_trip_id uuid)
returns table (assigned_at timestamptz, points jsonb)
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
    and r.path_source is distinct from 'road'
    and (r.path_requested_at is null or r.path_requested_at < now() - interval '10 minutes')
  returning r.* into v_route;
  if not found then
    return;
  end if;
  return query
  select v_route.assigned_at,
         coalesce(jsonb_agg(jsonb_build_object('lat', extensions.st_y(d.geom), 'lng', extensions.st_x(d.geom)) order by d.path[1]), '[]'::jsonb)
  from extensions.st_dumppoints(public.trip_route_approximate_line(v_trip.load_id, v_route.segments)) d;
end;
$$;

revoke all on function public.request_trip_route_path(uuid) from public, anon;
grant execute on function public.request_trip_route_path(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- RPC (service role): the Edge Function stores the road trace
-- ---------------------------------------------------------------------------
-- Only when the route is still the one the points were asked for
-- (p_assigned_at: a new assignment stores another route meanwhile) and its
-- trace is not by road yet. The polyline must decode to a line of at least 2
-- points that starts within 25 km of the pickup and ends within 25 km of
-- the delivery (22023 otherwise). Returns whether it was stored.
create function public.store_trip_route_path_service(p_trip_id uuid, p_assigned_at timestamptz, p_polyline text)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_line extensions.geometry;
  v_load public.loads;
begin
  if (select auth.role()) is distinct from 'service_role' then
    raise exception 'service role required' using errcode = '42501';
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
  update public.trip_routes r
  set path_source = 'road',
      path_polyline = p_polyline,
      path = extensions.st_simplify(v_line, 0.0005)::extensions.geography,
      path_requested_at = null
  where r.trip_id = p_trip_id
    and r.assigned_at = p_assigned_at
    and r.path_source is distinct from 'road';
  if not found then
    return false;
  end if;
  -- The streaks were measured against the old trace (and its threshold):
  -- the next positions start them again against this one.
  perform public.trip_route_watch_reset(p_trip_id);
  return true;
end;
$$;

revoke all on function public.store_trip_route_path_service(uuid, timestamptz, text) from public, anon, authenticated;
grant execute on function public.store_trip_route_path_service(uuid, timestamptz, text) to service_role;

-- ---------------------------------------------------------------------------
-- The thresholds (admin settings, audited by platform_settings_audit_admin)
-- ---------------------------------------------------------------------------
insert into public.platform_settings (key, value, description) values
  ('route_deviation.road_km', '5',
   'Desvío de la ruta asignada: distancia en km al trazo por carretera a partir de la cual una posición cuenta como fuera de ruta.'),
  ('route_deviation.approximate_km', '15',
   'Desvío de la ruta asignada: distancia en km al trazo aproximado (sin Google Routes) a partir de la cual una posición cuenta como fuera de ruta.')
on conflict (key) do nothing;

-- The threshold in meters for a kind of trace; the defaults when the setting
-- is missing or odd.
create function public.route_deviation_threshold_m(p_source text)
returns double precision
language sql
stable
set search_path = ''
as $$
  select 1000 * coalesce(
    (select case when jsonb_typeof(s.value) = 'number'
                 then case when (s.value #>> '{}')::numeric between 1 and 100
                           then (s.value #>> '{}')::double precision end
            end
     from public.platform_settings s
     where s.key = case p_source when 'road' then 'route_deviation.road_km' else 'route_deviation.approximate_km' end),
    case p_source when 'road' then 5 else 15 end
  );
$$;

revoke all on function public.route_deviation_threshold_m(text) from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- trip_route_deviations
-- ---------------------------------------------------------------------------
create table public.trip_route_deviations (
  id uuid primary key default gen_random_uuid(),
  trip_id uuid not null references public.trips (id) on delete cascade,
  -- When the first position off the route was recorded.
  started_at timestamptz not null,
  -- When the first position back on it was recorded, or when the trip ended
  -- (end_reason); null while it lasts.
  ended_at timestamptz,
  end_reason text constraint trip_route_deviations_end_reason_check check (end_reason in ('resumed', 'trip_ended')),
  max_distance_m integer not null constraint trip_route_deviations_max_range check (max_distance_m >= 0),
  -- The last position off the route and its distance.
  last_distance_m integer not null constraint trip_route_deviations_last_range check (last_distance_m >= 0),
  last_lat double precision not null constraint trip_route_deviations_lat_range check (last_lat between -90 and 90),
  last_lng double precision not null constraint trip_route_deviations_lng_range check (last_lng between -180 and 180),
  last_recorded_at timestamptz not null,
  -- What it was measured against when it started.
  threshold_m integer not null constraint trip_route_deviations_threshold_range check (threshold_m > 0),
  path_source text not null constraint trip_route_deviations_path_source_check check (path_source in ('road', 'approximate')),
  created_at timestamptz not null default now(),
  constraint trip_route_deviations_end check ((ended_at is null) = (end_reason is null) and (ended_at is null or ended_at >= started_at)),
  constraint trip_route_deviations_max check (max_distance_m >= last_distance_m)
);

comment on table public.trip_route_deviations is
  'Episodes of a trip off its assigned route (T5, D31-E2). Written only by the detection on trip_locations; read by the carrier side of the trip and the admins.';

create index trip_route_deviations_trip_idx on public.trip_route_deviations (trip_id, started_at desc);
-- One open episode per trip: the alert goes once while it lasts.
create unique index trip_route_deviations_open_idx on public.trip_route_deviations (trip_id) where ended_at is null;

revoke all on table public.trip_route_deviations from anon, authenticated;
grant select on table public.trip_route_deviations to authenticated;

alter table public.trip_route_deviations enable row level security;

-- Same as trip_routes_select: the Gerente, a Coordinador of the trip's unit,
-- its operator and the admins; never the client nor another carrier. No
-- insert, update or delete policy: only the detection writes.
create policy trip_route_deviations_select
on public.trip_route_deviations
for select
to authenticated
using (
  exists (
    select 1 from public.trips t
    where t.id = trip_route_deviations.trip_id
      and (
        t.carrier_company_id = (select public.auth_fleet_company_id())
        or t.business_unit_id = any ((select public.auth_business_unit_ids())::uuid[])
        or (t.operator_id is not null and t.operator_id = (select public.auth_operator_id()))
        or (select public.is_admin())
      )
  )
);

-- ---------------------------------------------------------------------------
-- trip_route_watch: the state of the detection of a trip (nobody reads it)
-- ---------------------------------------------------------------------------
create table public.trip_route_watch (
  trip_id uuid primary key references public.trips (id) on delete cascade,
  -- The last position measured: older ones arriving later are not.
  last_recorded_at timestamptz,
  -- Positions in a row off the route, since out_since, the farthest at out_max_m.
  out_streak integer not null default 0,
  out_since timestamptz,
  out_max_m double precision not null default 0,
  -- Positions in a row back on it while an episode is open, since in_since.
  in_streak integer not null default 0,
  in_since timestamptz,
  deviation_id uuid references public.trip_route_deviations (id) on delete set null
);

comment on table public.trip_route_watch is
  'State of the off-route detection of each trip (T5): streaks and the open episode. Internal: no client reads or writes it.';

revoke all on table public.trip_route_watch from anon, authenticated;
alter table public.trip_route_watch enable row level security;

-- ---------------------------------------------------------------------------
-- The detection: a statement trigger on the GPS points
-- ---------------------------------------------------------------------------
-- Positions in a row that open or close an episode. Mirror:
-- ROUTE_DEVIATION_STREAK (packages/shared/src/roads/route-path.ts).
-- A new trace for the trip (by road, or another list of segments): the
-- pending streaks were measured against the old one, so they start again.
-- An open episode stays open; the next positions close it or keep it.
-- Locks the watch row, as the detection does, so a position being recorded
-- at the same time is measured entirely before or after the change.
create function public.trip_route_watch_reset(p_trip_id uuid)
returns void
language sql
set search_path = ''
as $fn$
  update public.trip_route_watch
  set out_streak = 0, out_since = null, out_max_m = 0, in_streak = 0, in_since = null
  where trip_id = p_trip_id;
$fn$;

revoke all on function public.trip_route_watch_reset(uuid) from public, anon, authenticated, service_role;

create function public.route_deviation_streak()
returns integer
language sql
immutable
set search_path = ''
as $$ select 2 $$;

revoke all on function public.route_deviation_streak() from public, anon, authenticated, service_role;

-- The alerts of an episode: to the Gerente and the coordinators of the
-- trip's unit, and to its operator with their own text (`audience`).
create function public.notify_route_deviation(
  p_trip public.trips,
  p_type public.notification_type,
  p_deviation_id uuid,
  p_distance_m double precision
)
returns void
language plpgsql
set search_path = ''
as $$
declare
  v_data jsonb := jsonb_build_object(
    'tripId', p_trip.id,
    'deviationId', p_deviation_id,
    'distanceKm', round((p_distance_m / 1000)::numeric, 1)
  ) || public.load_route_data(p_trip.load_id);
begin
  perform public.notify_carrier_staff(p_trip.carrier_company_id, p_trip.business_unit_id, p_type, v_data);
  -- The operator is who sends the points: the alert is for their phone too.
  insert into public.notifications (user_id, type, data)
  select o.profile_id, p_type, v_data || jsonb_build_object('audience', 'operator')
  from public.operators o
  where o.id = p_trip.operator_id and o.profile_id is not null;
end;
$$;

revoke all on function public.notify_route_deviation(public.trips, public.notification_type, uuid, double precision)
  from public, anon, authenticated, service_role;

create function public.trip_route_watch_points()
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
    select r.path, r.path_source into v_path, v_source from public.trip_routes r where r.trip_id = v_trip_id;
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

revoke all on function public.trip_route_watch_points() from public, anon, authenticated, service_role;

create trigger trip_locations_route_watch
after insert on public.trip_locations
referencing new table as new_points
for each statement execute function public.trip_route_watch_points();

-- The end of the trip (delivered, cancelled…) closes an open episode, with
-- no alert: the route no longer applies.
create function public.trip_route_deviation_close()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.status not in ('in_transit', 'at_delivery', 'unloading') then
    update public.trip_route_deviations
    set ended_at = greatest(now(), started_at), end_reason = 'trip_ended'
    where trip_id = new.id and ended_at is null;
    update public.trip_route_watch
    set deviation_id = null, out_streak = 0, out_since = null, out_max_m = 0, in_streak = 0, in_since = null
    where trip_id = new.id;
  end if;
  return null;
end;
$$;

revoke all on function public.trip_route_deviation_close() from public, anon, authenticated, service_role;

create trigger trips_route_deviation_close
after update of status on public.trips
for each row
when (old.status is distinct from new.status)
execute function public.trip_route_deviation_close();

-- ---------------------------------------------------------------------------
-- admin_set_platform_setting
-- ---------------------------------------------------------------------------
-- Same as I2 (20261110190000_support_hours_visible.sql), except it takes the
-- thresholds of the route deviation (T5): a number of km from 1 to 100, with
-- at most one decimal.
create or replace function public.admin_set_platform_setting(p_key text, p_value jsonb)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not public.is_admin() then
    raise exception 'only admins can change platform settings' using errcode = '42501';
  end if;
  -- PostgREST sends a JSON null argument as SQL NULL: both mean JSON null.
  p_value := coalesce(p_value, 'null'::jsonb);
  case p_key
    when 'billing.pilot_mode' then
      if jsonb_typeof(p_value) is distinct from 'boolean' then
        raise exception 'invalid value for %', p_key using errcode = '22023';
      end if;
    when 'billing.pilot_ends_at' then
      if jsonb_typeof(p_value) is distinct from 'null' and jsonb_typeof(p_value) is distinct from 'string' then
        raise exception 'invalid value for %', p_key using errcode = '22023';
      end if;
      if jsonb_typeof(p_value) = 'string' then
        begin
          perform (p_value #>> '{}')::timestamptz;
        exception when others then
          raise exception 'invalid value for %', p_key using errcode = '22023';
        end;
      end if;
    when 'billing.enforcement' then
      if jsonb_typeof(p_value) is distinct from 'string' or (p_value #>> '{}') not in ('off', 'notice', 'block') then
        raise exception 'invalid value for %', p_key using errcode = '22023';
      end if;
    when 'support.whatsapp' then
      -- E.164 as packages/shared/src/phone.ts (E164_PATTERN); the apps build
      -- https://wa.me/<digits> from it.
      if jsonb_typeof(p_value) is distinct from 'null'
         and (jsonb_typeof(p_value) is distinct from 'string'
              or (p_value #>> '{}') !~ '^\+[1-9][0-9]{7,14}$') then
        raise exception 'invalid value for %', p_key using errcode = '22023';
      end if;
    when 'support.hours' then
      if jsonb_typeof(p_value) = 'string' then
        -- Trimmed of any whitespace, as String.prototype.trim in the apps.
        p_value := to_jsonb(regexp_replace(p_value #>> '{}', '^\s+|\s+$', '', 'g'));
        -- And at least one character shows, not only invisible ones.
        if char_length(p_value #>> '{}') not between 1 and 200
           or (p_value #>> '{}') !~ (
                '[^'
                '\u0001-\u0020\u007F-\u00A0\u00AD\u034F\u061C\u115F\u1160\u1680\u17B4\u17B5'
                '\u180B-\u180F\u2000-\u200F\u2028-\u202F\u205F-\u206F\u2800\u3000\u3164'
                '\uFE00-\uFE0F\uFEFF\uFFA0\uFFF9-\uFFFB\U0001BCA0-\U0001BCA3\U0001D173-\U0001D17A'
                '\U000E0000-\U000E007F\U000E0100-\U000E01EF'
                ']') then
          raise exception 'invalid value for %', p_key using errcode = '22023';
        end if;
      elsif jsonb_typeof(p_value) is distinct from 'null' then
        raise exception 'invalid value for %', p_key using errcode = '22023';
      end if;
    when 'freight.commission_bps' then
      if not public.freight_is_valid_commission(p_value) then
        raise exception 'invalid value for %', p_key using errcode = '22023';
      end if;
    when 'freight.quick_pay_fee_bps' then
      if not public.freight_is_valid_quick_pay_fee(p_value) then
        raise exception 'invalid value for %', p_key using errcode = '22023';
      end if;
    when 'freight.quick_pay_exposure_limit_cents' then
      if not public.freight_is_valid_exposure_limit(p_value) then
        raise exception 'invalid value for %', p_key using errcode = '22023';
      end if;
    when 'fulmis.rfc', 'fulmis.legal_name', 'fulmis.tax_regime', 'fulmis.zip' then
      if jsonb_typeof(p_value) = 'string' then
        p_value := to_jsonb(regexp_replace(p_value #>> '{}', '^\s+|\s+$', '', 'g'));
        if p_key = 'fulmis.rfc' then
          p_value := to_jsonb(upper(p_value #>> '{}'));
        end if;
        if (p_key = 'fulmis.rfc' and (p_value #>> '{}') !~ '^[A-ZÑ&]{3,4}[0-9]{6}[A-Z0-9]{3}$')
           or (p_key = 'fulmis.legal_name' and char_length(p_value #>> '{}') not between 1 and 300)
           or (p_key = 'fulmis.tax_regime' and (p_value #>> '{}') !~ '^[0-9]{3}$')
           or (p_key = 'fulmis.zip' and (p_value #>> '{}') !~ '^[0-9]{5}$') then
          raise exception 'invalid value for %', p_key using errcode = '22023';
        end if;
      elsif jsonb_typeof(p_value) is distinct from 'null' then
        raise exception 'invalid value for %', p_key using errcode = '22023';
      end if;
    when 'route_deviation.road_km', 'route_deviation.approximate_km' then
      -- T5: km from the trace beyond which a position is off the route.
      if jsonb_typeof(p_value) is distinct from 'number' then
        raise exception 'invalid value for %', p_key using errcode = '22023';
      end if;
      if (p_value #>> '{}')::numeric not between 1 and 100
         or (p_value #>> '{}')::numeric <> round((p_value #>> '{}')::numeric, 1) then
        raise exception 'invalid value for %', p_key using errcode = '22023';
      end if;
    else
      raise exception 'unknown setting' using errcode = '22023';
  end case;

  update public.platform_settings
  set value = p_value, updated_by = (select auth.uid()), updated_at = now()
  where key = p_key;
  if not found then
    insert into public.platform_settings (key, value, updated_by) values (p_key, p_value, (select auth.uid()));
  end if;
end;
$$;

revoke all on function public.admin_set_platform_setting(text, jsonb) from public, anon;
grant execute on function public.admin_set_platform_setting(text, jsonb) to authenticated;

-- ---------------------------------------------------------------------------
-- rate_limit_policy
-- ---------------------------------------------------------------------------
-- Same as P5 (20261204000000_pipeline_jobs.sql), plus trip_route_path.
create or replace function public.rate_limit_policy(
  p_bucket text,
  out scope text,
  out max_hits integer,
  out window_seconds integer
)
language sql
immutable
set search_path = ''
as $$
  select v.scope, v.max_hits, v.window_seconds
  from (values
    -- B08: each call can spend up to 2 x top N Google Routes requests.
    ('recommendations', 'user', 30, 60),
    -- B09: pg_cron calls it once a minute; the margin covers manual runs.
    ('dispatch-notifications', 'service', 10, 60),
    -- F12: client RPCs, per user and minute.
    ('send_message', 'rpc', 60, 60),
    ('report_incident', 'rpc', 20, 60),
    ('add_trip_evidence', 'rpc', 120, 60),
    ('create_load', 'rpc', 30, 60),
    ('offers', 'rpc', 60, 60),
    ('record_trip_locations', 'rpc', 120, 60),
    -- G1b: invitation links. Inviting is manual; this stops a script from
    -- minting links in bulk.
    ('create_invitation', 'rpc', 20, 60),
    -- G7: a person shares a handful of links; this only stops scripts.
    ('create_share_link', 'rpc', 30, 60),
    -- G2: redeeming a link (Edge Function), per IP and per token, 10 minutes.
    ('redeem-invitation-ip', 'service', 20, 600),
    ('redeem-invitation-token', 'service', 5, 600),
    -- G6: Edge Function shared-document-url, per user and minute.
    ('shared_document_url', 'user', 30, 60),
    -- H2: opening a trip link; a person opens it a few times a day.
    ('open_trip_operator_link', 'rpc', 30, 60),
    -- I5: Edge Functions validate-carrier-cfdi and issue-client-cfdi.
    ('freight_invoice_upload', 'user', 20, 60),
    -- P5: each change request starts the pipeline agents (model and sandbox
    -- time); a person files a few a day.
    ('create_pipeline_request', 'rpc', 10, 3600),
    -- T5: Edge Function trip-route-path, per user and minute. Each call asks
    -- Google Routes at most once, and only every 10 minutes per trip.
    ('trip_route_path', 'user', 20, 60)
  ) as v(bucket, scope, max_hits, window_seconds)
  where v.bucket = p_bucket;
$$;
revoke all on function public.rate_limit_policy(text) from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Cache of road traces from Google Routes (like route_distance_cache): trips
-- through the same points (rounded to ~100 m) reuse the paid answer for 30
-- days. The key is the SHA-256 (hex) of those points, computed by the
-- trip-route-path function. Service role only, through these two RPCs.
-- ---------------------------------------------------------------------------
create table public.route_path_cache (
  cache_key text primary key constraint route_path_cache_key_format check (cache_key ~ '^[0-9a-f]{64}$'),
  polyline text not null constraint route_path_cache_polyline_length check (char_length(polyline) between 2 and 200000),
  fetched_at timestamptz not null default now()
);

comment on table public.route_path_cache is
  'Road traces from Google Routes (T5). Service role only, through get_route_path_service / put_route_path_service.';

alter table public.route_path_cache enable row level security;
revoke all on table public.route_path_cache from public, anon, authenticated;

create function public.get_route_path_service(p_key text)
returns text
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
    select c.polyline from public.route_path_cache c
    where c.cache_key = p_key and c.fetched_at > now() - interval '30 days'
  );
end;
$$;

revoke all on function public.get_route_path_service(text) from public, anon, authenticated;
grant execute on function public.get_route_path_service(text) to service_role;

create function public.put_route_path_service(p_key text, p_polyline text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if (select auth.role()) is distinct from 'service_role' then
    raise exception 'service role required' using errcode = '42501';
  end if;
  insert into public.route_path_cache (cache_key, polyline) values (p_key, p_polyline)
  on conflict (cache_key) do update set polyline = excluded.polyline, fetched_at = now();
end;
$$;

revoke all on function public.put_route_path_service(text, text) from public, anon, authenticated;
grant execute on function public.put_route_path_service(text, text) to service_role;
