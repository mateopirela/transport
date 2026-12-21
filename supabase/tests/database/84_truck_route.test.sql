-- W5 · The assigned route drawn for a truck (D31-E3):
--   * request_trip_route_path answers the trip's truck (kind, body, axles,
--     weight of the load, hazardous) and who drew the trace it has, only to
--     who reads the route; a trace of HERE is never asked again and one of
--     Google only before the trip leaves, once an hour;
--   * store_trip_route_path_service keeps the provider, the truck and the
--     tolls, and refuses what does not add up;
--   * another truck, even with the same axles, or the same one edited before
--     the trip leaves, draws the trace again;
--   * the cache keeps who drew each trace; only the service role uses it;
--   * RLS of trip_routes does not change: the new columns are the route's.
-- The catalog and fixtures are those of 81_route_deviation.
begin;
create extension if not exists pgtap with schema extensions;
-- This file has direct loads, as those published before N-D4 closed
-- publish_load: the owner of the tables publishes them.
create function pg_temp.publish_direct(p_load_id uuid) returns void language sql security definer set search_path = ''
as $$ update public.loads set status = 'published', published_at = now() where id = p_load_id $$;

select plan(57);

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
  values (p_id, 'authenticated', 'authenticated', p_id::text || '@w5truck.test', now(),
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
   'rigid', 'DES8001', 'dry_van', 30000),
  ('e8000000-0000-4000-8000-00000000000b', 'c8000000-0000-4000-8000-000000000002', tests.val('bu_a'),
   'trailer', 'DES8002', 'tanker', 30000);
-- The same axles (and tolls), another body: only the truck changes.
update public.vehicles set axle_count = 5 where company_id = 'c8000000-0000-4000-8000-000000000002';

select tests.trip('trip1', 'm', 'g', 1);

create function tests.assigned_at()
returns timestamptz
language sql
stable
as $$ select assigned_at from public.trip_routes where trip_id = tests.val('trip1') $$;

-- The service role stores a trace of trip1: 'true', 'false' or the error.
create function tests.store(p_provider text, p_truck jsonb, p_cents bigint, p_at timestamptz)
returns text
language plpgsql
as $$
declare
  v boolean;
  v_assigned timestamptz := tests.assigned_at();
  v_trip uuid := tests.val('trip1');
begin
  perform set_config('request.jwt.claims', '{"role": "service_role"}', true);
  execute 'set local role service_role';
  begin
    v := public.store_trip_route_path_service(v_trip, v_assigned, tests.road(), p_provider, p_truck, p_cents, p_at);
  exception when others then
    execute 'reset role';
    return sqlstate || ': ' || sqlerrm;
  end;
  execute 'reset role';
  return v::text;
end;
$$;

create function tests.trace()
returns text
language sql
stable
as $$
  select concat_ws(',', path_source, coalesce(path_provider, '-'), coalesce(path_truck ->> 'unitType', '-'),
                   coalesce(path_tolls_cents::text, '-'), path_tolls_at is not null, path_requested_at is not null)
  from public.trip_routes where trip_id = tests.val('trip1');
$$;

create function tests.ask(p_uid uuid)
returns text
language sql
as $$
  select tests.as_user(p_uid, format(
    'select concat_ws(%L, jsonb_array_length(points), truck, coalesce(provider, %L)) from public.request_trip_route_path(%L)',
    ' ', '-', tests.val('trip1')));
$$;
grant execute on all functions in schema tests to authenticated, anon, service_role;

-- ---------------------------------------------------------------------------
-- Privileges
-- ---------------------------------------------------------------------------
select ok(
  not has_function_privilege('authenticated', 'public.trip_route_truck(uuid)', 'execute')
  and not has_function_privilege('anon', 'public.trip_route_truck(uuid)', 'execute')
  and not has_function_privilege('service_role', 'public.trip_route_truck(uuid)', 'execute'),
  'the truck of a trip is internal: only request_trip_route_path answers it');
select ok(
  has_function_privilege('authenticated', 'public.request_trip_route_path(uuid)', 'execute')
  and not has_function_privilege('anon', 'public.request_trip_route_path(uuid)', 'execute'),
  'signed-in users ask for the road, anon does not');
