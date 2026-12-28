-- T1 · The assigned route of a trip (D31-E1):
--   * trip_route_plan: which corridor of the catalog a load follows, with
--     the rule of suggestRoute (tolls of the unit's class when comparable,
--     risk, the carrier's preferences, distance), in both directions, and
--     nothing when no corridor covers the pair;
--   * the helpers it mirrors from @transport/shared (toll class, hour bands);
--   * assign_trip stores the route with a COPY of the segments; a new
--     operator, corridor or list of segments clears the confirmation;
--   * trip_routes: RLS on, read by the Gerente, the Coordinador of the
--     trip's unit, its operator and the admins; never by another unit,
--     another operator, the client, another carrier or anon; no client writes;
--   * acknowledge_trip_route: only the trip's operator, before leaving,
--     idempotent;
--   * record_trip_event('departed') needs the confirmation only when the
--     trip has a route: a trip without a corridor and without its road yet
--     (97_route_for_every_trip), a trip assigned before T1 (no row) and a trip already under way are never blocked.
-- The catalog of this suite is its own (the pilot corridors are archived
-- here), so the figures do not depend on the reference data.
begin;
create extension if not exists pgtap with schema extensions;
-- This file has direct loads, as those published before N-D4 closed
-- publish_load: the owner of the tables publishes them.
create function pg_temp.publish_direct(p_load_id uuid) returns void language sql security definer set search_path = ''
as $$ update public.loads set status = 'published', published_at = now() where id = p_load_id $$;

select plan(79);

-- I1: the cargo insurance (51_cargo_insurance) takes no part in this test.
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
grant usage on schema tests to authenticated;

create function tests.new_user(p_id uuid, p_role text)
returns void
language sql
as $$
  insert into auth.users (id, aud, role, email, email_confirmed_at, raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
  values (p_id, 'authenticated', 'authenticated', p_id::text || '@t1route.test', now(),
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
grant select, insert on tests.vals to authenticated;

create function tests.val(p_name text)
returns uuid
language sql
stable
as $$ select id from tests.vals where name = p_name $$;

-- A published load of the shipper S.
create function tests.load(p_name text, p_from text, p_to text, p_days integer)
returns void
language plpgsql
as $$
declare
  v_load uuid;
begin
  perform tests.login('a7500000-0000-4000-8000-000000000001');
  execute 'set local role authenticated';
  v_load := public.create_load(tests.payload(p_from, p_to, p_days));
  perform pg_temp.publish_direct(v_load);
  execute 'reset role';
  insert into tests.vals values (p_name, v_load);
end;
$$;

-- A contracted trip of that load: the Gerente offers and S accepts.
create function tests.trip(p_name text, p_load text)
returns void
language plpgsql
as $$
declare
  v_offer uuid;
  v_trip uuid;
begin
  perform tests.login('a7500000-0000-4000-8000-000000000002');
  execute 'set local role authenticated';
  v_offer := public.make_offer(tests.val(p_load), 3000000, null, 'e7500000-0000-4000-8000-00000000000a');
  perform tests.login('a7500000-0000-4000-8000-000000000001');
  v_trip := public.accept_offer(v_offer);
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

-- The plan of a load for the fixtures' carrier and a unit: "code, reversed,
-- km, class, tolls, missing, segments".
create function tests.plan(p_load text, p_vehicle uuid, p_company uuid default 'c7500000-0000-4000-8000-000000000002')
returns text
language sql
stable
as $$
  select coalesce(
    (select concat_ws(',', p.corridor_code, p.reversed, p.distance_km, p.toll_class, p.tolls_cents, p.tolls_missing,
                      (select string_agg(s ->> 'code', '>' order by n) from jsonb_array_elements(p.segments) with ordinality x (s, n)))
     from public.trip_route_plan(tests.val(p_load), p_company, p_vehicle) p),
    'none');
$$;

-- The route stored for a trip: "code, reversed, km, class, confirmed".
create function tests.route(p_trip text)
returns text
language sql
stable
as $$
  select coalesce(
    (select concat_ws(',', r.corridor_code, r.reversed, r.distance_km, r.toll_class, r.acknowledged_at is not null)
     from public.trip_routes r where r.trip_id = tests.val(p_trip)),
    'none');
$$;

grant execute on all functions in schema tests to authenticated;

-- ---------------------------------------------------------------------------
-- The catalog of the suite: two ways from A (Monterrey) to C (Guadalajara).
--   T-ONE: A – B – C, 300 km; B charges $100 to C3 and $200 to C5.
--   T-TWO: A – D – C, 350 km; D charges $50 to C3 and has no tariff for C5.
-- ---------------------------------------------------------------------------
update public.road_corridors set archived_at = now() where archived_at is null;

insert into public.road_segments (
  id, code, name, highway, from_city, from_state, from_lat, from_lng, to_city, to_state, to_lat, to_lng,
  distance_km, is_toll, source, source_date
) values
  ('75000000-0000-4000-8000-0000000000ab', 'T75-AB', 'Ciudad A – Ciudad B', '1D', 'Ciudad A', 'Nuevo León', 25.6866, -100.3161,
   'Ciudad B', 'Zacatecas', 23.0, -102.0, 100, true, 'Prueba', '2026-01-01'),
  ('75000000-0000-4000-8000-0000000000bc', 'T75-BC', 'Ciudad B – Ciudad C', '1', 'Ciudad B', 'Zacatecas', 23.0, -102.0,
   'Ciudad C', 'Jalisco', 20.6597, -103.3496, 200, false, 'Prueba', '2026-01-01'),
  ('75000000-0000-4000-8000-0000000000ad', 'T75-AD', 'Ciudad A – Ciudad D', '2D', 'Ciudad A', 'Nuevo León', 25.6866, -100.3161,
   'Ciudad D', 'San Luis Potosí', 22.0, -101.0, 250, true, 'Prueba', '2026-01-01'),
  ('75000000-0000-4000-8000-0000000000dc', 'T75-DC', 'Ciudad D – Ciudad C', '2', 'Ciudad D', 'San Luis Potosí', 22.0, -101.0,
   'Ciudad C', 'Jalisco', 20.6597, -103.3496, 100, false, 'Prueba', '2026-01-01');
insert into public.road_segment_tolls (segment_id, vehicle_class, amount_cents, source, valid_from) values
  ('75000000-0000-4000-8000-0000000000ab', 'c3', 9000, 'Prueba', '2025-01-01'),
  ('75000000-0000-4000-8000-0000000000ab', 'c3', 10000, 'Prueba', '2026-01-01'),
  ('75000000-0000-4000-8000-0000000000ab', 'c5', 20000, 'Prueba', '2026-01-01'),
  ('75000000-0000-4000-8000-0000000000ad', 'c3', 5000, 'Prueba', '2026-01-01'),
  -- Not in force yet: it does not count.
  ('75000000-0000-4000-8000-0000000000ad', 'c5', 7000, 'Prueba', (now() at time zone 'America/Mexico_City')::date + 30);
insert into public.road_corridors (
  id, code, name, origin_city, origin_state, origin_lat, origin_lng, destination_city, destination_state,
  destination_lat, destination_lng
) values
  ('75000000-0000-4000-8000-000000000001', 'T75-ONE', 'A–C por B', 'Monterrey', 'Nuevo León', 25.6866, -100.3161,
   'Guadalajara', 'Jalisco', 20.6597, -103.3496),
  ('75000000-0000-4000-8000-000000000002', 'T75-TWO', 'A–C por D', 'Monterrey', 'Nuevo León', 25.6866, -100.3161,
   'Guadalajara', 'Jalisco', 20.6597, -103.3496);
insert into public.road_corridor_segments (corridor_id, seq, segment_id) values
  ('75000000-0000-4000-8000-000000000001', 1, '75000000-0000-4000-8000-0000000000ab'),
  ('75000000-0000-4000-8000-000000000001', 2, '75000000-0000-4000-8000-0000000000bc'),
  ('75000000-0000-4000-8000-000000000002', 1, '75000000-0000-4000-8000-0000000000ad'),
  ('75000000-0000-4000-8000-000000000002', 2, '75000000-0000-4000-8000-0000000000dc');

-- ---------------------------------------------------------------------------
-- Fixtures. Users a75…: 01 S shipper, 02 M manager, 03 A coordinator of unit
-- A, 04 B coordinator of unit B, 05 O and 06 P operators of unit A, 07 X
-- manager of another carrier, 08 Z admin.
-- ---------------------------------------------------------------------------
select tests.new_user('a7500000-0000-4000-8000-000000000001', 'shipper');
select tests.new_user('a7500000-0000-4000-8000-000000000002', 'manager');
select tests.new_user('a7500000-0000-4000-8000-000000000003', 'coordinator');
select tests.new_user('a7500000-0000-4000-8000-000000000004', 'coordinator');
select tests.new_user('a7500000-0000-4000-8000-000000000005', 'operator');
select tests.new_user('a7500000-0000-4000-8000-000000000006', 'operator');
select tests.new_user('a7500000-0000-4000-8000-000000000007', 'manager');
select tests.new_user('a7500000-0000-4000-8000-000000000008', 'shipper');
update public.profiles set role = 'admin' where id = 'a7500000-0000-4000-8000-000000000008';

insert into public.companies (id, type, legal_name, rfc, status) values
  ('c7500000-0000-4000-8000-000000000001', 'shipper', 'Envíos Ruta SA de CV', 'ERU050505GH5', 'approved'),
  ('c7500000-0000-4000-8000-000000000002', 'carrier', 'Fletes Ruta SA de CV', 'FRU040404CD4', 'approved'),
  ('c7500000-0000-4000-8000-000000000003', 'carrier', 'Fletes Ajenos SA de CV', 'FAJ040404CD6', 'approved');
update public.profiles set company_id = 'c7500000-0000-4000-8000-000000000001'
where id = 'a7500000-0000-4000-8000-000000000001';
update public.profiles set company_id = 'c7500000-0000-4000-8000-000000000002'
where id in ('a7500000-0000-4000-8000-000000000002', 'a7500000-0000-4000-8000-000000000003',
             'a7500000-0000-4000-8000-000000000004', 'a7500000-0000-4000-8000-000000000005',
             'a7500000-0000-4000-8000-000000000006');
update public.profiles set company_id = 'c7500000-0000-4000-8000-000000000003'
where id = 'a7500000-0000-4000-8000-000000000007';

update public.business_units set name = 'Unidad A' where company_id = 'c7500000-0000-4000-8000-000000000002';
insert into tests.vals select 'bu_a', id from public.business_units where company_id = 'c7500000-0000-4000-8000-000000000002';
insert into public.business_units (id, company_id, name)
values ('b7500000-0000-4000-8000-00000000000b', 'c7500000-0000-4000-8000-000000000002', 'Unidad B');
insert into public.business_unit_coordinators (business_unit_id, company_id, profile_id) values
  (tests.val('bu_a'), 'c7500000-0000-4000-8000-000000000002', 'a7500000-0000-4000-8000-000000000003'),
  ('b7500000-0000-4000-8000-00000000000b', 'c7500000-0000-4000-8000-000000000002', 'a7500000-0000-4000-8000-000000000004');

insert into public.operators (id, company_id, business_unit_id, profile_id, full_name, license_type, license_expires_on) values
  ('d7500000-0000-4000-8000-000000000005', 'c7500000-0000-4000-8000-000000000002', tests.val('bu_a'),
   'a7500000-0000-4000-8000-000000000005', 'Óscar Ruta', 'E', current_date + 365),
  ('d7500000-0000-4000-8000-000000000006', 'c7500000-0000-4000-8000-000000000002', tests.val('bu_a'),
   'a7500000-0000-4000-8000-000000000006', 'Pablo Ruta', 'E', current_date + 365);
-- A rigid truck (3 axles by default: C3) and a tractor (5: C5), both in unit A.
insert into public.vehicles (id, company_id, business_unit_id, kind, plate, unit_type, capacity_kg) values
  ('e7500000-0000-4000-8000-00000000000a', 'c7500000-0000-4000-8000-000000000002', tests.val('bu_a'),
   'rigid', 'RUT7501', 'dry_van', 30000),
  ('e7500000-0000-4000-8000-00000000000b', 'c7500000-0000-4000-8000-000000000002', tests.val('bu_a'),
   'tractor', 'RUT7502', null, null);

select tests.load('load_mg', 'm', 'g', 1);
select tests.load('load_gm', 'g', 'm', 2);
select tests.load('load_ms', 'm', 's', 3);
select tests.load('load_mg2', 'm', 'g', 4);
select tests.load('load_mg3', 'm', 'g', 5);
select tests.load('load_mg4', 'm', 'g', 6);

-- ---------------------------------------------------------------------------
-- The helpers mirrored from @transport/shared
-- ---------------------------------------------------------------------------
select ok(
  not has_function_privilege('authenticated', 'public.trip_route_plan(uuid, uuid, uuid)', 'execute')
  and not has_function_privilege('service_role', 'public.trip_route_plan(uuid, uuid, uuid)', 'execute')
  and not has_function_privilege('authenticated', 'public.trip_route_store(public.trips, uuid, boolean)', 'execute')
  and not has_function_privilege('authenticated', 'public.vehicle_toll_class(uuid)', 'execute')
  and not has_function_privilege('anon', 'public.acknowledge_trip_route(uuid, timestamptz)', 'execute')
  and has_function_privilege('authenticated', 'public.acknowledge_trip_route(uuid, timestamptz)', 'execute'),
  'the plan and its helpers are internal; only signed-in users reach acknowledge_trip_route');
select is(public.vehicle_toll_class('e7500000-0000-4000-8000-00000000000a')::text, 'c3', 'a rigid truck is C3 by default');
select is(public.vehicle_toll_class('e7500000-0000-4000-8000-00000000000b')::text, 'c5', 'a tractor-trailer is C5');
select is(public.vehicle_toll_class(gen_random_uuid())::text, 'c5', 'an unknown unit counts as a tractor-trailer');
update public.vehicles set axle_count = 9 where id = 'e7500000-0000-4000-8000-00000000000b';
select is(public.vehicle_toll_class('e7500000-0000-4000-8000-00000000000b')::text, 'c9', 'its own axles win');
update public.vehicles set axle_count = null where id = 'e7500000-0000-4000-8000-00000000000b';
update public.vehicles set unit_type = 'rabon' where id = 'e7500000-0000-4000-8000-00000000000a';
select is(public.vehicle_toll_class('e7500000-0000-4000-8000-00000000000a')::text, 'c2', 'a rabón is C2');
update public.vehicles set unit_type = 'dry_van' where id = 'e7500000-0000-4000-8000-00000000000a';
select ok(
  round(public.road_haversine_km(25.6866, -100.3161, 20.6597, -103.3496)::numeric) between 635 and 645,
  'Monterrey – Guadalajara is about 640 km in a straight line');
select ok(
  public.road_crosses_band('2026-11-10 22:00 America/Mexico_City', '2026-11-10 23:30 America/Mexico_City', 23::smallint, 5::smallint)
  and public.road_crosses_band('2026-11-10 11:30 America/Mexico_City', '2026-11-10 12:10 America/Mexico_City', 12::smallint, 14::smallint)
  and public.road_crosses_band('2026-11-10 08:00 America/Mexico_City', '2026-11-11 09:00 America/Mexico_City', 3::smallint, 4::smallint)
  and public.road_crosses_band('2026-11-10 08:00 America/Mexico_City', '2026-11-10 09:00 America/Mexico_City', 0::smallint, 24::smallint),
  'a crossing touches a band at its start, at a whole hour, at its end or when it lasts a day');
select ok(
  not public.road_crosses_band('2026-11-10 10:00 America/Mexico_City', '2026-11-10 11:00 America/Mexico_City', 12::smallint, 14::smallint)
  and not public.road_crosses_band('2026-11-10 05:00 America/Mexico_City', '2026-11-10 06:30 America/Mexico_City', 23::smallint, 5::smallint),
  'and misses a band it never enters (the end of a band is not in it)');

-- ---------------------------------------------------------------------------
-- trip_route_plan
-- ---------------------------------------------------------------------------
select is(tests.plan('load_mg', 'e7500000-0000-4000-8000-00000000000a'), 'T75-TWO,f,350.0,c3,5000,f,T75-AD>T75-DC',
  'with every tariff known the cheaper tolls win: C3 pays $50 by D against $100 by B');
select is(tests.plan('load_mg', 'e7500000-0000-4000-8000-00000000000b'), 'T75-ONE,f,300.0,c5,20000,f,T75-AB>T75-BC',
  'with a tariff missing (C5 by D) tolls do not compare and the shorter way wins; a tariff not in force yet does not count');

insert into public.road_segment_risks (id, segment_id, level, from_hour, to_hour, description, source, observed_on)
values ('75000000-0000-4000-8000-00000000f15c', '75000000-0000-4000-8000-0000000000dc', 'high', 0, 24,
        'Robo a transporte', 'Prueba', '2026-01-01');
select is(tests.plan('load_mg', 'e7500000-0000-4000-8000-00000000000a'), 'T75-ONE,f,300.0,c3,10000,f,T75-AB>T75-BC',
  'a high risk crossed on the way costs more than the tolls it saves');
update public.road_segment_risks set archived_at = now() where id = '75000000-0000-4000-8000-00000000f15c';
select is(tests.plan('load_mg', 'e7500000-0000-4000-8000-00000000000a'), 'T75-TWO,f,350.0,c3,5000,f,T75-AD>T75-DC',
  'an archived risk no longer counts');

insert into public.carrier_road_preferences (id, company_id, segment_id, preference, created_by) values
  ('75000000-0000-4000-8000-0000000000f1', 'c7500000-0000-4000-8000-000000000002',
   '75000000-0000-4000-8000-0000000000ad', 'avoid', null),
  ('75000000-0000-4000-8000-0000000000f2', 'c7500000-0000-4000-8000-000000000003',
   '75000000-0000-4000-8000-0000000000ab', 'avoid', null);
select is(tests.plan('load_mg', 'e7500000-0000-4000-8000-00000000000a'), 'T75-ONE,f,300.0,c3,10000,f,T75-AB>T75-BC',
  'a corridor with a segment the carrier avoids drops out; another carrier''s preferences do not count');
select is(
  tests.plan('load_mg', 'e7500000-0000-4000-8000-00000000000a', 'c7500000-0000-4000-8000-000000000003'),
  'T75-TWO,f,350.0,c3,5000,f,T75-AD>T75-DC', 'each carrier gets its own');
insert into public.carrier_routes (id, company_id, origin_city, origin_state, destination_city, destination_state)
values ('75000000-0000-4000-8000-0000000000e1', 'c7500000-0000-4000-8000-000000000002', 'guadalajara ', 'Jalisco',
        'Monterrey', 'Nuevo León');
insert into public.carrier_road_preferences (id, company_id, carrier_route_id, segment_id, preference, created_by) values
  ('75000000-0000-4000-8000-0000000000f3', 'c7500000-0000-4000-8000-000000000002',
   '75000000-0000-4000-8000-0000000000e1', '75000000-0000-4000-8000-0000000000ad', 'prefer', null);
select is(tests.plan('load_mg', 'e7500000-0000-4000-8000-00000000000a'), 'T75-TWO,f,350.0,c3,5000,f,T75-AD>T75-DC',
  'the preference of the usual route the load follows (in either direction) wins over the general one');
-- A second usual route that also matches the load says the opposite of the
-- same segment: "avoid" wins, whatever the order of the two (as
-- preferencesForLoad does in @transport/shared).
insert into public.carrier_routes (id, company_id, origin_city, origin_state, destination_city, destination_state)
values ('75000000-0000-4000-8000-0000000000e2', 'c7500000-0000-4000-8000-000000000002', 'Monterrey', 'Nuevo León',
        'Guadalajara', 'Jalisco');
insert into public.carrier_road_preferences (id, company_id, carrier_route_id, segment_id, preference, created_by, created_at)
values ('75000000-0000-4000-8000-0000000000f6', 'c7500000-0000-4000-8000-000000000002',
        '75000000-0000-4000-8000-0000000000e2', '75000000-0000-4000-8000-0000000000ad', 'avoid', null,
        now() - interval '1 day');
select is(tests.plan('load_mg', 'e7500000-0000-4000-8000-00000000000a'), 'T75-ONE,f,300.0,c3,10000,f,T75-AB>T75-BC',
  'two usual routes of the load disagree on a segment: the older "avoid" wins over the newer "prefer"');
update public.carrier_road_preferences set preference = 'prefer' where id = '75000000-0000-4000-8000-0000000000f6';
update public.carrier_road_preferences set preference = 'avoid' where id = '75000000-0000-4000-8000-0000000000f3';
select is(tests.plan('load_mg', 'e7500000-0000-4000-8000-00000000000a'), 'T75-ONE,f,300.0,c3,10000,f,T75-AB>T75-BC',
  'and the newer "avoid" wins over the older "prefer": the order never decides');
update public.carrier_road_preferences set preference = 'prefer' where id = '75000000-0000-4000-8000-0000000000f3';
update public.carrier_road_preferences set archived_at = now() where id = '75000000-0000-4000-8000-0000000000f6';
update public.carrier_routes set archived_at = now()
where id in ('75000000-0000-4000-8000-0000000000e1', '75000000-0000-4000-8000-0000000000e2');
select is(tests.plan('load_mg', 'e7500000-0000-4000-8000-00000000000a'), 'T75-ONE,f,300.0,c3,10000,f,T75-AB>T75-BC',
  'the preferences of an archived route no longer apply');
insert into public.carrier_road_preferences (id, company_id, segment_id, preference, created_by) values
  ('75000000-0000-4000-8000-0000000000f4', 'c7500000-0000-4000-8000-000000000002',
   '75000000-0000-4000-8000-0000000000bc', 'avoid', null);
select is(tests.plan('load_mg', 'e7500000-0000-4000-8000-00000000000a'), 'T75-TWO,f,350.0,c3,5000,f,T75-AD>T75-DC',
  'when every corridor uses an avoided segment, the best of them is still assigned');
update public.carrier_road_preferences set archived_at = now()
where company_id = 'c7500000-0000-4000-8000-000000000002';
insert into public.carrier_road_preferences (id, company_id, segment_id, preference, created_by) values
  ('75000000-0000-4000-8000-0000000000f5', 'c7500000-0000-4000-8000-000000000002',
   '75000000-0000-4000-8000-0000000000bc', 'prefer', null);
select is(tests.plan('load_mg', 'e7500000-0000-4000-8000-00000000000a'), 'T75-ONE,f,300.0,c3,10000,f,T75-AB>T75-BC',
  'a preferred segment is worth more than $50 of tolls');
update public.carrier_road_preferences set archived_at = now()
where company_id = 'c7500000-0000-4000-8000-000000000002';

select is(tests.plan('load_gm', 'e7500000-0000-4000-8000-00000000000a'), 'T75-TWO,t,350.0,c3,5000,f,T75-DC>T75-AD',
  'the way back runs the corridor backwards');
select is(
  (select concat_ws('|', s -> 'from' ->> 'city', s -> 'to' ->> 'city', s ->> 'name', s ->> 'isToll', s ->> 'tollCents',
                    s ->> 'distanceKm', s -> 'from' ->> 'lat')
   from public.trip_route_plan(tests.val('load_gm'), 'c7500000-0000-4000-8000-000000000002',
                               'e7500000-0000-4000-8000-00000000000a') p,
        jsonb_array_elements(p.segments) with ordinality x (s, n)
   where n = 1),
  'Ciudad C|Ciudad D|Ciudad C – Ciudad D|false|0|100.0|20.6597',
  'each segment of the copy goes from where the truck enters it to where it leaves it, with its toll');
update public.road_corridors set bidirectional = false where id = '75000000-0000-4000-8000-000000000002';
select is(tests.plan('load_gm', 'e7500000-0000-4000-8000-00000000000a'), 'T75-ONE,t,300.0,c3,10000,f,T75-BC>T75-AB',
  'a one-way corridor is not run backwards');
update public.road_corridors set bidirectional = true where id = '75000000-0000-4000-8000-000000000002';
update public.road_segments set archived_at = now() where id = '75000000-0000-4000-8000-0000000000dc';
select is(tests.plan('load_mg', 'e7500000-0000-4000-8000-00000000000a'), 'T75-ONE,f,300.0,c3,10000,f,T75-AB>T75-BC',
  'a corridor with an archived segment cannot be assigned');
update public.road_segments set archived_at = null where id = '75000000-0000-4000-8000-0000000000dc';
select is(tests.plan('load_ms', 'e7500000-0000-4000-8000-00000000000a'), 'none',
  'no corridor covers Monterrey → Saltillo: no route');

-- ---------------------------------------------------------------------------
-- trip_routes: privileges
-- ---------------------------------------------------------------------------
select ok(
  (select c.relrowsecurity from pg_class c where c.oid = 'public.trip_routes'::regclass),
  'trip_routes has RLS');
select ok(
  not has_table_privilege('anon', 'public.trip_routes', 'select')
  and has_table_privilege('authenticated', 'public.trip_routes', 'select')
  and not has_any_column_privilege('authenticated', 'public.trip_routes', 'insert, update')
  and not has_table_privilege('authenticated', 'public.trip_routes', 'delete')
  and not has_table_privilege('authenticated', 'public.trip_routes', 'truncate'),
  'anon reads nothing and no client writes it');

-- ---------------------------------------------------------------------------
-- assign_trip stores the route
-- ---------------------------------------------------------------------------
select tests.trip('trip1', 'load_mg');
select tests.trip('trip_s', 'load_ms');
select tests.trip('trip2', 'load_mg2');
select tests.trip('trip3', 'load_mg3');
select tests.trip('trip4', 'load_mg4');
select is(tests.route('trip1'), 'none', 'a trip waiting for its assignment has no route yet');

select is(
  tests.as_user('a7500000-0000-4000-8000-000000000003', format(
    'select public.assign_trip(%L, %L, %L)', tests.val('trip1'), 'e7500000-0000-4000-8000-00000000000a',
    'd7500000-0000-4000-8000-000000000005')),
  '', 'the Coordinador of the unit assigns the trip');
select is(tests.route('trip1'), 'T75-TWO,f,350.0,c3,f',
  'the trip keeps the corridor of the catalog for its load and unit, not confirmed yet');
select is(
  (select concat_ws(',', corridor_name, tolls_cents, tolls_missing, jsonb_array_length(segments),
                    segments -> 0 ->> 'code', segments -> 1 -> 'to' ->> 'city')
   from public.trip_routes where trip_id = tests.val('trip1')),
  'A–C por D,5000,f,2,T75-AD,Ciudad C', 'with its name, its tolls and its segments in order');

-- The catalog changes afterwards: the trip keeps what it was assigned.
update public.road_segments set distance_km = 999, name = 'Otro nombre' where id = '75000000-0000-4000-8000-0000000000ad';
update public.road_corridors set name = 'Renombrado' where id = '75000000-0000-4000-8000-000000000002';
select is(
  (select concat_ws(',', corridor_name, distance_km, segments -> 0 ->> 'name', segments -> 0 ->> 'distanceKm')
   from public.trip_routes where trip_id = tests.val('trip1')),
  'A–C por D,350.0,Ciudad A – Ciudad D,250.0', 'the stored route is a copy: editing the catalog does not change it');
update public.road_segments set distance_km = 250, name = 'Ciudad A – Ciudad D' where id = '75000000-0000-4000-8000-0000000000ad';
update public.road_corridors set name = 'A–C por D' where id = '75000000-0000-4000-8000-000000000002';

select is(
  tests.as_user('a7500000-0000-4000-8000-000000000002', format(
    'select public.assign_trip(%L, %L, %L)', tests.val('trip_s'), 'e7500000-0000-4000-8000-00000000000a',
    'd7500000-0000-4000-8000-000000000005')),
  '', 'the Gerente assigns the trip to Saltillo');
select is(tests.route('trip_s'), 'DIRECT,f,c3,f',
  'without a corridor for its pair the trip gets its own route, still without kilometres (97_route_for_every_trip)');

-- ---------------------------------------------------------------------------
-- trip_routes: who reads the route of trip 1 (unit A, operator O)
-- ---------------------------------------------------------------------------
select is(tests.as_user('a7500000-0000-4000-8000-000000000002', format('select count(*) from public.trip_routes where trip_id = %L', tests.val('trip1'))), '1',
  'the Gerente reads it');
select is(tests.as_user('a7500000-0000-4000-8000-000000000003', format('select count(*) from public.trip_routes where trip_id = %L', tests.val('trip1'))), '1',
  'the Coordinador of the trip''s unit reads it');
select is(tests.as_user('a7500000-0000-4000-8000-000000000005', format('select count(*) from public.trip_routes where trip_id = %L', tests.val('trip1'))), '1',
  'its operator reads it');
select is(tests.as_user('a7500000-0000-4000-8000-000000000008', format('select count(*) from public.trip_routes where trip_id = %L', tests.val('trip1'))), '1',
  'an admin reads it');
select is(tests.as_user('a7500000-0000-4000-8000-000000000004', format('select count(*) from public.trip_routes where trip_id = %L', tests.val('trip1'))), '0',
  'the Coordinador of another unit does not');
select is(tests.as_user('a7500000-0000-4000-8000-000000000006', format('select count(*) from public.trip_routes where trip_id = %L', tests.val('trip1'))), '0',
  'nor the operator of another trip, even of the same unit');
select is(tests.as_user('a7500000-0000-4000-8000-000000000001', format('select count(*) from public.trip_routes where trip_id = %L', tests.val('trip1'))), '0',
  'nor the client of the trip');
select is(tests.as_user('a7500000-0000-4000-8000-000000000007', format('select count(*) from public.trip_routes where trip_id = %L', tests.val('trip1'))), '0',
  'nor another carrier');
select is(
  left(tests.as_user('a7500000-0000-4000-8000-000000000005', format(
    'update public.trip_routes set acknowledged_at = now(), acknowledged_by = auth.uid() where trip_id = %L returning 1',
    tests.val('trip1'))), 5),
  '42501', 'the operator cannot confirm it by writing the table');
select is(
  left(tests.as_user('a7500000-0000-4000-8000-000000000002', format(
    'delete from public.trip_routes where trip_id = %L returning 1', tests.val('trip1'))), 5),
  '42501', 'nor can the Gerente remove it');

-- ---------------------------------------------------------------------------
-- The confirmation and the departure
-- ---------------------------------------------------------------------------
select is(
  tests.as_user('a7500000-0000-4000-8000-000000000005', format(
    'select public.record_trip_event(%L, %L, now(), 25.6866, -100.3161)', tests.val('trip1'), 'departed')),
  '55000: the assigned route must be acknowledged first',
  'the operator cannot leave before confirming the assigned route');
select is((select status::text from public.trips where id = tests.val('trip1')), 'assigned', 'the trip did not start');

select is(
  tests.as_user('a7500000-0000-4000-8000-000000000002', format('select public.acknowledge_trip_route(%L)', tests.val('trip1'))),
  '42501: trip not found', 'the Gerente cannot confirm the route for the operator');
select is(
  tests.as_user('a7500000-0000-4000-8000-000000000003', format('select public.acknowledge_trip_route(%L)', tests.val('trip1'))),
  '42501: trip not found', 'nor the Coordinador of the unit');
select is(
  tests.as_user('a7500000-0000-4000-8000-000000000006', format('select public.acknowledge_trip_route(%L)', tests.val('trip1'))),
  '42501: trip not found', 'nor the operator of another trip');
select is(
  tests.as_user('a7500000-0000-4000-8000-000000000001', format('select public.acknowledge_trip_route(%L)', tests.val('trip1'))),
  '42501: trip not found', 'nor the client');
select is(
  tests.as_user('a7500000-0000-4000-8000-000000000008', format('select public.acknowledge_trip_route(%L)', tests.val('trip1'))),
  '42501: trip not found', 'nor an admin');
select is(
  tests.as_user('a7500000-0000-4000-8000-000000000005', 'select public.acknowledge_trip_route(gen_random_uuid())'),
  '42501: trip not found', 'an unknown trip gets the same answer');
select is(tests.route('trip1'), 'T75-TWO,f,350.0,c3,f', 'none of them confirmed anything');

select isnt(
  tests.as_user('a7500000-0000-4000-8000-000000000005', format('select public.acknowledge_trip_route(%L)', tests.val('trip1'))),
  null, 'the operator confirms the route');
select is(
  (select acknowledged_by from public.trip_routes where trip_id = tests.val('trip1')),
  'a7500000-0000-4000-8000-000000000005'::uuid, 'the route keeps who confirmed it');
select is(
  tests.as_user('a7500000-0000-4000-8000-000000000005', format('select public.acknowledge_trip_route(%L)', tests.val('trip1')))::timestamptz,
  (select acknowledged_at from public.trip_routes where trip_id = tests.val('trip1')),
  'confirming again answers the first confirmation');
select ok(
  tests.as_user('a7500000-0000-4000-8000-000000000005', format(
    'select public.record_trip_event(%L, %L, now(), 25.6866, -100.3161)', tests.val('trip1'), 'departed'))
    ~ '^[0-9a-f-]{36}$',
  'with the route confirmed the operator leaves');
select is((select status::text from public.trips where id = tests.val('trip1')), 'en_route_to_pickup', 'the trip is on its way');
select is(
  tests.as_user('a7500000-0000-4000-8000-000000000005', format('select public.acknowledge_trip_route(%L)', tests.val('trip1')))::timestamptz,
  (select acknowledged_at from public.trip_routes where trip_id = tests.val('trip1')),
  'a confirmation that arrives again after leaving (a retry) still answers the first one');

-- A trip without a corridor: nothing to confirm, nothing asked.
select is(
  tests.as_user('a7500000-0000-4000-8000-000000000005', format('select public.acknowledge_trip_route(%L)', tests.val('trip_s'))),
  '55000: the trip has no assigned route', 'a route without its road yet has nothing to confirm');
select ok(
  tests.as_user('a7500000-0000-4000-8000-000000000005', format(
    'select public.record_trip_event(%L, %L, now(), 25.6866, -100.3161)', tests.val('trip_s'), 'departed'))
    ~ '^[0-9a-f-]{36}$',
  'a trip without a corridor leaves without any confirmation');

-- A trip assigned before T1 has no row either (nothing was backfilled).
select tests.as_user('a7500000-0000-4000-8000-000000000002', format(
  'select public.assign_trip(%L, %L, %L)', tests.val('trip2'), 'e7500000-0000-4000-8000-00000000000a',
  'd7500000-0000-4000-8000-000000000006')) is null as quiet;
delete from public.trip_routes where trip_id = tests.val('trip2');
select ok(
  tests.as_user('a7500000-0000-4000-8000-000000000006', format(
    'select public.record_trip_event(%L, %L, now(), 25.6866, -100.3161)', tests.val('trip2'), 'departed'))
    ~ '^[0-9a-f-]{36}$',
  'a trip assigned before this migration (no stored route) leaves as before');

-- A trip already under way is never blocked, whatever its route says.
insert into public.trip_routes (trip_id, corridor_id, catalog_corridor_id, corridor_code, corridor_name, reversed, distance_km, toll_class,
                                tolls_cents, tolls_missing, segments)
select tests.val('trip2'), p.corridor_id, p.corridor_id, p.corridor_code, p.corridor_name, p.reversed, p.distance_km, p.toll_class,
       p.tolls_cents, p.tolls_missing, p.segments
from public.trip_route_plan(tests.val('load_mg2'), 'c7500000-0000-4000-8000-000000000002',
                            'e7500000-0000-4000-8000-00000000000a') p;
select ok(
  tests.as_user('a7500000-0000-4000-8000-000000000006', format(
    'select public.record_trip_event(%L, %L, now(), 25.6866, -100.3161)', tests.val('trip2'), 'arrived_at_pickup'))
    ~ '^[0-9a-f-]{36}$',
  'a trip under way with an unconfirmed route records its next event: only the departure asks');
select is(
  tests.as_user('a7500000-0000-4000-8000-000000000006', format('select public.acknowledge_trip_route(%L)', tests.val('trip2'))),
  '55000: cannot acknowledge the route of a trip in status at_pickup', 'and its route is no longer confirmed: it already left');

-- ---------------------------------------------------------------------------
-- Reassigning
-- ---------------------------------------------------------------------------
select tests.as_user('a7500000-0000-4000-8000-000000000002', format(
  'select public.assign_trip(%L, %L, %L)', tests.val('trip3'), 'e7500000-0000-4000-8000-00000000000a',
  'd7500000-0000-4000-8000-000000000005')) is null as quiet;
select tests.as_user('a7500000-0000-4000-8000-000000000005', format(
  'select public.acknowledge_trip_route(%L)', tests.val('trip3'))) is null as quiet;
select is(tests.route('trip3'), 'T75-TWO,f,350.0,c3,t', 'trip 3 is assigned and its route confirmed');

select tests.as_user('a7500000-0000-4000-8000-000000000002', format(
  'select public.assign_trip(%L, %L, %L)', tests.val('trip3'), 'e7500000-0000-4000-8000-00000000000a',
  'd7500000-0000-4000-8000-000000000005')) is null as quiet;
select is(tests.route('trip3'), 'T75-TWO,f,350.0,c3,t',
  'assigning again the same operator and the same route keeps the confirmation');

select tests.as_user('a7500000-0000-4000-8000-000000000002', format(
  'select public.assign_trip(%L, %L, %L)', tests.val('trip3'), 'e7500000-0000-4000-8000-00000000000a',
  'd7500000-0000-4000-8000-000000000006')) is null as quiet;
select is(tests.route('trip3'), 'T75-TWO,f,350.0,c3,f', 'a new operator has to confirm the route');
select is(
  tests.as_user('a7500000-0000-4000-8000-000000000005', format('select public.acknowledge_trip_route(%L)', tests.val('trip3'))),
  '42501: trip not found', 'the previous operator can no longer confirm it');
select is(tests.as_user('a7500000-0000-4000-8000-000000000005',
    format('select count(*) from public.trip_routes where trip_id = %L', tests.val('trip3'))), '0',
  'nor read it');
select tests.as_user('a7500000-0000-4000-8000-000000000006', format(
  'select public.acknowledge_trip_route(%L)', tests.val('trip3'))) is null as quiet;

select tests.as_user('a7500000-0000-4000-8000-000000000002', format(
  'select public.assign_trip(%L, %L, %L)', tests.val('trip3'), 'e7500000-0000-4000-8000-00000000000b',
  'd7500000-0000-4000-8000-000000000006')) is null as quiet;
select is(tests.route('trip3'), 'T75-ONE,f,300.0,c5,f',
  'another unit changes the corridor (C5 has no tariff by D): the same operator confirms the new route');
select tests.as_user('a7500000-0000-4000-8000-000000000006', format(
  'select public.acknowledge_trip_route(%L)', tests.val('trip3'))) is null as quiet;

-- The admin edits a segment of the corridor, keeping its id: another highway,
-- then another end. The road changed, so the same operator confirms again.
update public.road_segments set highway = '85D' where id = '75000000-0000-4000-8000-0000000000ab';
select tests.as_user('a7500000-0000-4000-8000-000000000002', format(
  'select public.assign_trip(%L, %L, %L)', tests.val('trip3'), 'e7500000-0000-4000-8000-00000000000b',
  'd7500000-0000-4000-8000-000000000006')) is null as quiet;
select is(tests.route('trip3'), 'T75-ONE,f,300.0,c5,f',
  'a segment with the same id and another highway is a new route to confirm');
select tests.as_user('a7500000-0000-4000-8000-000000000006', format(
  'select public.acknowledge_trip_route(%L)', tests.val('trip3'))) is null as quiet;
update public.road_segments set to_lat = 23.5, to_lng = -102.4 where id = '75000000-0000-4000-8000-0000000000ab';
update public.road_segments set from_lat = 23.5, from_lng = -102.4 where id = '75000000-0000-4000-8000-0000000000bc';
select tests.as_user('a7500000-0000-4000-8000-000000000002', format(
  'select public.assign_trip(%L, %L, %L)', tests.val('trip3'), 'e7500000-0000-4000-8000-00000000000b',
  'd7500000-0000-4000-8000-000000000006')) is null as quiet;
select is(tests.route('trip3'), 'T75-ONE,f,300.0,c5,f', 'and so is one whose points moved');
select tests.as_user('a7500000-0000-4000-8000-000000000006', format(
  'select public.acknowledge_trip_route(%L)', tests.val('trip3'))) is null as quiet;
-- A new tariff changes the cost, not the road: the confirmation stays.
insert into public.road_segment_tolls (segment_id, vehicle_class, amount_cents, source, valid_from)
values ('75000000-0000-4000-8000-0000000000ab', 'c5', 25000, 'Prueba', '2026-06-01');
select tests.as_user('a7500000-0000-4000-8000-000000000002', format(
  'select public.assign_trip(%L, %L, %L)', tests.val('trip3'), 'e7500000-0000-4000-8000-00000000000b',
  'd7500000-0000-4000-8000-000000000006')) is null as quiet;
select is(
  (select concat_ws(',', tolls_cents, acknowledged_at is not null) from public.trip_routes where trip_id = tests.val('trip3')),
  '25000,t', 'a new tariff updates the tolls of the copy and keeps the confirmation: the road is the same');

-- The admin adds a segment to the corridor: same corridor, another list.
insert into public.road_segments (
  id, code, name, from_city, from_state, from_lat, from_lng, to_city, to_state, to_lat, to_lng, distance_km, is_toll,
  source, source_date
) values ('75000000-0000-4000-8000-0000000000ce', 'T75-CE', 'Ciudad C – Ciudad E', 'Ciudad C', 'Jalisco', 20.6597, -103.3496,
          'Ciudad E', 'Jalisco', 20.7, -103.4, 10, false, 'Prueba', '2026-01-01');
insert into public.road_corridor_segments (corridor_id, seq, segment_id)
values ('75000000-0000-4000-8000-000000000001', 3, '75000000-0000-4000-8000-0000000000ce');
select tests.as_user('a7500000-0000-4000-8000-000000000002', format(
  'select public.assign_trip(%L, %L, %L)', tests.val('trip3'), 'e7500000-0000-4000-8000-00000000000b',
  'd7500000-0000-4000-8000-000000000006')) is null as quiet;
select is(tests.route('trip3'), 'T75-ONE,f,310.0,c5,f',
  'the same corridor with another list of segments is a new route to confirm');

-- The catalog loses its corridors: reassigning removes the route.
update public.road_corridors set archived_at = now() where code like 'T75-%';
select tests.as_user('a7500000-0000-4000-8000-000000000002', format(
  'select public.assign_trip(%L, %L, %L)', tests.val('trip3'), 'e7500000-0000-4000-8000-00000000000b',
  'd7500000-0000-4000-8000-000000000006')) is null as quiet;
select is(tests.route('trip3'), 'DIRECT,f,c5,f',
  'reassigning when no corridor covers the pair any more leaves the trip with its own route, not confirmed');
select ok(
  tests.as_user('a7500000-0000-4000-8000-000000000006', format(
    'select public.record_trip_event(%L, %L, now(), 25.6866, -100.3161)', tests.val('trip3'), 'departed'))
    ~ '^[0-9a-f-]{36}$',
  'and the trip leaves without a confirmation');
update public.road_corridors set archived_at = null where code like 'T75-%';

-- A cancelled trip keeps its route as history; deleting the trip deletes it.
select tests.as_user('a7500000-0000-4000-8000-000000000002', format(
  'select public.assign_trip(%L, %L, %L)', tests.val('trip4'), 'e7500000-0000-4000-8000-00000000000a',
  'd7500000-0000-4000-8000-000000000005')) is null as quiet;
select is(
  (select conname::text from pg_constraint
   where conrelid = 'public.trip_routes'::regclass and contype = 'f' and confrelid = 'public.trips'::regclass
     and confdeltype = 'c'),
  'trip_routes_trip_id_fkey', 'the route belongs to its trip (deleted with it)');
select is(
  tests.as_user('a7500000-0000-4000-8000-000000000005', format(
    'select public.record_trip_event(%L, %L, now(), 25.6866, -100.3161)', tests.val('trip4'), 'departed')),
  '55000: the assigned route must be acknowledged first',
  'every new trip with a corridor asks for its own confirmation');

select * from finish();
rollback;
