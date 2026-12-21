-- T5 · Alert on leaving the assigned route (D31-E2):
--   * the trace: assign_trip stores an approximate one (pickup, the ends of
--     the segments, delivery); request_trip_route_path (who reads the route)
--     and store_trip_route_path_service (service role) put the road one;
--   * the detection on record_trip_locations: inside, out once, out twice
--     (an episode and its alerts), back (closed and alerted), late points,
--     the thresholds of the admin (and their validation), a trip without a
--     route, before the pickup, and the end of the trip;
--   * the alerts go to the Gerente, the coordinators of the trip's unit and
--     its operator; never to the client, another unit or another carrier;
--   * RLS of trip_route_deviations (and nobody reads trip_route_watch).
-- The catalog of this suite is its own (the pilot corridors are archived).
begin;
create extension if not exists pgtap with schema extensions;
-- This file has direct loads, as those published before N-D4 closed
-- publish_load: the owner of the tables publishes them.
create function pg_temp.publish_direct(p_load_id uuid) returns void language sql security definer set search_path = ''
as $$ update public.loads set status = 'published', published_at = now() where id = p_load_id $$;

select plan(83);

-- I1: the cargo insurance takes no part in this test.
update public.trip_document_requirements set is_required = false, blocks_departure = false where kind = 'cargo_insurance';

-- The units and operators come with every required document approved and
-- current (68_trip_document_gate tests that gate). Rolled back with the rest.
create schema r4_fixture;
create function r4_fixture.approve_documents()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.documents (company_id, requirement_id, owner_type, owner_id, storage_path, status, expires_at)
  select new.company_id, r.id, r.owner_type, new.id,
         new.company_id || '/' || r.owner_type || '/' || new.id || '/' || gen_random_uuid() || '.pdf',
         'approved', now() + interval '1 year'
  from public.document_requirements r
  where r.owner_type = tg_argv[0]::public.document_owner_type and r.is_required and r.archived_at is null;
  return null;
end;
$$;
create trigger r4_fixture_documents after insert on public.vehicles
for each row execute function r4_fixture.approve_documents('vehicle');
create trigger r4_fixture_documents after insert on public.operators
for each row execute function r4_fixture.approve_documents('operator');

-- ---------------------------------------------------------------------------
-- Test helpers (rolled back with the transaction)
-- ---------------------------------------------------------------------------
create schema tests;
grant usage on schema tests to authenticated, anon, service_role;

