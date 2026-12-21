-- X6 · The real dimensions of a unit (20261221000000_vehicle_dimensions.sql):
--   * each one is optional and within a range that catches a slip of units;
--   * the Gerente of the company and the Coordinador of the unit's business
--     unit record them; nobody else does;
--   * the truck of a trip carries the recorded ones, and only those;
--   * recording, changing or removing one before the trip leaves draws again a
--     truck's route; on the road it stays.
-- The catalog and fixtures are those of 84_truck_route.
begin;
create extension if not exists pgtap with schema extensions;
-- This file has direct loads, as those published before N-D4 closed
-- publish_load: the owner of the tables publishes them.
create function pg_temp.publish_direct(p_load_id uuid) returns void language sql security definer set search_path = ''
as $$ update public.loads set status = 'published', published_at = now() where id = p_load_id $$;

select plan(37);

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
  values (p_id, 'authenticated', 'authenticated', p_id::text || '@x6dims.test', now(),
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
-- Ranges
-- ---------------------------------------------------------------------------
create function tests.edit(p_set text, p_uid uuid default 'a8000000-0000-4000-8000-000000000002')
returns text
language sql
as $$
  select tests.as_user(p_uid,
    format('update public.vehicles set %s where id = %L returning true', p_set, 'e8000000-0000-4000-8000-00000000000a'));
$$;
-- The constraint an edit breaks, or 'true'.
create function tests.broken(p_set text)
returns text
language sql
as $$ select coalesce(substring(tests.edit(p_set) from 'violates check constraint "([^"]+)"'), 'true') $$;

select is(
  (select count(*)::integer from public.vehicles
   where num_nonnulls(height_cm, width_cm, length_cm, tare_kg, max_gross_kg) > 0
     and company_id = 'c8000000-0000-4000-8000-000000000002'),
  0, 'a unit registered without dimensions has none');
select is(
  (select array_agg(tests.broken('height_cm = ' || n) order by n) from unnest(array[149, 150, 500, 501]) n),
  array['vehicles_height_cm_range', 'true', 'true', 'vehicles_height_cm_range'], 'height_cm goes from 150 to 500');
select is(tests.edit('height_cm = null'), 'true', 'and may be left empty');
select is(
  (select array_agg(tests.broken('width_cm = ' || n) order by n) from unnest(array[149, 150, 400, 401]) n),
  array['vehicles_width_cm_range', 'true', 'true', 'vehicles_width_cm_range'], 'width_cm goes from 150 to 400');
select is(tests.edit('width_cm = null'), 'true', 'and may be left empty');
select is(
  (select array_agg(tests.broken('length_cm = ' || n) order by n) from unnest(array[299, 300, 3500, 3501]) n),
  array['vehicles_length_cm_range', 'true', 'true', 'vehicles_length_cm_range'], 'length_cm goes from 300 to 3500');
select is(tests.edit('length_cm = null'), 'true', 'and may be left empty');
select is(
  (select array_agg(tests.broken('tare_kg = ' || n) order by n) from unnest(array[499, 500, 60000, 60001]) n),
  array['vehicles_tare_kg_range', 'true', 'true', 'vehicles_tare_kg_range'], 'tare_kg goes from 500 to 60000');
select is(tests.edit('tare_kg = null'), 'true', 'and may be left empty');
select is(
  (select array_agg(tests.broken('max_gross_kg = ' || n) order by n) from unnest(array[999, 1000, 100000, 100001]) n),
  array['vehicles_max_gross_kg_range', 'true', 'true', 'vehicles_max_gross_kg_range'], 'max_gross_kg goes from 1000 to 100000');
select is(tests.edit('max_gross_kg = null'), 'true', 'and may be left empty');
select is(tests.broken('tare_kg = 20000, max_gross_kg = 20000'), 'vehicles_tare_below_gross',
  'the empty weight is below the gross one');

-- ---------------------------------------------------------------------------
-- Who records them
-- ---------------------------------------------------------------------------
select is(tests.edit('height_cm = 410', 'a8000000-0000-4000-8000-000000000003'), 'true',
  'the Coordinador of its business unit records them');
select is(
  (select array_agg(tests.edit('height_cm = 300', u) order by u)
   from unnest(array['a8000000-0000-4000-8000-000000000001', 'a8000000-0000-4000-8000-000000000004',
                     'a8000000-0000-4000-8000-000000000005', 'a8000000-0000-4000-8000-000000000007']::uuid[]) u),
  array[null, null, null, null]::text[],
  'the client, the Coordinador of another unit, its operator and another carrier change nothing');
select is((select height_cm from public.vehicles where id = 'e8000000-0000-4000-8000-00000000000a'), 410, 'it keeps its height');
select is(
  tests.as_user('a8000000-0000-4000-8000-000000000002', format(
    'insert into public.vehicles (company_id, business_unit_id, kind, plate, height_cm, width_cm, length_cm, tare_kg, max_gross_kg)
     values (%L, %L, %L, %L, 415, 255, 2200, 16800, 46500) returning height_cm',
    'c8000000-0000-4000-8000-000000000002', tests.val('bu_a'), 'tractor', 'DES8009')),
  '415', 'the Gerente registers a unit with them');
select matches(
  tests.as_user('a8000000-0000-4000-8000-000000000007', format(
    'insert into public.vehicles (company_id, business_unit_id, kind, plate, height_cm) values (%L, %L, %L, %L, 415)',
    'c8000000-0000-4000-8000-000000000002', tests.val('bu_a'), 'tractor', 'DES8010')),
  '^42501', 'another carrier does not, in a company that is not its own');
select ok(not has_column_privilege('anon', 'public.vehicles', 'height_cm', 'select, insert, update'), 'anon has nothing of them');

-- ---------------------------------------------------------------------------
-- The truck of a trip
-- ---------------------------------------------------------------------------
select is(tests.edit('height_cm = null'), 'true', 'without any recorded');
select is(public.trip_route_truck(tests.val('trip1')),
  '{"kind": "rigid", "axles": 5, "hazmat": false, "cargoKg": 8000.00, "unitType": "dry_van"}'::jsonb,
  'the truck is the one of before, so no stored route changes');
select is(tests.store('here', public.trip_route_truck(tests.val('trip1')), 74800, now()), 'true', 'its route is drawn');
select is(tests.edit('height_cm = 398, tare_kg = 9100'), 'true', 'the Gerente records two');
select is(public.trip_route_truck(tests.val('trip1')) - array['kind', 'axles', 'hazmat', 'cargoKg', 'unitType'],
  '{"heightCm": 398, "tareKg": 9100}'::jsonb, 'the truck carries those two');
select is(tests.trace(), 'approximate,-,-,-,f,f', 'and the route is asked again');
-- Draws the route with p_provider and then edits the unit: what is left.
create function tests.redraw(p_provider text, p_set text)
returns text
language plpgsql
as $$
declare
  v text;
begin
  v := tests.store(p_provider, public.trip_route_truck(tests.val('trip1')), null, null);
  v := v || ' ' || tests.edit(p_set);
  return v || ' ' || split_part(tests.trace(), ',', 1);
end;
$$;
select is(tests.redraw('here', 'width_cm = 250'), 'true true approximate', 'as with its width');
select is(tests.redraw('aws', 'length_cm = 1250'), 'true true approximate', 'its length, drawn by Amazon Location');
select is(tests.redraw('here', 'max_gross_kg = 26000'), 'true true approximate', 'its gross weight');
select is(tests.redraw('aws', 'tare_kg = null'), 'true true approximate', 'or one removed');
-- N1: what the configuration says beyond the number of axles.
create function tests.truck_configuration(p_set text)
returns text
language plpgsql
as $$
declare
  v text;
begin
  v := tests.edit(p_set);
  return v || ' ' || (
    select coalesce(j ->> 'axles', '-') || ' ' || coalesce(j ->> 'truckAxles', '-') || ' ' || coalesce(j ->> 'trailers', '-')
    from (select public.trip_route_truck(tests.val('trip1')) as j) s
  );
end;
$$;
select is(tests.truck_configuration($$axle_configuration = 'C2-R2'$$), 'true 4 2 1', 'a truck of two axles with its trailer');
select is(tests.truck_configuration($$axle_configuration = 'C2-R3'$$), 'true 5 2 1', 'of five axles in all');
select is(tests.redraw('here', $$axle_configuration = 'C3-R2'$$), 'true true approximate',
  'the same axles split another way draw the route again');
select is(tests.truck_configuration($$axle_configuration = 'C3-10'$$), 'true 3 3 0', 'a truck alone');
select is(tests.store('aws', public.trip_route_truck(tests.val('trip1')), null, null), 'true', 'drawn once more');
select is(tests.edit($$fleet_number = 'T-1', height_cm = 398$$), 'true', 'saved with the same dimensions');
select is(split_part(tests.trace(), ',', 1), 'road', 'the route stays');
update public.trips set status = 'in_transit', started_at = now() where id = tests.val('trip1');
select is(tests.edit('height_cm = 420'), 'true', 'a unit measured again on the road');
select is(split_part(tests.trace(), ',', 1), 'road', 'keeps the route its operator follows');

select * from finish();
rollback;