select ok(
  (select bool_and(has_function_privilege('service_role', f, 'execute')
                   and not has_function_privilege('authenticated', f, 'execute')
                   and not has_function_privilege('anon', f, 'execute'))
   from unnest(array[
     'public.store_trip_route_path_service(uuid, timestamptz, text, text, jsonb, bigint, timestamptz, double precision)',
     'public.get_route_path_service(text)', 'public.put_route_path_service(text, text, text, bigint, double precision)']) f),
  'only the service role stores a trace and uses the cache');
select is(
  (select count(*)::integer from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'public'
     and p.proname in ('request_trip_route_path', 'store_trip_route_path_service', 'get_route_path_service', 'put_route_path_service')),
  4, 'the versions of T5 are gone: one signature of each');
select ok(
  not has_table_privilege('authenticated', 'public.trip_routes', 'update')
  and not has_any_column_privilege('authenticated', 'public.trip_routes', 'update')
  and not has_any_column_privilege('anon', 'public.trip_routes', 'select'),
  'nobody writes who drew a trace by hand');

-- ---------------------------------------------------------------------------
-- The truck
-- ---------------------------------------------------------------------------
select is(tests.trace(), 'approximate,-,-,-,f,f', 'an assigned trip starts with the approximate trace, of nobody');
select is(
  (select string_agg(tests.ask(u), ' | ' order by u)
   from unnest(array['a8000000-0000-4000-8000-000000000001', 'a8000000-0000-4000-8000-000000000004',
                     'a8000000-0000-4000-8000-000000000006', 'a8000000-0000-4000-8000-000000000007']::uuid[]) u),
  '42501: trip not found | 42501: trip not found | 42501: trip not found | 42501: trip not found',
  'the client, another unit, another operator and another carrier learn nothing of the truck');
select is(tests.trace(), 'approximate,-,-,-,f,f', 'and their calls do not count as asking');
select is(
  tests.ask('a8000000-0000-4000-8000-000000000005'),
  '3 {"kind": "rigid", "axles": 5, "hazmat": false, "cargoKg": 8000.00, "unitType": "dry_van"} -',
  'its operator gets the points, the truck with its load, and that nobody drew it');
select is(tests.ask('a8000000-0000-4000-8000-000000000005'), null, 'asked again at once: nothing to do');

create function tests.truck_of(p_kind text, p_unit text, p_axles integer)
returns text
language plpgsql
as $$
declare
  v text;
begin
  update public.vehicles
  set kind = p_kind::public.vehicle_kind, unit_type = p_unit::public.unit_type, axle_count = p_axles,
      capacity_kg = case when p_kind = 'tractor' then null else 30000 end
  where id = 'e8000000-0000-4000-8000-00000000000a';
  v := public.trip_route_truck(tests.val('trip1')) ->> 'unitType' || ' ' || (public.trip_route_truck(tests.val('trip1')) ->> 'axles');
  update public.vehicles set kind = 'rigid', unit_type = 'dry_van', axle_count = 5, capacity_kg = 30000
  where id = 'e8000000-0000-4000-8000-00000000000a';
  return v;
end;
$$;
select is(tests.truck_of('tractor', null, 6), 'dry_van 6', 'a tractor takes the body the load asks for');
select is(tests.truck_of('trailer', 'refrigerated', null), 'refrigerated 5', 'a trailer without axles counts as 5');
select is(tests.truck_of('rigid', 'rabon', null), 'rabon 2', 'and a rabón as 2, as its tolls do');
update public.loads set special_requirements = '{hazmat_permit}'
where id = (select load_id from public.trips where id = tests.val('trip1'));
select is(public.trip_route_truck(tests.val('trip1')) ->> 'hazmat', 'true', 'a load with a hazardous materials permit says so');
update public.loads set special_requirements = '{}'
where id = (select load_id from public.trips where id = tests.val('trip1'));

