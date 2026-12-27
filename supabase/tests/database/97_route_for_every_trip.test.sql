-- X8 · A route for every trip (D31-E4):
--   * without a corridor, assign_trip stores a route without segments,
--     kilometres or tolls: nothing to confirm, the departure is free and no
--     deviation is measured;
--   * once its road is stored it has the provider's kilometres and tolls and
--     one segment, and it is mandatory: confirmation, departure, alerts;
--   * such a road is asked for and stored only before the trip leaves;
--   * the confirmation is of one road: another trace, operator, unit or end,
--     or the unit edited, clears it, and one that replaced the road the
--     operator is looking at is not confirmed;
--   * a corridor still wins, and keeps its own kilometres and tolls;
--   * the row has the values the published app needs, only once it has a road;
--   * who reads it does not change, and the new helpers are internal.
-- Fixtures of 87_amazon_location_route, without any corridor.
begin;
create extension if not exists pgtap with schema extensions;
-- This file has direct loads, as those published before N-D4 closed
-- publish_load: the owner of the tables publishes them.
create function pg_temp.publish_direct(p_load_id uuid) returns void language sql security definer set search_path = ''
as $$ update public.loads set status = 'published', published_at = now() where id = p_load_id $$;

select plan(62);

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
  values (p_id, 'authenticated', 'authenticated', p_id::text || '@x8route.test', now(),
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
  perform tests.login('a9700000-0000-4000-8000-000000000001');
  execute 'set local role authenticated';
  v_load := public.create_load(tests.payload(p_from, p_to, p_days));
  perform pg_temp.publish_direct(v_load);
  perform tests.login('a9700000-0000-4000-8000-000000000002');
  v_offer := public.make_offer(v_load, 3000000, null, 'e9700000-0000-4000-8000-00000000000a');
  perform tests.login('a9700000-0000-4000-8000-000000000001');
  v_trip := public.accept_offer(v_offer);
  perform tests.login('a9700000-0000-4000-8000-000000000002');
  perform public.assign_trip(v_trip, 'e9700000-0000-4000-8000-00000000000a', 'd9700000-0000-4000-8000-000000000005');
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

-- Two roads from Monterrey to Saltillo, as Google's encoded polylines: by
-- the toll road, and by a detour to the south.
create function tests.road(p_detour boolean default false)
returns text
language sql
immutable
as $$
  select extensions.st_asencodedpolyline(extensions.st_setsrid(extensions.st_makeline(array[
    extensions.st_makepoint(-100.3161, 25.6866),
    extensions.st_makepoint(-100.65, case when p_detour then 25.1 else 25.65 end),
    extensions.st_makepoint(-100.9737, 25.4383)]), 4326), 5);
$$;

grant execute on all functions in schema tests to authenticated, anon, service_role;

-- No corridor is in force: every trip of this suite goes without one.
update public.road_corridors set archived_at = now() where archived_at is null;

-- ---------------------------------------------------------------------------
-- Fixtures. Users a97…: 01 S shipper, 02 M manager, 03 A coordinator of unit
-- A, 04 B coordinator of unit B, 05 O operator of unit A, 06 P another
-- operator, 07 X manager of another carrier, 08 Z admin.
-- ---------------------------------------------------------------------------
select tests.new_user('a9700000-0000-4000-8000-000000000001', 'shipper');
select tests.new_user('a9700000-0000-4000-8000-000000000002', 'manager');
select tests.new_user('a9700000-0000-4000-8000-000000000003', 'coordinator');
select tests.new_user('a9700000-0000-4000-8000-000000000004', 'coordinator');
select tests.new_user('a9700000-0000-4000-8000-000000000005', 'operator');
select tests.new_user('a9700000-0000-4000-8000-000000000006', 'operator');
select tests.new_user('a9700000-0000-4000-8000-000000000007', 'manager');
select tests.new_user('a9700000-0000-4000-8000-000000000008', 'shipper');
update public.profiles set role = 'admin' where id = 'a9700000-0000-4000-8000-000000000008';

insert into public.companies (id, type, legal_name, rfc, status) values
  ('c9700000-0000-4000-8000-000000000001', 'shipper', 'Envíos Directa SA de CV', 'EDI050505GH5', 'approved'),
  ('c9700000-0000-4000-8000-000000000002', 'carrier', 'Fletes Directa SA de CV', 'FDI040404CD4', 'approved'),
  ('c9700000-0000-4000-8000-000000000003', 'carrier', 'Fletes Ajenos Directa SA de CV', 'FAI040404CD6', 'approved');
update public.profiles set company_id = 'c9700000-0000-4000-8000-000000000001'
where id = 'a9700000-0000-4000-8000-000000000001';
update public.profiles set company_id = 'c9700000-0000-4000-8000-000000000002'
where id in ('a9700000-0000-4000-8000-000000000002', 'a9700000-0000-4000-8000-000000000003',
             'a9700000-0000-4000-8000-000000000004', 'a9700000-0000-4000-8000-000000000005',
             'a9700000-0000-4000-8000-000000000006');
update public.profiles set company_id = 'c9700000-0000-4000-8000-000000000003'
where id = 'a9700000-0000-4000-8000-000000000007';

update public.business_units set name = 'Unidad A' where company_id = 'c9700000-0000-4000-8000-000000000002';
insert into tests.vals select 'bu_a', id from public.business_units where company_id = 'c9700000-0000-4000-8000-000000000002';
insert into public.business_units (id, company_id, name)
values ('b9700000-0000-4000-8000-00000000000b', 'c9700000-0000-4000-8000-000000000002', 'Unidad B');
insert into public.business_unit_coordinators (business_unit_id, company_id, profile_id) values
  (tests.val('bu_a'), 'c9700000-0000-4000-8000-000000000002', 'a9700000-0000-4000-8000-000000000003'),
  ('b9700000-0000-4000-8000-00000000000b', 'c9700000-0000-4000-8000-000000000002', 'a9700000-0000-4000-8000-000000000004');

insert into public.operators (id, company_id, business_unit_id, profile_id, full_name, license_type, license_expires_on) values
  ('d9700000-0000-4000-8000-000000000005', 'c9700000-0000-4000-8000-000000000002', tests.val('bu_a'),
   'a9700000-0000-4000-8000-000000000005', 'Óscar Directa', 'E', current_date + 365),
  ('d9700000-0000-4000-8000-000000000006', 'c9700000-0000-4000-8000-000000000002', tests.val('bu_a'),
   'a9700000-0000-4000-8000-000000000006', 'Pablo Directa', 'E', current_date + 365);
insert into public.vehicles (id, company_id, business_unit_id, kind, plate, unit_type, capacity_kg) values
  ('e9700000-0000-4000-8000-00000000000a', 'c9700000-0000-4000-8000-000000000002', tests.val('bu_a'),
   'rigid', 'DRX9701', 'dry_van', 30000),
  ('e9700000-0000-4000-8000-00000000000b', 'c9700000-0000-4000-8000-000000000002', tests.val('bu_a'),
   'trailer', 'DRX9702', 'tanker', 30000);
-- The same axles (and tolls), another body: only the truck changes.
update public.vehicles set axle_count = 5 where company_id = 'c9700000-0000-4000-8000-000000000002';

-- The operator allows the GPS (D17).
insert into public.location_consents (user_id, policy_version, platform)
values ('a9700000-0000-4000-8000-000000000005', '2026-10-16', 'ios');

select tests.trip('trip1', 'm', 's', 1);

-- The service role stores a trace: 'true', 'false' or the error.
create function tests.store(
  p_trip text, p_provider text, p_cents bigint, p_distance double precision, p_detour boolean default false
)
returns text
language plpgsql
as $$
declare
  v boolean;
  v_trip uuid := tests.val(p_trip);
  v_assigned timestamptz := (select assigned_at from public.trip_routes where trip_id = v_trip);
  v_truck jsonb := case when p_provider <> 'google' then public.trip_route_truck(v_trip) end;
begin
  perform set_config('request.jwt.claims', '{"role": "service_role"}', true);
  execute 'set local role service_role';
  begin
    v := public.store_trip_route_path_service(v_trip, v_assigned, tests.road(p_detour), p_provider, v_truck, p_cents,
      case when p_cents is not null then now() end, p_distance);
  exception when others then
    execute 'reset role';
    return sqlstate || ': ' || sqlerrm;
  end;
  execute 'reset role';
  return v::text;
end;
$$;

-- "code, trace, provider, segments, km, tolls, floor, confirmed"
create function tests.route(p_trip text)
returns text
language sql
stable
as $$
  select coalesce((
    select concat_ws(',', corridor_code, path_source, coalesce(path_provider, '-'), jsonb_array_length(segments),
                     coalesce(distance_km::text, '-'), tolls_cents, tolls_missing, acknowledged_at is not null)
    from public.trip_routes where trip_id = tests.val(p_trip)), 'none');
$$;

create function tests.assign(p_trip text, p_vehicle text, p_operator text)
returns text
language sql
as $$
  select tests.as_user('a9700000-0000-4000-8000-000000000002', format('select public.assign_trip(%L, %L, %L)',
    tests.val(p_trip), 'e9700000-0000-4000-8000-00000000000' || p_vehicle, 'd9700000-0000-4000-8000-00000000000' || p_operator));
$$;
create function tests.confirm(p_trip text)
returns text
language sql
as $$
  select left(tests.as_user('a9700000-0000-4000-8000-000000000005',
    format('select public.acknowledge_trip_route(%L) is not null', tests.val(p_trip))), 80);
$$;
-- The version of the road on the operator's screen, and their confirmation of it.
create table tests.seen (at timestamptz);
create function tests.confirm_seen()
returns text
language sql
as $$
  select left(tests.as_user('a9700000-0000-4000-8000-000000000005',
    format('select public.acknowledge_trip_route(%L, %L) is not null', tests.val('trip1'), (select at from tests.seen))), 80);
$$;
create function tests.depart(p_trip text)
returns text
language sql
as $$
  select regexp_replace(tests.as_user('a9700000-0000-4000-8000-000000000005',
    format('select public.record_trip_event(%L, %L, now(), 25.6866, -100.3161)', tests.val(p_trip), 'departed')),
    '^[0-9a-f-]{36}$', 'left');
$$;
create function tests.ask(p_trip text, p_user text)
returns text
language sql
as $$
  select tests.as_user(('a9700000-0000-4000-8000-00000000000' || p_user)::uuid, format(
    'select concat_ws(%L, points, coalesce(provider, %L)) from public.request_trip_route_path(%L)',
    ' ', '-', tests.val(p_trip)));
$$;
-- Two positions far from any road of the suite, a minute apart.
create function tests.stray(p_trip text)
returns text
language sql
as $$
  select tests.as_user('a9700000-0000-4000-8000-000000000005', format('select public.record_trip_locations(%L, %L)',
    tests.val(p_trip), jsonb_build_array(
      jsonb_build_object('recordedAt', now() - interval '2 minutes', 'lat', 22.0, 'lng', -98.0),
      jsonb_build_object('recordedAt', now() - interval '1 minute', 'lat', 22.0, 'lng', -98.0))));
$$;
grant execute on all functions in schema tests to authenticated, anon, service_role;

-- ---------------------------------------------------------------------------
-- Without its road
-- ---------------------------------------------------------------------------
select is(tests.route('trip1'), 'DIRECT,approximate,-,0,-,0,t,f',
  'a trip without a corridor gets a route, with neither segments, kilometres nor tolls yet');
select is(
  (select concat_ws(',', corridor_id = trip_id, catalog_corridor_id is null, corridor_name) from public.trip_routes
   where trip_id = tests.val('trip1')),
  't,t,Monterrey → Saltillo', 'named after its ends');
select is(tests.confirm('trip1'), '55000: the trip has no assigned route', 'there is nothing to confirm yet');
select is(tests.ask('trip1', '1'), '42501: trip not found', 'the client cannot ask for its road');
select is(tests.ask('trip1', '4'), '42501: trip not found', 'nor the Coordinador of another unit');
select is(tests.ask('trip1', '5'),
  '[{"lat": 25.6866, "lng": -100.3161}, {"lat": 25.4383, "lng": -100.9737}] -',
  'its operator asks for the road between the two ends');
select is(tests.ask('trip1', '2'), null, 'one request at a time');

-- A trip that leaves without it.
select tests.trip('trip2', 'm', 's', 2);
select is(tests.depart('trip2'), 'left', 'without a road the departure is not blocked');
select is(tests.ask('trip2', '5'), null, 'once it left its road is not asked for');
select is(tests.store('trip2', 'aws', 10000, 85000), 'false', 'nor stored if it comes late');
select is(tests.route('trip2'), 'DIRECT,approximate,-,0,-,0,t,f', 'the route stays as it was');
update public.trips set status = 'in_transit', started_at = now() - interval '1 hour' where id = tests.val('trip2');
select is(tests.stray('trip2'), '2', 'its positions are recorded');
select is((select count(*)::integer from public.trip_route_deviations where trip_id = tests.val('trip2')), 0,
  'and never measured against a straight line');
update public.trips set status = 'delivered', delivered_at = now() where id = tests.val('trip2');

-- ---------------------------------------------------------------------------
-- With its road
-- ---------------------------------------------------------------------------
select is(tests.store('trip1', 'aws', 10000, 0), '22023: invalid trace', 'a distance of nothing is refused');
select is(tests.store('trip1', 'aws', 10000, 'NaN'), '22023: invalid trace', 'and one that is not a number');
select is(tests.store('trip1', 'google', null, 85432), 'true', 'the road of a car is stored');
select is(tests.route('trip1'), 'DIRECT,road,google,1,85.4,0,t,f',
  'with the kilometres of the provider, and no figure of the tolls');
select is(
  (select concat_ws('|', segments -> 0 ->> 'isToll', coalesce(segments -> 0 ->> 'tollCents', 'null')) from public.trip_routes
   where trip_id = tests.val('trip1')), 'true|null', 'unknown tolls are never shown as a free road');
select is(tests.depart('trip1'), '55000: the assigned route must be acknowledged first',
  'now it is mandatory: the operator cannot leave before confirming it');
select is(tests.confirm('trip1'), 'true', 'the operator confirms it');
select is(tests.store('trip1', 'aws', 10050, 85432), 'true', 'the truck''s provider draws the same road');
select is(tests.route('trip1'), 'DIRECT,road,aws,1,85.4,10050,f,t', 'the confirmation of the same road holds, with its tolls');

-- What the app published before X8 takes for a route (parseAssignedRoute).
select is(
  (select segments from public.trip_routes where trip_id = tests.val('trip1')),
  jsonb_build_array(jsonb_build_object(
    'id', tests.val('trip1'), 'code', 'DIRECT', 'name', 'Monterrey – Saltillo', 'highway', null,
    'from', '{"city": "Monterrey", "state": "Nuevo León", "lat": 25.6866, "lng": -100.3161}'::jsonb,
    'to', '{"city": "Saltillo", "state": "Coahuila", "lat": 25.4383, "lng": -100.9737}'::jsonb,
    'distanceKm', 85.4, 'isToll', true, 'tollCents', 10050, 'dataStatus', 'estimated')),
  'its only segment goes from the pickup to the delivery');

-- ---------------------------------------------------------------------------
-- What clears the confirmation
-- ---------------------------------------------------------------------------
select is(tests.assign('trip1', 'a', '5'), '', 'assigned again with the same unit and operator');
select is(tests.route('trip1'), 'DIRECT,road,aws,1,85.4,10050,f,t', 'nothing changed: road and confirmation stay');
select is(tests.assign('trip1', 'a', '6'), '', 'another operator');
select is(tests.route('trip1'), 'DIRECT,road,aws,1,85.4,10050,f,f', 'confirms the same road again');
select tests.assign('trip1', 'a', '5');
select is(tests.confirm('trip1'), 'true', 'confirmed');
select is(tests.assign('trip1', 'b', '5'), '', 'another unit');
select is(tests.route('trip1'), 'DIRECT,approximate,-,0,-,0,t,f', 'needs its own road, and leaves free until it has it');
select is(tests.ask('trip1', '5') is not null, true, 'which can be asked for at once');
select is(tests.store('trip1', 'here', 0, null), 'true', 'a provider without kilometres');
select is(
  (select concat_ws(',', distance_km between 60 and 80, tolls_missing, segments -> 0 ->> 'isToll') from public.trip_routes
   where trip_id = tests.val('trip1')), 't,f,false', 'gets those of its line; tolls of zero are a free road');
select is(tests.confirm('trip1'), 'true', 'confirmed');
select is(
  tests.as_user('a9700000-0000-4000-8000-000000000002',
    format('update public.vehicles set axle_count = 6 where id = %L returning true', 'e9700000-0000-4000-8000-00000000000b')),
  'true', 'the Gerente edits the unit');
select is(tests.route('trip1'), 'DIRECT,approximate,-,0,-,0,t,f', 'its road is drawn again and confirmed again');
select is(tests.store('trip1', 'google', null, 85432), 'true', 'a car''s road');
insert into tests.seen select path_drawn_at from public.trip_routes where trip_id = tests.val('trip1');
select is(tests.confirm('trip1'), 'true', 'confirmed');
select is(tests.store('trip1', 'aws', 10000, 120000, true), 'true', 'and the truck cannot go by it: another road');
select is(tests.route('trip1'), 'DIRECT,road,aws,1,120.0,10000,f,f', 'which the operator has not confirmed');
select is(tests.confirm_seen(), '55000: the assigned route changed since it was read',
  'nor can they from the screen that still shows the old one');
select is(tests.route('trip1'), 'DIRECT,road,aws,1,120.0,10000,f,f', 'nothing was confirmed');
update tests.seen set at = (select path_drawn_at from public.trip_routes where trip_id = tests.val('trip1'));
select is(tests.confirm_seen(), 'true', 'the road on the screen is confirmed');
select is(tests.confirm_seen(), 'true', 'and a retry answers the same');
update public.loads set destination_lat = 25.44 where id = (select load_id from public.trips where id = tests.val('trip1'));
select tests.assign('trip1', 'b', '5');
select is(tests.route('trip1'), 'DIRECT,approximate,-,0,-,0,t,f', 'another end needs another road');
select is((select path_drawn_at from public.trip_routes where trip_id = tests.val('trip1')), null, 'with no version yet');
select is(tests.store('trip1', 'aws', 10000, 85000), 'true', 'drawn');

-- ---------------------------------------------------------------------------
-- The departure and the alerts
-- ---------------------------------------------------------------------------
select is(tests.depart('trip1'), '55000: the assigned route must be acknowledged first', 'it has to be confirmed');
select is(tests.confirm('trip1'), 'true', 'confirmed');
select is(tests.depart('trip1'), 'left', 'and the trip leaves');
update public.trips set status = 'in_transit', started_at = now() - interval '1 hour' where id = tests.val('trip1');
select is(tests.stray('trip1'), '2', 'two positions off the road');
select is(
  (select concat_ws(',', path_source, threshold_m) from public.trip_route_deviations where trip_id = tests.val('trip1')),
  'road,5000', 'open a deviation, with the threshold of a road');
select is((select count(*)::integer from public.notifications where type = 'trip_route_deviation'
           and user_id = 'a9700000-0000-4000-8000-000000000005'), 1, 'and the operator is told');

-- ---------------------------------------------------------------------------
-- A corridor wins
-- ---------------------------------------------------------------------------
select tests.trip('trip3', 'm', 's', 3);
select tests.store('trip3', 'aws', 10000, 85000);
select is(tests.confirm('trip3'), 'true', 'a third trip has its own road, confirmed');
insert into public.road_segments (
  id, code, name, highway, from_city, from_state, from_lat, from_lng, to_city, to_state, to_lat, to_lng,
  distance_km, is_toll, source, source_date
) values
  ('97000000-0000-4000-8000-0000000000ab', 'T97-MS', 'Monterrey – Saltillo', '40D', 'Monterrey', 'Nuevo León', 25.6866, -100.3161,
   'Saltillo', 'Coahuila', 25.4383, -100.9737, 93, false, 'Prueba', '2026-01-01');
insert into public.road_corridors (
  id, code, name, origin_city, origin_state, origin_lat, origin_lng, destination_city, destination_state,
  destination_lat, destination_lng
) values
  ('97000000-0000-4000-8000-000000000001', 'T97-ONE', 'MTY–SAL', 'Monterrey', 'Nuevo León', 25.6866, -100.3161,
   'Saltillo', 'Coahuila', 25.4383, -100.9737);
insert into public.road_corridor_segments (corridor_id, seq, segment_id) values
  ('97000000-0000-4000-8000-000000000001', 1, '97000000-0000-4000-8000-0000000000ab');
select tests.assign('trip3', 'a', '5');
select is(tests.route('trip3'), 'T97-ONE,approximate,-,1,93.0,0,f,f', 'assigned again, the new corridor wins and is confirmed again');
select is(tests.depart('trip3'), '55000: the assigned route must be acknowledged first',
  'a corridor is mandatory even with the approximate trace, as before');
select is(tests.store('trip3', 'aws', 10000, 85000), 'true', 'its road is stored');
select is(tests.route('trip3'), 'T97-ONE,road,aws,1,93.0,0,f,f', 'and the kilometres and tolls are still the catalog''s');
update public.road_corridors set archived_at = now() where id = '97000000-0000-4000-8000-000000000001';
select tests.assign('trip3', 'a', '5');
select is(tests.route('trip3'), 'DIRECT,approximate,-,0,-,0,t,f', 'and without the corridor it goes back to its own');

-- ---------------------------------------------------------------------------
-- Who reaches it, and the cache
-- ---------------------------------------------------------------------------
select is(tests.as_user('a9700000-0000-4000-8000-000000000001', 'select count(*) from public.trip_routes'), '0',
  'the client still reads no route');
select ok(
  not has_function_privilege('authenticated', 'public.trip_route_mandatory(uuid, text)', 'execute')
  and not has_function_privilege('authenticated', 'public.trip_route_direct_segments(uuid, public.loads, numeric, bigint)', 'execute')
  and not has_function_privilege('authenticated', 'public.trip_route_store(public.trips, uuid, boolean)', 'execute'),
  'the helpers are internal');
set local role service_role;
select set_config('request.jwt.claims', '{"role": "service_role"}', true);
select public.put_route_path_service(repeat('e', 64), 'abcd', 'aws', 100, 85432);
select is(public.get_route_path_service(repeat('e', 64)) ->> 'distanceM', '85432', 'the cache keeps the kilometres');
reset role;

select * from finish();
rollback;