create function tests.new_user(p_id uuid, p_role text)
returns void
language sql
as $$
  insert into auth.users (id, aud, role, email, email_confirmed_at, raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
  values (p_id, 'authenticated', 'authenticated', p_id::text || '@t5route.test', now(),
          case when p_role = 'operator' then '{"provisioned_by": "redeem-invitation"}'::jsonb end,
          jsonb_build_object('role', p_role, 'phone', '+525500000000'), now(), now());
$$;

create function tests.login(p_id uuid)
returns void
language sql
as $$
  select set_config('request.jwt.claims', jsonb_build_object('sub', p_id, 'role', 'authenticated', 'aal', 'aal2')::text, true);
$$;

-- A load between two of: m (Monterrey), g (Guadalajara), s (Saltillo).
create function tests.payload(p_from text, p_to text, p_days integer)
returns jsonb
language sql
stable
as $$
  with place (code, body) as (values
    ('m', jsonb_build_object('address', 'Av. Constitución 100', 'city', 'Monterrey', 'state', 'Nuevo León',
                             'lat', 25.6866, 'lng', -100.3161)),
    ('g', jsonb_build_object('address', 'Av. Vallarta 200', 'city', 'Guadalajara', 'state', 'Jalisco',
                             'lat', 20.6597, 'lng', -103.3496)),
    ('s', jsonb_build_object('address', 'Blvd. Venustiano Carranza 200', 'city', 'Saltillo', 'state', 'Coahuila',
                             'lat', 25.4383, 'lng', -100.9737))
  )
  select jsonb_build_object(
    'origin', (select body from place where code = p_from),
    'destination', (select body from place where code = p_to),
    'pickupWindow', jsonb_build_object('start', now() + make_interval(days => p_days),
                                       'end', now() + make_interval(days => p_days, hours => 4)),
    'deliveryWindow', jsonb_build_object('start', now() + make_interval(days => p_days + 2),
                                         'end', now() + make_interval(days => p_days + 2, hours => 6)),
    'cargoType', 'palletized', 'description', 'Tarimas', 'weightKg', 8000, 'unitType', 'dry_van',
    'specialRequirements', jsonb_build_array(), 'proposedPriceCents', 3000000
  );
$$;

create table tests.vals (name text primary key, id uuid);
grant select, insert on tests.vals to authenticated, service_role;

create function tests.val(p_name text)
returns uuid
language sql
stable
as $$ select id from tests.vals where name = p_name $$;

-- A published load of the shipper S, a contracted trip (the Gerente offers
-- with the rigid truck, S accepts) and its assignment to the operator O.
create function tests.trip(p_name text, p_from text, p_to text, p_days integer)
returns void
language plpgsql
as $$
declare
  v_load uuid;
  v_offer uuid;
  v_trip uuid;
begin
  perform tests.login('a8000000-0000-4000-8000-000000000001');
  execute 'set local role authenticated';
  v_load := public.create_load(tests.payload(p_from, p_to, p_days));
  perform pg_temp.publish_direct(v_load);
  perform tests.login('a8000000-0000-4000-8000-000000000002');
  v_offer := public.make_offer(v_load, 3000000, null, 'e8000000-0000-4000-8000-00000000000a');
  perform tests.login('a8000000-0000-4000-8000-000000000001');
  v_trip := public.accept_offer(v_offer);
  perform tests.login('a8000000-0000-4000-8000-000000000002');
  perform public.assign_trip(v_trip, 'e8000000-0000-4000-8000-00000000000a', 'd8000000-0000-4000-8000-000000000005');
  execute 'reset role';
  insert into tests.vals values (p_name, v_trip);
end;
$$;

-- Runs p_sql as p_uid: its first value as text, or the SQLSTATE and the
-- message of its error.
create function tests.as_user(p_uid uuid, p_sql text)
returns text
language plpgsql
as $$
declare
  v text;
begin
  perform tests.login(p_uid);
  execute 'set local role authenticated';
  begin
    execute p_sql into v;
  exception when others then
    execute 'reset role';
    return sqlstate || ': ' || sqlerrm;
  end;
  execute 'reset role';
  return v;
end;
$$;

-- The operator O sends positions of a trip, `p_minutes` minutes after an
-- hour ago: [minute, lat, lng, minute, lat, lng, …].
create function tests.send(p_trip text, variadic p_values double precision[])
returns text
language plpgsql
as $$
declare
  v_points jsonb := '[]'::jsonb;
begin
  for i in 0 .. array_length(p_values, 1) / 3 - 1 loop
    v_points := v_points || jsonb_build_array(jsonb_build_object(
      'recordedAt', date_trunc('minute', now()) - interval '1 hour' + make_interval(mins => p_values[i * 3 + 1]::integer),
      'lat', p_values[i * 3 + 2], 'lng', p_values[i * 3 + 3]));
  end loop;
  return tests.as_user('a8000000-0000-4000-8000-000000000005',
    format('select public.record_trip_locations(%L, %L)', tests.val(p_trip), v_points));
end;
$$;

-- The episodes of a trip: "started-minute:ended-minute:reason:max-km" each,
-- oldest first (minutes after an hour ago; `-` while open).
create function tests.episodes(p_trip text)
returns text
language sql
stable
as $$
  select coalesce(string_agg(concat_ws(':',
    extract(epoch from d.started_at - (date_trunc('minute', now()) - interval '1 hour'))::integer / 60,
    coalesce((extract(epoch from d.ended_at - (date_trunc('minute', now()) - interval '1 hour'))::integer / 60)::text, '-'),
    coalesce(d.end_reason, '-'),
    round(d.max_distance_m / 1000.0)), ' ' order by d.started_at), 'none')
  from public.trip_route_deviations d where d.trip_id = tests.val(p_trip);
$$;

-- Notifications of a type about a trip, per recipient: "manager,coordA,coordB,operator,shipper,other".
create function tests.notes(p_trip text, p_type text)
returns text
language sql
stable
as $$
  select concat_ws(',', variadic array(
    select (select count(*) from public.notifications n
            where n.user_id = u.id and n.type::text = p_type and n.data ->> 'tripId' = tests.val(p_trip)::text)::text
    from unnest(array['a8000000-0000-4000-8000-000000000002', 'a8000000-0000-4000-8000-000000000003',
                      'a8000000-0000-4000-8000-000000000004', 'a8000000-0000-4000-8000-000000000005',
                      'a8000000-0000-4000-8000-000000000001', 'a8000000-0000-4000-8000-000000000007']::uuid[])
         with ordinality u (id, n)
    order by u.n));
$$;

-- A road from A to C through a bend at (24.2, -101.0) and B, as Google's
-- encoded polyline.
create function tests.road()
returns text
language sql
immutable
as $$
  select extensions.st_asencodedpolyline(extensions.st_setsrid(extensions.st_makeline(array[
    extensions.st_makepoint(-100.3161, 25.6866), extensions.st_makepoint(-101.0, 24.2),
    extensions.st_makepoint(-102.0, 23.0), extensions.st_makepoint(-103.3496, 20.6597)]), 4326), 5);
$$;

grant execute on all functions in schema tests to authenticated, anon, service_role;

-- ---------------------------------------------------------------------------
-- The catalog of the suite: A (Monterrey) – B – C (Guadalajara), 640 km.
-- ---------------------------------------------------------------------------
update public.road_corridors set archived_at = now() where archived_at is null;
insert into public.road_segments (
  id, code, name, highway, from_city, from_state, from_lat, from_lng, to_city, to_state, to_lat, to_lng,
  distance_km, is_toll, source, source_date
) values
  ('80000000-0000-4000-8000-0000000000ab', 'T80-AB', 'Ciudad A – Ciudad B', '57D', 'Ciudad A', 'Nuevo León', 25.6866, -100.3161,
   'Ciudad B', 'Zacatecas', 23.0, -102.0, 340, true, 'Prueba', '2026-01-01'),
  ('80000000-0000-4000-8000-0000000000bc', 'T80-BC', 'Ciudad B – Ciudad C', '80', 'Ciudad B', 'Zacatecas', 23.0, -102.0,
   'Ciudad C', 'Jalisco', 20.6597, -103.3496, 300, false, 'Prueba', '2026-01-01');
insert into public.road_corridors (
  id, code, name, origin_city, origin_state, origin_lat, origin_lng, destination_city, destination_state,
  destination_lat, destination_lng
) values
  ('80000000-0000-4000-8000-000000000001', 'T80-ONE', 'A–C por B', 'Monterrey', 'Nuevo León', 25.6866, -100.3161,
   'Guadalajara', 'Jalisco', 20.6597, -103.3496);
insert into public.road_corridor_segments (corridor_id, seq, segment_id) values
  ('80000000-0000-4000-8000-000000000001', 1, '80000000-0000-4000-8000-0000000000ab'),
  ('80000000-0000-4000-8000-000000000001', 2, '80000000-0000-4000-8000-0000000000bc');

-- ---------------------------------------------------------------------------
-- Fixtures. Users a80…: 01 S shipper, 02 M manager, 03 A coordinator of unit
-- A, 04 B coordinator of unit B, 05 O operator of unit A, 06 P another
-- operator, 07 X manager of another carrier, 08 Z admin.
-- ---------------------------------------------------------------------------
select tests.new_user('a8000000-0000-4000-8000-000000000001', 'shipper');
select tests.new_user('a8000000-0000-4000-8000-000000000002', 'manager');
select tests.new_user('a8000000-0000-4000-8000-000000000003', 'coordinator');
select tests.new_user('a8000000-0000-4000-8000-000000000004', 'coordinator');
select tests.new_user('a8000000-0000-4000-8000-000000000005', 'operator');
select tests.new_user('a8000000-0000-4000-8000-000000000006', 'operator');
select tests.new_user('a8000000-0000-4000-8000-000000000007', 'manager');
select tests.new_user('a8000000-0000-4000-8000-000000000008', 'shipper');
update public.profiles set role = 'admin' where id = 'a8000000-0000-4000-8000-000000000008';

insert into public.companies (id, type, legal_name, rfc, status) values
  ('c8000000-0000-4000-8000-000000000001', 'shipper', 'Envíos Desvío SA de CV', 'EDE050505GH5', 'approved'),
  ('c8000000-0000-4000-8000-000000000002', 'carrier', 'Fletes Desvío SA de CV', 'FDE040404CD4', 'approved'),
  ('c8000000-0000-4000-8000-000000000003', 'carrier', 'Fletes Ajenos Desvío SA de CV', 'FAD040404CD6', 'approved');
update public.profiles set company_id = 'c8000000-0000-4000-8000-000000000001'
where id = 'a8000000-0000-4000-8000-000000000001';
update public.profiles set company_id = 'c8000000-0000-4000-8000-000000000002'
where id in ('a8000000-0000-4000-8000-000000000002', 'a8000000-0000-4000-8000-000000000003',
             'a8000000-0000-4000-8000-000000000004', 'a8000000-0000-4000-8000-000000000005',
             'a8000000-0000-4000-8000-000000000006');
update public.profiles set company_id = 'c8000000-0000-4000-8000-000000000003'
where id = 'a8000000-0000-4000-8000-000000000007';

update public.business_units set name = 'Unidad A' where company_id = 'c8000000-0000-4000-8000-000000000002';
insert into tests.vals select 'bu_a', id from public.business_units where company_id = 'c8000000-0000-4000-8000-000000000002';
insert into public.business_units (id, company_id, name)
values ('b8000000-0000-4000-8000-00000000000b', 'c8000000-0000-4000-8000-000000000002', 'Unidad B');
insert into public.business_unit_coordinators (business_unit_id, company_id, profile_id) values
  (tests.val('bu_a'), 'c8000000-0000-4000-8000-000000000002', 'a8000000-0000-4000-8000-000000000003'),
  ('b8000000-0000-4000-8000-00000000000b', 'c8000000-0000-4000-8000-000000000002', 'a8000000-0000-4000-8000-000000000004');

insert into public.operators (id, company_id, business_unit_id, profile_id, full_name, license_type, license_expires_on) values
  ('d8000000-0000-4000-8000-000000000005', 'c8000000-0000-4000-8000-000000000002', tests.val('bu_a'),
   'a8000000-0000-4000-8000-000000000005', 'Óscar Desvío', 'E', current_date + 365),
  ('d8000000-0000-4000-8000-000000000006', 'c8000000-0000-4000-8000-000000000002', tests.val('bu_a'),
   'a8000000-0000-4000-8000-000000000006', 'Pablo Desvío', 'E', current_date + 365);
insert into public.vehicles (id, company_id, business_unit_id, kind, plate, unit_type, capacity_kg) values
  ('e8000000-0000-4000-8000-00000000000a', 'c8000000-0000-4000-8000-000000000002', tests.val('bu_a'),
   'rigid', 'DES8001', 'dry_van', 30000);
insert into public.location_consents (user_id, policy_version, platform)
values ('a8000000-0000-4000-8000-000000000005', '2026-10-16', 'ios');

select tests.trip('trip1', 'm', 'g', 1);
select tests.trip('trip_s', 'm', 's', 2);
-- On the road an hour ago, already loaded (no loading_finished event: every
-- point counts).
update public.trips set status = 'in_transit', started_at = now() - interval '2 hours'
where id in (tests.val('trip1'), tests.val('trip_s'));

-- ---------------------------------------------------------------------------
-- Privileges
-- ---------------------------------------------------------------------------
select ok(
  not has_function_privilege('authenticated', 'public.trip_route_watch_points()', 'execute')
  and not has_function_privilege('authenticated', 'public.notify_route_deviation(public.trips, public.notification_type, uuid, double precision)', 'execute')
  and not has_function_privilege('authenticated', 'public.trip_route_approximate_line(uuid, jsonb)', 'execute')
  and not has_function_privilege('authenticated', 'public.route_deviation_threshold_m(text)', 'execute')
  and not has_function_privilege('authenticated', 'public.trip_route_deviation_close()', 'execute')
  and not has_function_privilege('service_role', 'public.trip_route_watch_points()', 'execute'),
  'the detection and its helpers are internal');
select ok(
  has_function_privilege('authenticated', 'public.request_trip_route_path(uuid)', 'execute')
  and not has_function_privilege('anon', 'public.request_trip_route_path(uuid)', 'execute')
  and has_function_privilege('service_role', 'public.store_trip_route_path_service(uuid, timestamptz, text, text, jsonb, bigint, timestamptz, double precision)', 'execute')
  and not has_function_privilege('authenticated', 'public.store_trip_route_path_service(uuid, timestamptz, text, text, jsonb, bigint, timestamptz, double precision)', 'execute')
  and not has_function_privilege('anon', 'public.store_trip_route_path_service(uuid, timestamptz, text, text, jsonb, bigint, timestamptz, double precision)', 'execute'),
  'signed-in users ask for the road; only the service role stores it');
select ok(
  has_table_privilege('authenticated', 'public.trip_route_deviations', 'select')
  and not has_table_privilege('authenticated', 'public.trip_route_deviations', 'insert')
  and not has_table_privilege('authenticated', 'public.trip_route_deviations', 'update')
  and not has_table_privilege('authenticated', 'public.trip_route_deviations', 'delete')
  and not has_table_privilege('anon', 'public.trip_route_deviations', 'select')
  and not has_table_privilege('authenticated', 'public.trip_route_watch', 'select')
  and not has_table_privilege('anon', 'public.trip_route_watch', 'select'),
  'the episodes are only read; the state of the detection is not even read');
select ok(
  (select relrowsecurity from pg_class where oid = 'public.trip_route_deviations'::regclass)
  and (select relrowsecurity from pg_class where oid = 'public.trip_route_watch'::regclass),
  'RLS is on in both tables');

-- ---------------------------------------------------------------------------
-- The approximate trace
-- ---------------------------------------------------------------------------
select is(
  (select concat_ws(',', path_source, extensions.st_npoints(path::extensions.geometry),
                    extensions.st_astext(extensions.st_linefromencodedpolyline(path_polyline, 5)))
   from public.trip_routes where trip_id = tests.val('trip1')),
  'approximate,3,LINESTRING(-100.3161 25.6866,-102 23,-103.3496 20.6597)',
  'the stored route is drawn from the pickup through the ends of its segments to the delivery');
select is((select concat_ws(',', path_source, jsonb_array_length(segments)) from public.trip_routes where trip_id = tests.val('trip_s')),
  'approximate,0', 'a trip without a corridor has only the line between its ends (97_route_for_every_trip)');

-- ---------------------------------------------------------------------------
-- The detection (approximate trace: 15 km)
-- ---------------------------------------------------------------------------
-- On the route: halfway A – B. Off it: 0.5° east of there, 45 km from the
-- line (it runs to the south-west); 0.6° east, 54 km; 0.8°, 71 km.
select is(tests.send('trip1', 1, 24.34, -101.16), '1', 'a point on the route is stored');
select is(tests.episodes('trip1'), 'none', 'inside the route: nothing');
select is(tests.send('trip1', 2, 24.34, -100.66), '1', 'a point off the route is stored');
select is(tests.episodes('trip1'), 'none', 'out once: nothing yet');
select is(tests.notes('trip1', 'trip_route_deviation'), '0,0,0,0,0,0', 'and nobody is told');
select tests.send('trip1', 3, 24.34, -101.16);
select tests.send('trip1', 4, 24.34, -100.66);
select is(tests.episodes('trip1'), 'none', 'a point back in between resets the count');
select is(tests.send('trip1', 5, 24.34, -100.66, 6, 24.34, -100.56), '2', 'two more off the route');
select is(tests.episodes('trip1'), '4:-:-:54',
  'out in two positions in a row (minutes 4 and 5, 45 km; then 6, 54 km): an episode from the first of them, with the farthest distance');
select is(tests.notes('trip1', 'trip_route_deviation'), '1,1,0,1,0,0',
  'the Gerente, the coordinator of the unit and the operator are told; not another unit, the client or another carrier');
select is(
  (select concat_ws(',', data ->> 'audience', data ->> 'originCity', data ->> 'destinationCity', data ->> 'distanceKm')
   from public.notifications
   where user_id = 'a8000000-0000-4000-8000-000000000005' and type = 'trip_route_deviation'),
  'operator,Monterrey,Guadalajara,44.9', 'the operator''s alert says it is theirs, with the route and the distance');
select is(
  (select (data ? 'audience')::text from public.notifications
   where user_id = 'a8000000-0000-4000-8000-000000000002' and type = 'trip_route_deviation'),
  'false', 'the staff''s does not');

select tests.send('trip1', 7, 24.34, -100.36);
select is(tests.episodes('trip1'), '4:-:-:71', 'farther off: the same episode grows');
select is(tests.notes('trip1', 'trip_route_deviation'), '1,1,0,1,0,0', 'and nobody is told again');
select is(
  (select concat_ws(',', round(last_distance_m / 1000.0), last_lat, last_lng) from public.trip_route_deviations
   where trip_id = tests.val('trip1')),
  '71,24.34,-100.36', 'the episode keeps the last position off the route');
select tests.send('trip1', 8, 24.34, -101.16);
select is(tests.episodes('trip1'), '4:-:-:71', 'back once: still open');
select tests.send('trip1', 9, 24.34, -100.66, 10, 24.34, -101.16);
select is(tests.episodes('trip1'), '4:-:-:71', 'out again, then back once: still open');
select is(tests.notes('trip1', 'trip_route_resumed'), '0,0,0,0,0,0', 'nobody is told it came back');
select tests.send('trip1', 11, 24.34, -101.16);
select is(tests.episodes('trip1'), '4:10:resumed:71',
  'back in two positions in a row: closed when the first of them was recorded');
select is(tests.notes('trip1', 'trip_route_resumed'), '1,1,0,1,0,0', 'and the same people are told');

select is(tests.send('trip1', 0, 24.34, -100.36, 1, 24.34, -100.36), '1',
  'a late batch: only the point not stored yet is kept');
select is(tests.episodes('trip1'), '4:10:resumed:71', 'and points older than the last measured one are not measured');

-- ---------------------------------------------------------------------------
-- The thresholds of the admin
-- ---------------------------------------------------------------------------
select is(
  tests.as_user('a8000000-0000-4000-8000-000000000002',
    $$ select public.admin_set_platform_setting('route_deviation.approximate_km', '100') $$),
  '42501: only admins can change platform settings', 'only an admin changes a threshold');
select is(
  (select string_agg(tests.as_user('a8000000-0000-4000-8000-000000000008',
     format('select public.admin_set_platform_setting(%L, %L)', k, v)), ' | ' order by k, v)
   from (values ('route_deviation.road_km', '"5"'), ('route_deviation.road_km', '0.5'),
                ('route_deviation.road_km', '101'), ('route_deviation.road_km', '5.55'),
                ('route_deviation.approximate_km', 'null')) x (k, v)),
  '22023: invalid value for route_deviation.approximate_km | 22023: invalid value for route_deviation.road_km | 22023: invalid value for route_deviation.road_km | 22023: invalid value for route_deviation.road_km | 22023: invalid value for route_deviation.road_km',
  'a threshold is a number of km from 1 to 100 with one decimal at most');
select is(
  tests.as_user('a8000000-0000-4000-8000-000000000008',
    $$ select public.admin_set_platform_setting('route_deviation.approximate_km', '100') $$),
  '', 'the admin raises the approximate one to 100 km');
select ok(
  exists (select 1 from public.audit_log a
          where a.table_name = 'platform_settings' and a.new_data ->> 'key' = 'route_deviation.approximate_km'
            and a.actor_id = 'a8000000-0000-4000-8000-000000000008'),
  'and the change is in the audit log');
select tests.send('trip1', 20, 24.34, -100.66, 21, 24.34, -100.66);
select is(tests.episodes('trip1'), '4:10:resumed:71', '45 km off is inside the new threshold');
select tests.as_user('a8000000-0000-4000-8000-000000000008',
  $$ select public.admin_set_platform_setting('route_deviation.approximate_km', '15') $$);

-- ---------------------------------------------------------------------------
-- No route, or not on the road yet
-- ---------------------------------------------------------------------------
select tests.send('trip_s', 1, 22.0, -98.0, 2, 22.0, -98.0);
select is(tests.episodes('trip_s'), 'none', 'a trip whose road was never drawn is never off it');

select tests.trip('trip2', 'm', 'g', 3);
update public.trips set status = 'en_route_to_pickup', started_at = now() - interval '2 hours'
where id = tests.val('trip2');
select tests.send('trip2', 1, 24.34, -100.66, 2, 24.34, -100.66);
select is(tests.episodes('trip2'), 'none', 'on the way to the pickup nothing is measured');
-- Loaded at minute 30: the earlier points do not count, the later ones do.
update public.trips set status = 'in_transit' where id = tests.val('trip2');
insert into public.trip_events (trip_id, event_type, from_status, to_status, occurred_at)
values (tests.val('trip2'), 'loading_finished', 'loading', 'in_transit',
        date_trunc('minute', now()) - interval '1 hour' + interval '30 minutes');
select tests.send('trip2', 28, 24.34, -100.66, 29, 24.34, -100.66);
select is(tests.episodes('trip2'), 'none', 'points recorded before leaving the pickup are not measured');
select tests.send('trip2', 31, 24.34, -100.66, 32, 24.34, -100.66);
select is(tests.episodes('trip2'), '31:-:-:45', 'after it, two off the route open an episode');
update public.trips set status = 'delivered', delivered_at = now() where id = tests.val('trip2');
select is(
  (select concat_ws(',', end_reason, ended_at is not null) from public.trip_route_deviations where trip_id = tests.val('trip2')),
  'trip_ended,t', 'the end of the trip closes the open episode');
select is(tests.notes('trip2', 'trip_route_resumed'), '0,0,0,0,0,0', 'without saying it came back');
select tests.send('trip2', 40, 24.34, -100.66, 41, 24.34, -100.66);
select is((select count(*)::integer from public.trip_route_deviations where trip_id = tests.val('trip2')), 1,
  'a delivered trip is not measured any more');

-- ---------------------------------------------------------------------------
-- RLS of the episodes
-- ---------------------------------------------------------------------------
select is(tests.as_user('a8000000-0000-4000-8000-000000000002',
  format('select count(*) from public.trip_route_deviations where trip_id = %L', tests.val('trip1'))), '1',
  'the Gerente reads the episodes');
select is(tests.as_user('a8000000-0000-4000-8000-000000000003',
  format('select count(*) from public.trip_route_deviations where trip_id = %L', tests.val('trip1'))), '1',
  'the coordinator of the trip''s unit reads them');
select is(tests.as_user('a8000000-0000-4000-8000-000000000005',
  format('select count(*) from public.trip_route_deviations where trip_id = %L', tests.val('trip1'))), '1',
  'its operator reads them');
select is(tests.as_user('a8000000-0000-4000-8000-000000000008',
  'select count(*) from public.trip_route_deviations'), '2', 'the admin reads them all');
select is(
  (select string_agg(tests.as_user(u, 'select count(*) from public.trip_route_deviations'), ',' order by u)
   from unnest(array['a8000000-0000-4000-8000-000000000001', 'a8000000-0000-4000-8000-000000000004',
                     'a8000000-0000-4000-8000-000000000006', 'a8000000-0000-4000-8000-000000000007']::uuid[]) u),
  '0,0,0,0', 'never the client, a coordinator of another unit, another operator or another carrier');
select is(
  tests.as_user('a8000000-0000-4000-8000-000000000002',
    format('update public.trip_route_deviations set ended_at = now(), end_reason = %L returning id', 'resumed')),
  '42501: permission denied for table trip_route_deviations', 'nobody closes an episode by hand');
select is(
  tests.as_user('a8000000-0000-4000-8000-000000000002',
    format('delete from public.trip_route_deviations where trip_id = %L returning id', tests.val('trip1'))),
  '42501: permission denied for table trip_route_deviations', 'nor deletes it');
select is(
  tests.as_user('a8000000-0000-4000-8000-000000000005',
    format('insert into public.trip_route_deviations (trip_id, started_at, max_distance_m, last_distance_m, last_lat, last_lng, last_recorded_at, threshold_m, path_source) values (%L, now(), 0, 0, 0, 0, now(), 1, %L) returning id',
           tests.val('trip1'), 'road')),
  '42501: permission denied for table trip_route_deviations', 'nor invents one');
select is(
  tests.as_user('a8000000-0000-4000-8000-000000000002', 'select count(*) from public.trip_route_watch'),
  '42501: permission denied for table trip_route_watch', 'nobody reads the state of the detection');
set local role anon;
select throws_ok('select count(*) from public.trip_route_deviations', '42501', null, 'anon reads nothing');
reset role;

-- ---------------------------------------------------------------------------
-- The road trace
-- ---------------------------------------------------------------------------
select is(
  (select string_agg(tests.as_user(u, format('select count(*) from public.request_trip_route_path(%L)', tests.val('trip1'))), ' | ' order by u)
   from unnest(array['a8000000-0000-4000-8000-000000000001', 'a8000000-0000-4000-8000-000000000004',
                     'a8000000-0000-4000-8000-000000000006', 'a8000000-0000-4000-8000-000000000007']::uuid[]) u),
  '42501: trip not found | 42501: trip not found | 42501: trip not found | 42501: trip not found',
  'the client, another unit, another operator and another carrier cannot ask for the road');
select is(
  tests.as_user('a8000000-0000-4000-8000-000000000005',
    format('select points::text from public.request_trip_route_path(%L)', tests.val('trip1'))),
  '[{"lat": 25.6866, "lng": -100.3161}, {"lat": 23, "lng": -102}, {"lat": 20.6597, "lng": -103.3496}]',
  'its operator gets the points the road goes through');
select is(
  tests.as_user('a8000000-0000-4000-8000-000000000003',
    format('select count(*) from public.request_trip_route_path(%L)', tests.val('trip1'))),
  '0', 'asked again within 10 minutes: nothing to do (one request at a time)');
update public.trip_routes set path_requested_at = now() - interval '11 minutes' where trip_id = tests.val('trip1');
select is(
  tests.as_user('a8000000-0000-4000-8000-000000000003',
    format('select count(*) from public.request_trip_route_path(%L)', tests.val('trip1'))),
  '1', 'after that, the coordinator of the unit may ask again');

-- The service role stores Google's polyline (here: A, a bend, B, C).
set local role service_role;
select set_config('request.jwt.claims', '{"role": "service_role"}', true);
select is(
  public.store_trip_route_path_service(tests.val('trip1'), now() - interval '1 day', tests.road()),
  false, 'a route assigned again meanwhile is not overwritten');
select throws_ok(
  format($$ select public.store_trip_route_path_service(%L, (select assigned_at from public.trip_routes where trip_id = %L), %L) $$,
         tests.val('trip1'), tests.val('trip1'), '_p~iF~ps|U_ulLnnqC_mqNvxq`@'),
  '22023', 'invalid polyline', 'a trace that does not start at the pickup nor end at the delivery is refused');
select throws_ok(
  format($$ select public.store_trip_route_path_service(%L, now(), %L) $$, tests.val('trip1'), '~'),
  '22023', 'invalid polyline', 'and a broken one');
select is(
  public.store_trip_route_path_service(
    tests.val('trip1'), (select assigned_at from public.trip_routes where trip_id = tests.val('trip1')), tests.road()),
  true, 'the road through the points is stored');
reset role;
select is(
  (select concat_ws(',', path_source, path_provider, extensions.st_npoints(path::extensions.geometry))
   from public.trip_routes where trip_id = tests.val('trip1')),
  'road,google,4', 'the trace is now by road');
select is(
  tests.as_user('a8000000-0000-4000-8000-000000000002',
    format('select count(*) from public.request_trip_route_path(%L)', tests.val('trip1'))),
  '0', 'and nothing is left to ask on the road (84_truck_route: before leaving, HERE may still replace it)');

-- By road the threshold is 5 km: about 7 km off the bend counts.
select tests.send('trip1', 30, 24.2, -100.92, 31, 24.2, -100.92);
select is(tests.episodes('trip1'), '4:10:resumed:71 30:-:-:7', 'with the road trace, 7 km off is off the route');
select is(
  (select concat_ws(',', threshold_m, path_source) from public.trip_route_deviations
   where trip_id = tests.val('trip1') and ended_at is null),
  '5000,road', 'the episode keeps what it was measured against');

-- A new list of segments (the admin edited the road, the trip is assigned
-- again) draws the approximate trace again.
update public.trips set status = 'assigned' where id = tests.val('trip1');
select is(
  (select end_reason from public.trip_route_deviations where trip_id = tests.val('trip1')
   order by started_at desc limit 1),
  'trip_ended', 'leaving the road statuses closes the open episode');
update public.road_segments set to_lat = 23.1 where id = '80000000-0000-4000-8000-0000000000ab';
update public.road_segments set from_lat = 23.1 where id = '80000000-0000-4000-8000-0000000000bc';
select tests.as_user('a8000000-0000-4000-8000-000000000002',
  format('select public.assign_trip(%L, %L, %L)', tests.val('trip1'), 'e8000000-0000-4000-8000-00000000000a',
         'd8000000-0000-4000-8000-000000000005'));
select is(
  (select concat_ws(',', path_source, extensions.st_astext(extensions.st_linefromencodedpolyline(path_polyline, 5)))
   from public.trip_routes where trip_id = tests.val('trip1')),
  'approximate,LINESTRING(-100.3161 25.6866,-102 23.1,-103.3496 20.6597)',
  'a route with other segments gets its approximate trace again');
select is(
  (select count(*)::integer from public.trip_routes
   where trip_id = tests.val('trip1') and path_source = 'approximate' and path is not null and path_requested_at is null),
  1, 'with its geography for the detection, ready to be asked by road');

-- ---------------------------------------------------------------------------
-- A new trace starts the streaks again (they were measured against the old one)
-- ---------------------------------------------------------------------------
insert into public.trip_route_watch (trip_id, out_streak, out_since, out_max_m, in_streak, in_since)
values (tests.val('trip1'), 1, now(), 9000, 1, now())
on conflict (trip_id) do update
  set out_streak = 1, out_since = now(), out_max_m = 9000, in_streak = 1, in_since = now();
set local role service_role;
select set_config('request.jwt.claims', '{"role": "service_role"}', true);
select is(
  public.store_trip_route_path_service(
    tests.val('trip1'), (select assigned_at from public.trip_routes where trip_id = tests.val('trip1')), tests.road()),
  true, 'the road trace replaces the approximate one');
reset role;
select is(
  (select concat_ws(',', out_streak, in_streak, out_since is null, in_since is null, out_max_m)
   from public.trip_route_watch where trip_id = tests.val('trip1')),
  '0,0,t,t,0', 'storing the road trace resets the pending streaks');
update public.trip_route_watch set out_streak = 1, out_since = now() where trip_id = tests.val('trip1');
update public.trip_routes set segments = segments || '[]'::jsonb, path_source = path_source
where trip_id = tests.val('trip1');
update public.trip_routes set segments = (select jsonb_agg(e) from jsonb_array_elements(segments) e)
where trip_id = tests.val('trip1');
select is(
  (select out_streak from public.trip_route_watch where trip_id = tests.val('trip1')),
  1, 'the same segments keep the streaks');
update public.trip_routes set segments = segments || jsonb_build_array(segments -> 0)
where trip_id = tests.val('trip1');
select is(
  (select out_streak from public.trip_route_watch where trip_id = tests.val('trip1')),
  0, 'other segments redraw the trace and reset the streaks');

-- ---------------------------------------------------------------------------
-- Cache of Routes traces: the service role only
-- ---------------------------------------------------------------------------
set local role service_role;
select set_config('request.jwt.claims', '{"role": "service_role"}', true);
select is(public.get_route_path_service(repeat('a', 64)), null, 'an unknown key has no trace');
select lives_ok($$ select public.put_route_path_service(repeat('a', 64), '_p~iF~ps|U_ulLnnqC_mqNvxq`@') $$,
  'the function caches a trace');
select is(public.get_route_path_service(repeat('a', 64)) ->> 'polyline', '_p~iF~ps|U_ulLnnqC_mqNvxq`@', 'and reads it back');
select throws_ok($$ select public.put_route_path_service('not-a-hash', 'ab') $$, '23514', null,
  'the key must be a SHA-256');
reset role;
update public.route_path_cache set fetched_at = now() - interval '31 days';
set local role service_role;
select set_config('request.jwt.claims', '{"role": "service_role"}', true);
select is(public.get_route_path_service(repeat('a', 64)), null, 'a trace older than 30 days is not used');
reset role;
set local role authenticated;
select set_config('request.jwt.claims',
  jsonb_build_object('sub', 'a8000000-0000-4000-8000-000000000002', 'role', 'authenticated')::text, true);
select throws_ok($$ select public.get_route_path_service(repeat('a', 64)) $$, '42501', null,
  'a user cannot read the cache');
select throws_ok($$ select public.put_route_path_service(repeat('b', 64), 'ab') $$, '42501', null,
  'nor write it');
select throws_ok($$ select * from public.route_path_cache $$, '42501', null, 'nor read the table');
reset role;
set local role anon;
select throws_ok($$ select public.get_route_path_service(repeat('a', 64)) $$, '42501', null,
  'anon cannot read the cache');
select throws_ok($$ select * from public.route_path_cache $$, '42501', null, 'nor the table');
reset role;

-- ---------------------------------------------------------------------------
-- Inventory
-- ---------------------------------------------------------------------------
select is(
  (select value::text from public.platform_settings where key = 'route_deviation.road_km'), '5',
  'the road threshold defaults to 5 km');
select is(public.route_deviation_threshold_m('approximate'), 15000::double precision,
  'the approximate one to 15 km');
update public.platform_settings set value = '"x"' where key = 'route_deviation.road_km';
select is(public.route_deviation_threshold_m('road'), 5000::double precision,
  'an odd setting falls back to the default');
select is(public.route_deviation_streak(), 2, 'two positions in a row');
select is(
  (select count(*)::integer from pg_trigger
   where tgname in ('trip_locations_route_watch', 'trips_route_deviation_close', 'trip_routes_approximate_path')
     and not tgisinternal),
  3, 'the three triggers are in place');

select * from finish();
rollback;