-- ---------------------------------------------------------------------------
-- What the service role may store
-- ---------------------------------------------------------------------------
select is(tests.store('waze', null, null, null), '22023: invalid trace', 'an unknown provider is refused');
select is(tests.store(null, null, null, null), '22023: invalid trace', 'and none');
select is(tests.store('here', null, null, null), '22023: invalid trace', 'HERE without its truck is refused');
select is(tests.store('google', '{}', null, null), '22023: invalid trace', 'and Google with one');
select is(tests.store('google', null, 100, now()), '22023: invalid trace', 'Google gives no tolls');
select is(tests.store('here', '{}', 100, null), '22023: invalid trace', 'tolls without their date are refused');
select is(tests.store('here', '{}', -1, now()), '22023: invalid trace', 'and negative ones');
select is(tests.trace(), 'approximate,-,-,-,f,t', 'nothing of that was stored');
select is(
  tests.as_user('a8000000-0000-4000-8000-000000000008',
    format('select public.store_trip_route_path_service(%L, now(), %L, %L, %L)', tests.val('trip1'), tests.road(), 'here', '{}')),
  '42501: permission denied for function store_trip_route_path_service', 'not even an admin stores a trace');

-- ---------------------------------------------------------------------------
-- Google first, then HERE
-- ---------------------------------------------------------------------------
select is(tests.store('google', null, null, null), 'true', 'without HERE, the road of Google is stored');
select is(tests.trace(), 'road,google,-,-,f,t', 'as Google''s, without truck nor tolls');
select is(tests.ask('a8000000-0000-4000-8000-000000000002'), null, 'it is not asked again at once');
update public.trip_routes set path_requested_at = now() - interval '61 minutes' where trip_id = tests.val('trip1');
select matches(tests.ask('a8000000-0000-4000-8000-000000000002'), ' google$', 'an hour later it is, saying it is Google''s');
select is(tests.store('google', null, null, null), 'false', 'Google does not replace Google');
-- The trip is on the road: its route is not moved.
update public.trip_routes set path_requested_at = null where trip_id = tests.val('trip1');
update public.trips set status = 'in_transit', started_at = now() where id = tests.val('trip1');
select is(tests.ask('a8000000-0000-4000-8000-000000000002'), null, 'a trip on the road does not ask for another route');
select is(tests.store('here', public.trip_route_truck(tests.val('trip1')), 74800, now()), 'false',
  'nor takes one asked for before it left');
select is(tests.trace(), 'road,google,-,-,f,f', 'and keeps the one its operator follows');
update public.trips set status = 'assigned', started_at = null where id = tests.val('trip1');
select is(tests.store('here', public.trip_route_truck(tests.val('trip1')), 74800, '2026-12-10 18:00+00'), 'true',
  'before leaving, HERE replaces it');
select is(tests.trace(), 'road,here,dry_van,74800,t,f', 'with its truck and its tolls');
select is(tests.ask('a8000000-0000-4000-8000-000000000002'), null, 'and nothing is left to ask');
select is(tests.store('google', null, null, null), 'false', 'Google never replaces HERE');

-- ---------------------------------------------------------------------------
-- Another truck
-- ---------------------------------------------------------------------------
create function tests.assign(p_vehicle text)
returns text
language sql
as $$
  select tests.as_user('a8000000-0000-4000-8000-000000000002',
    format('select public.assign_trip(%L, %L, %L)', tests.val('trip1'), 'e8000000-0000-4000-8000-00000000000' || p_vehicle,
           'd8000000-0000-4000-8000-000000000005'));
$$;
select tests.assign('a');
select is(tests.trace(), 'road,here,dry_van,74800,t,f', 'assigned again with the same truck, the route stays');
select tests.assign('b');
select is(tests.trace(), 'approximate,-,-,-,f,f', 'another truck with the same axles and road draws it again');
select matches(tests.ask('a8000000-0000-4000-8000-000000000002'), '"unitType": "tanker"', 'and asks with the new one');
select is(tests.store('google', null, null, null), 'true', 'a road of Google');
select tests.assign('a');
select is(tests.trace(), 'road,google,-,-,f,t', 'is of no truck in particular: it stays');

