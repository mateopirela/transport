-- X13 · The road of a load before it has a trip (D31-E5):
--   * request_load_route_path: whoever can read the load (its client, also of
--     a brokered one; the carriers while it is open; an admin), and 42501 for
--     anyone else, the same as an unknown load; never anon;
--   * load_route_points_service: service role only; the two ends without a
--     corridor, the corridor's points with one, with the preferences of the
--     carrier that asks; the truck is the kind of unit the load asks for;
--   * trip_route_plan still answers load_route_plan for the class of the unit.
-- Fixtures of 97_route_for_every_trip.
begin;
create extension if not exists pgtap with schema extensions;
-- This file has direct loads, as those published before N-D4 closed
-- publish_load: the owner of the tables publishes them.
create function pg_temp.publish_direct(p_load_id uuid) returns void language sql security definer set search_path = ''
as $$ update public.loads set status = 'published', published_at = now() where id = p_load_id $$;

select plan(21);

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
  values (p_id, 'authenticated', 'authenticated', p_id::text || '@x13load.test', now(),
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
  perform tests.login('a9800000-0000-4000-8000-000000000001');
  execute 'set local role authenticated';
  v_load := public.create_load(tests.payload(p_from, p_to, p_days));
  perform pg_temp.publish_direct(v_load);
  perform tests.login('a9800000-0000-4000-8000-000000000002');
  v_offer := public.make_offer(v_load, 3000000, null, 'e9800000-0000-4000-8000-00000000000a');
  perform tests.login('a9800000-0000-4000-8000-000000000001');
  v_trip := public.accept_offer(v_offer);
  perform tests.login('a9800000-0000-4000-8000-000000000002');
  perform public.assign_trip(v_trip, 'e9800000-0000-4000-8000-00000000000a', 'd9800000-0000-4000-8000-000000000005');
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
-- Fixtures. Users a98…: 01 S shipper, 02 M manager, 03 A coordinator of unit
-- A, 04 B coordinator of unit B, 05 O operator of unit A, 06 P another
-- operator, 07 X manager of another carrier, 08 Z admin.
-- ---------------------------------------------------------------------------
select tests.new_user('a9800000-0000-4000-8000-000000000001', 'shipper');
select tests.new_user('a9800000-0000-4000-8000-000000000002', 'manager');
select tests.new_user('a9800000-0000-4000-8000-000000000003', 'coordinator');
select tests.new_user('a9800000-0000-4000-8000-000000000004', 'coordinator');
select tests.new_user('a9800000-0000-4000-8000-000000000005', 'operator');
select tests.new_user('a9800000-0000-4000-8000-000000000006', 'operator');
select tests.new_user('a9800000-0000-4000-8000-000000000007', 'manager');
select tests.new_user('a9800000-0000-4000-8000-000000000008', 'shipper');
update public.profiles set role = 'admin' where id = 'a9800000-0000-4000-8000-000000000008';

insert into public.companies (id, type, legal_name, rfc, status) values
  ('c9800000-0000-4000-8000-000000000001', 'shipper', 'Envíos Directa SA de CV', 'EDI050505GH5', 'approved'),
  ('c9800000-0000-4000-8000-000000000002', 'carrier', 'Fletes Directa SA de CV', 'FDI040404CD4', 'approved'),
  ('c9800000-0000-4000-8000-000000000003', 'carrier', 'Fletes Ajenos Directa SA de CV', 'FAI040404CD6', 'approved');
update public.profiles set company_id = 'c9800000-0000-4000-8000-000000000001'
where id = 'a9800000-0000-4000-8000-000000000001';
update public.profiles set company_id = 'c9800000-0000-4000-8000-000000000002'
where id in ('a9800000-0000-4000-8000-000000000002', 'a9800000-0000-4000-8000-000000000003',
             'a9800000-0000-4000-8000-000000000004', 'a9800000-0000-4000-8000-000000000005',
             'a9800000-0000-4000-8000-000000000006');
update public.profiles set company_id = 'c9800000-0000-4000-8000-000000000003'
where id = 'a9800000-0000-4000-8000-000000000007';

update public.business_units set name = 'Unidad A' where company_id = 'c9800000-0000-4000-8000-000000000002';
insert into tests.vals select 'bu_a', id from public.business_units where company_id = 'c9800000-0000-4000-8000-000000000002';
insert into public.business_units (id, company_id, name)
values ('b9800000-0000-4000-8000-00000000000b', 'c9800000-0000-4000-8000-000000000002', 'Unidad B');
insert into public.business_unit_coordinators (business_unit_id, company_id, profile_id) values
  (tests.val('bu_a'), 'c9800000-0000-4000-8000-000000000002', 'a9800000-0000-4000-8000-000000000003'),
  ('b9800000-0000-4000-8000-00000000000b', 'c9800000-0000-4000-8000-000000000002', 'a9800000-0000-4000-8000-000000000004');

insert into public.operators (id, company_id, business_unit_id, profile_id, full_name, license_type, license_expires_on) values
  ('d9800000-0000-4000-8000-000000000005', 'c9800000-0000-4000-8000-000000000002', tests.val('bu_a'),
   'a9800000-0000-4000-8000-000000000005', 'Óscar Directa', 'E', current_date + 365),
  ('d9800000-0000-4000-8000-000000000006', 'c9800000-0000-4000-8000-000000000002', tests.val('bu_a'),
   'a9800000-0000-4000-8000-000000000006', 'Pablo Directa', 'E', current_date + 365);
insert into public.vehicles (id, company_id, business_unit_id, kind, plate, unit_type, capacity_kg) values
  ('e9800000-0000-4000-8000-00000000000a', 'c9800000-0000-4000-8000-000000000002', tests.val('bu_a'),
   'rigid', 'DRX9801', 'dry_van', 30000),
  ('e9800000-0000-4000-8000-00000000000b', 'c9800000-0000-4000-8000-000000000002', tests.val('bu_a'),
   'trailer', 'DRX9802', 'tanker', 30000);
-- The same axles (and tolls), another body: only the truck changes.
update public.vehicles set axle_count = 5 where company_id = 'c9800000-0000-4000-8000-000000000002';

-- An open load of the client S, and a draft.
create function tests.new_load(p_name text, p_from text, p_to text, p_publish boolean, p_over jsonb default '{}')
returns void
language plpgsql
as $$
declare
  v_load uuid;
begin
  perform tests.login('a9800000-0000-4000-8000-000000000001');
  execute 'set local role authenticated';
  v_load := public.create_load(tests.payload(p_from, p_to, 1) || p_over);
  if p_publish then
    perform pg_temp.publish_direct(v_load);
  end if;
  execute 'reset role';
  insert into tests.vals values (p_name, v_load);
end;
$$;
create function tests.may(p_user text, p_load text)
returns text
language sql
as $$
  select coalesce(tests.as_user(('a9800000-0000-4000-8000-00000000000' || p_user)::uuid,
    format('select public.request_load_route_path(%L)', tests.val(p_load))), 'yes');
$$;
-- "lat,lng lat,lng … | truck"
create function tests.points(p_load text, p_company uuid default null)
returns text
language plpgsql
as $$
declare
  v text;
  v_load uuid := tests.val(p_load);
begin
  perform set_config('request.jwt.claims', '{"role": "service_role"}', true);
  execute 'set local role service_role';
  select (select string_agg(concat(p ->> 'lat', ',', p ->> 'lng'), ' ' order by n)
          from jsonb_array_elements(r.points) with ordinality x (p, n))
  into v from public.load_route_points_service(v_load, p_company) r;
  execute 'reset role';
  return v;
end;
$$;
create function tests.truck(p_load text)
returns jsonb
language plpgsql
as $$
declare
  v jsonb;
  v_load uuid := tests.val(p_load);
begin
  perform set_config('request.jwt.claims', '{"role": "service_role"}', true);
  execute 'set local role service_role';
  select r.truck into v from public.load_route_points_service(v_load) r;
  execute 'reset role';
  return v;
end;
$$;
grant execute on all functions in schema tests to authenticated, anon, service_role;

select tests.new_load('open', 'm', 'g', true);
select tests.new_load('draft', 'm', 's', false);
select tests.new_load('torton', 'm', 's', true,
  '{"unitType": "torton", "weightKg": 12000, "specialRequirements": ["hazmat_permit"]}');
insert into tests.vals values ('unknown', gen_random_uuid());

-- ---------------------------------------------------------------------------
-- Who may ask
-- ---------------------------------------------------------------------------
select ok(
  has_function_privilege('authenticated', 'public.request_load_route_path(uuid)', 'execute')
  and not has_function_privilege('anon', 'public.request_load_route_path(uuid)', 'execute')
  and not (select prosecdef from pg_proc where oid = 'public.request_load_route_path(uuid)'::regprocedure),
  'signed-in users ask, with their own rights');
select ok(
  has_function_privilege('service_role', 'public.load_route_points_service(uuid, uuid)', 'execute')
  and not has_function_privilege('authenticated', 'public.load_route_points_service(uuid, uuid)', 'execute')
  and not has_function_privilege('anon', 'public.load_route_points_service(uuid, uuid)', 'execute')
  and not has_function_privilege('authenticated', 'public.load_route_plan(uuid, uuid, public.toll_vehicle_class)', 'execute')
  and not has_function_privilege('authenticated', 'public.load_route_truck(uuid)', 'execute'),
  'the points and the truck are only for the service role');
select is(tests.may('1', 'open'), 'yes', 'its client may');
select is(tests.may('1', 'draft'), 'yes', 'also while it is a draft');
select is(tests.may('2', 'open'), 'c9800000-0000-4000-8000-000000000002', 'a Gerente may while it is open, and their company is answered');
select is(tests.may('3', 'open'), 'c9800000-0000-4000-8000-000000000002', 'and a Coordinador');
select is(tests.may('7', 'open'), 'c9800000-0000-4000-8000-000000000003', 'and another carrier, with its own');
select is(tests.may('8', 'draft'), 'yes', 'an admin reads every load');
select is(tests.may('2', 'draft'), '42501: load not found', 'a carrier does not reach a draft');
select is(tests.may('5', 'open'), '42501: load not found', 'nor an operator an open load');
select is(tests.may('2', 'unknown'), '42501: load not found', 'an unknown load answers the same');

update public.loads set brokered = true where id = tests.val('draft');
select is(
  tests.as_user('a9800000-0000-4000-8000-000000000001',
    format('select count(*) from public.loads where id = %L', tests.val('draft'))), '0',
  'the client does not read the row of its brokered load');
select is(tests.may('1', 'draft'), 'yes', 'but reads the load through client_loads, so it may ask');

-- ---------------------------------------------------------------------------
-- The points and the truck
-- ---------------------------------------------------------------------------
select throws_ok(
  format('select * from public.load_route_points_service(%L)', tests.val('open')), '42501', null,
  'without the service role it is refused');
select is(tests.points('open'), '25.6866,-100.3161 20.6597,-103.3496', 'without a corridor, the pickup and the delivery');
select is(tests.truck('open'),
  '{"kind": "tractor", "unitType": "dry_van", "axles": 5, "cargoKg": 8000, "hazmat": false}'::jsonb,
  'the truck the load asks for, with its weight');
select is(tests.truck('torton'),
  '{"kind": "rigid", "unitType": "torton", "axles": 3, "cargoKg": 12000, "hazmat": true}'::jsonb,
  'a torton has three axles; the hazardous load is said');
select is(tests.points('unknown'), null, 'an unknown load has no points');

insert into public.road_segments (
  id, code, name, from_city, from_state, from_lat, from_lng, to_city, to_state, to_lat, to_lng,
  distance_km, is_toll, source, source_date
) values
  ('98000000-0000-4000-8000-0000000000ab', 'T98-AB', 'A – B', 'A', 'NL', 25.6866, -100.3161, 'B', 'ZAC', 23, -102, 300, false, 'Prueba', '2026-01-01'),
  ('98000000-0000-4000-8000-0000000000bc', 'T98-BC', 'B – C', 'B', 'ZAC', 23, -102, 'C', 'JAL', 20.6597, -103.3496, 300, false, 'Prueba', '2026-01-01'),
  ('98000000-0000-4000-8000-0000000000ad', 'T98-AD', 'A – D', 'A', 'NL', 25.6866, -100.3161, 'D', 'SLP', 22, -101, 350, false, 'Prueba', '2026-01-01'),
  ('98000000-0000-4000-8000-0000000000dc', 'T98-DC', 'D – C', 'D', 'SLP', 22, -101, 'C', 'JAL', 20.6597, -103.3496, 350, false, 'Prueba', '2026-01-01');
insert into public.road_corridors (
  id, code, name, origin_city, origin_state, origin_lat, origin_lng, destination_city, destination_state,
  destination_lat, destination_lng
) values
  ('98000000-0000-4000-8000-000000000001', 'T98-ONE', 'Por B', 'Monterrey', 'Nuevo León', 25.6866, -100.3161, 'Guadalajara', 'Jalisco', 20.6597, -103.3496),
  ('98000000-0000-4000-8000-000000000002', 'T98-TWO', 'Por D', 'Monterrey', 'Nuevo León', 25.6866, -100.3161, 'Guadalajara', 'Jalisco', 20.6597, -103.3496);
insert into public.road_corridor_segments (corridor_id, seq, segment_id) values
  ('98000000-0000-4000-8000-000000000001', 1, '98000000-0000-4000-8000-0000000000ab'),
  ('98000000-0000-4000-8000-000000000001', 2, '98000000-0000-4000-8000-0000000000bc'),
  ('98000000-0000-4000-8000-000000000002', 1, '98000000-0000-4000-8000-0000000000ad'),
  ('98000000-0000-4000-8000-000000000002', 2, '98000000-0000-4000-8000-0000000000dc');
insert into public.carrier_road_preferences (company_id, segment_id, preference, created_by)
values ('c9800000-0000-4000-8000-000000000002', '98000000-0000-4000-8000-0000000000ab', 'avoid', null);
select is(tests.points('open'), '25.6866,-100.3161 23,-102 20.6597,-103.3496', 'with a corridor, through its points');
select is(tests.points('open', 'c9800000-0000-4000-8000-000000000002'), '25.6866,-100.3161 22,-101 20.6597,-103.3496',
  'for a carrier that avoids a segment, through the other corridor');
select is(
  (select to_jsonb(p) from public.trip_route_plan(tests.val('open'), null, 'e9800000-0000-4000-8000-00000000000a') p),
  (select to_jsonb(p) from public.load_route_plan(tests.val('open'), null, 'c5') p),
  'the plan of a trip is the same rule, for the class of its unit');

select * from finish();
rollback;