-- The same truck, edited by the Gerente (the app writes the row) before the trip leaves.
create function tests.edit(p_set text)
returns text
language sql
as $$
  select tests.as_user('a8000000-0000-4000-8000-000000000002',
    format('update public.vehicles set %s where id = %L returning true', p_set, 'e8000000-0000-4000-8000-00000000000a'));
$$;
create function tests.store_here()
returns text
language sql
as $$ select tests.store('here', public.trip_route_truck(tests.val('trip1')), 74800, now()) $$;
select is(tests.store_here(), 'true', 'HERE again');
select is(tests.edit($$fleet_number = 'T-1'$$), 'true', 'the Gerente edits something else of the truck');
select is(tests.trace(), 'road,here,dry_van,74800,t,f', 'and its route stays');
select is(tests.edit('axle_count = 6'), 'true', 'then its axles');
select is(tests.trace(), 'approximate,-,-,-,f,f', 'the route of the truck as it was goes');
select matches(tests.ask('a8000000-0000-4000-8000-000000000002'), '"axles": 6', 'and is asked with the new axles');
select is(tests.store('here', jsonb_set(public.trip_route_truck(tests.val('trip1')), '{axles}', '5'), 1, now()), 'false',
  'a trace asked for before the edit is not stored');
select is(tests.store_here(), 'true', 'the one of the truck as it is, is');
select is(tests.edit($$unit_type = 'flatbed'$$), 'true', 'another body');
select is(tests.trace(), 'approximate,-,-,-,f,f', 'is another truck too');
select is(tests.store_here(), 'true', 'drawn again');
update public.trips set status = 'in_transit', started_at = now() where id = tests.val('trip1');
select is(tests.edit('axle_count = 5'), 'true', 'a truck edited on the road');
select is(tests.trace(), 'road,here,flatbed,74800,t,f', 'keeps the route its operator follows');
update public.trips set status = 'assigned', started_at = null where id = tests.val('trip1');

-- ---------------------------------------------------------------------------
-- The cache
-- ---------------------------------------------------------------------------
set local role service_role;
select set_config('request.jwt.claims', '{"role": "service_role"}', true);
select public.put_route_path_service(repeat('a', 64), tests.road(), 'here', 74800);
select public.put_route_path_service(repeat('b', 64), tests.road());
select is(
  (select string_agg(concat_ws(',', v ->> 'provider', coalesce(v ->> 'tollsCents', '-'), v ->> 'polyline' = tests.road(),
                               (v ->> 'fetchedAt')::timestamptz = now()), ' | ')
   from (values (public.get_route_path_service(repeat('a', 64))), (public.get_route_path_service(repeat('b', 64)))) x (v)),
  'here,74800,t,t | google,-,t,t', 'each trace comes back with who drew it, its tolls and its date');
select throws_ok($$ select public.put_route_path_service(repeat('c', 64), 'abcd', 'google', 100) $$, '23514', null,
  'a trace of Google keeps no tolls');
select throws_ok($$ select public.put_route_path_service(repeat('c', 64), 'abcd', 'waze') $$, '23514', null,
  'nor one of anybody else');
reset role;

-- ---------------------------------------------------------------------------
-- RLS: the new columns are read by whom the route was
-- ---------------------------------------------------------------------------
select is(
  (select string_agg(tests.as_user(u, 'select count(path_provider) from public.trip_routes'), ',' order by u)
   from unnest(array['a8000000-0000-4000-8000-000000000001', 'a8000000-0000-4000-8000-000000000002',
                     'a8000000-0000-4000-8000-000000000003', 'a8000000-0000-4000-8000-000000000004',
                     'a8000000-0000-4000-8000-000000000005', 'a8000000-0000-4000-8000-000000000006',
                     'a8000000-0000-4000-8000-000000000007', 'a8000000-0000-4000-8000-000000000008']::uuid[]) u),
  '0,1,1,0,1,0,0,1',
  'the Gerente, the coordinator of the unit, the operator and the admin; not the client, another unit, operator or carrier');

select * from finish();
rollback;
