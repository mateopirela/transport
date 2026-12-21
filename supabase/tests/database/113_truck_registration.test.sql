-- N1 · Registering a truck (20270101000000_truck_registration.sql):
--   * the catalog is read by who signed in and written by nobody;
--   * the type of truck and the body are apart, and unit_type and axle_count
--     follow them, whether the client knows the new columns or not;
--   * a configuration belongs to its type of truck;
--   * only the carrier of the unit records its data.
begin;
create extension if not exists pgtap with schema extensions;

select plan(33);

create schema tests;
grant usage on schema tests to authenticated;

insert into auth.users (id, aud, role, email, email_confirmed_at, raw_user_meta_data, created_at, updated_at)
select id, 'authenticated', 'authenticated', id::text || '@n1.test', now(),
       jsonb_build_object('role', 'manager', 'phone', '+525500000000'), now(), now()
from unnest(array['a1130000-0000-4000-8000-000000000001', 'a1130000-0000-4000-8000-000000000002']::uuid[]) id;
insert into public.companies (id, type, legal_name, rfc, status) values
  ('c1130000-0000-4000-8000-00000000000a', 'carrier', 'Fletes N1 A SA de CV', 'FNA010101AA1', 'approved'),
  ('c1130000-0000-4000-8000-00000000000b', 'carrier', 'Fletes N1 B SA de CV', 'FNB010101AA1', 'approved');
update public.profiles set company_id = 'c1130000-0000-4000-8000-00000000000a' where id = 'a1130000-0000-4000-8000-000000000001';
update public.profiles set company_id = 'c1130000-0000-4000-8000-00000000000b' where id = 'a1130000-0000-4000-8000-000000000002';

create function tests.login(p_id uuid)
returns void
language sql
as $$
  select set_config('request.jwt.claims', jsonb_build_object('sub', p_id, 'role', 'authenticated', 'aal', 'aal2')::text, true);
$$;

-- What the trigger must leave in a unit.
create function tests.unit(p_plate text)
returns text
language sql
stable
as $$
  select concat_ws(' ', truck_type, coalesce(body_type::text, '-'), coalesce(unit_type::text, '-'),
                   coalesce(axle_configuration, '-'), coalesce(axle_count::text, '-'), coalesce(double_trailer::text, '-'))
  from public.vehicles where plate = p_plate;
$$;

grant execute on all functions in schema tests to authenticated;

-- ---------------------------------------------------------------------------
-- The catalog
-- ---------------------------------------------------------------------------
select is((select count(*) from public.axle_configurations), 24::bigint, 'the 24 configurations of table B-2');
select results_eq(
  $$ select code, axles::integer, max_gross_kg from public.axle_configurations
     where code in ('C2', 'C3-8', 'C3-10', 'C2-R2', 'C3-R2', 'T2-S1', 'T2-S2', 'T3-S2', 'T3-S3', 'T3-S2-R4') order by max_gross_kg $$,
  $$ values ('C2', 2, 19000), ('C3-8', 3, 24000), ('C3-10', 3, 27500), ('T2-S1', 3, 30000), ('C2-R2', 4, 37500),
            ('T2-S2', 4, 38000), ('C3-R2', 5, 44500), ('T3-S2', 5, 46500), ('T3-S3', 6, 54000), ('T3-S2-R4', 9, 66500) $$,
  'the axles and gross weights of JP''s table'
);
select is(
  (select string_agg(code || ':' || truck_axles || '+' || trailer_axles || ':' || max_gross_kg || ':' || double_trailer, ' ' order by max_gross_kg, code collate "C")
   from public.axle_configurations where double_trailer),
  'T2-S1-R2:2+3:47500:true T2-S2-S2:2+4:51500:true T2-S1-R3:2+4:54500:true T2-S2-R2:2+4:54500:true T3-S1-R2:3+3:54500:true '
  'T3-S2-S2:3+4:58500:true T3-S3-S2:3+5:60000:true T3-S1-R3:3+4:60500:true T3-S2-R2:3+4:60500:true T3-S2-R3:3+5:63000:true '
  'T3-S2-R4:3+6:66500:true',
  'the configurations with two trailers'
);
select ok(
  not has_table_privilege('anon', 'public.axle_configurations', 'select')
  and has_table_privilege('authenticated', 'public.axle_configurations', 'select')
  and not has_table_privilege('authenticated', 'public.axle_configurations', 'insert, update, delete'),
  'the catalog is read by who signed in and written by nobody'
);

-- ---------------------------------------------------------------------------
-- A client that knows the new columns
-- ---------------------------------------------------------------------------
set local role authenticated;
select tests.login('a1130000-0000-4000-8000-000000000001');

select is((select count(*) from public.axle_configurations), 24::bigint, 'a carrier reads the catalog');
select lives_ok(
  $$ insert into public.vehicles (company_id, kind, plate, truck_type, body_type, body_length_ft, capacity_kg, axle_configuration, has_camera, has_gps)
     values ('c1130000-0000-4000-8000-00000000000a', 'rigid', 'N1TOR1', 'torton', 'dry_van', 24, 14000, 'C3-10', true, false) $$,
  'registers a torton with a dry van'
);
select is(tests.unit('N1TOR1'), 'torton dry_van torton C3-10 3 false', 'a torton keeps matching as a torton, with its axles');
select ok((select has_camera and not has_gps from public.vehicles where plate = 'N1TOR1'), 'camera and GPS are recorded');
select lives_ok(
  $$ insert into public.vehicles (company_id, kind, plate, truck_type, body_type, body_length_ft, capacity_kg, axle_configuration)
     values ('c1130000-0000-4000-8000-00000000000a', 'trailer', 'N1FUL1', 'fifth_wheel', 'flatbed', 40, 45000, 'T3-S2-R4') $$,
  'registers a full'
);
select is(tests.unit('N1FUL1'), 'fifth_wheel flatbed flatbed T3-S2-R4 9 true', 'a full matches by its body and has nine axles');

update public.vehicles set axle_configuration = 'T3-S3' where plate = 'N1FUL1';
select is(tests.unit('N1FUL1'), 'fifth_wheel flatbed flatbed T3-S3 6 false', 'changing the configuration changes the axles');
update public.vehicles set axle_configuration = null, axle_count = 7, double_trailer = true where plate = 'N1FUL1';
select is(tests.unit('N1FUL1'), 'fifth_wheel flatbed flatbed - 7 true', 'a configuration that is not in the catalog keeps typed axles');
update public.vehicles set truck_type = 'rabon', axle_configuration = 'C2' where plate = 'N1TOR1';
select is(tests.unit('N1TOR1'), 'rabon dry_van rabon C2 2 false', 'the type of a rigid truck may be corrected');
update public.vehicles set truck_type = 'other' where plate = 'N1TOR1';
select is(tests.unit('N1TOR1'), 'other dry_van dry_van C2 2 false', 'another rigid truck matches by its body');

select throws_ok(
  $$ update public.vehicles set truck_type = 'torton' where plate = 'N1TOR1' $$,
  '23514', 'axle configuration does not match the truck type', 'a torton has no two-axle configuration'
);
select throws_ok(
  $$ update public.vehicles set axle_configuration = 'T3-S2' where plate = 'N1TOR1' $$,
  '23514', 'axle configuration does not match the truck type', 'a rigid truck has no fifth-wheel configuration'
);
select throws_ok(
  $$ update public.vehicles set axle_configuration = 'T9-S9' where plate = 'N1TOR1' $$,
  '23503', null, 'the configuration is one of the catalog'
);
select throws_ok(
  $$ update public.vehicles set truck_type = 'fifth_wheel', axle_configuration = null where plate = 'N1TOR1' $$,
  '23514', null, 'a rigid truck is not a fifth wheel'
);
select throws_ok(
  $$ update public.vehicles set body_type = 'torton' where plate = 'N1TOR1' $$,
  '23514', null, 'a truck is not a body'
);
select throws_ok(
  $$ update public.vehicles set body_length_ft = 530 where plate = 'N1TOR1' $$,
  '23514', null, 'the length is in feet'
);
select throws_ok(
  $$ insert into public.vehicles (company_id, kind, plate, body_length_ft)
     values ('c1130000-0000-4000-8000-00000000000a', 'tractor', 'N1TRA0', 53) $$,
  '23514', null, 'a tractor has no body'
);

-- ---------------------------------------------------------------------------
-- An installed app that only knows unit_type and axle_count
-- ---------------------------------------------------------------------------
insert into public.vehicles (company_id, kind, plate, unit_type, capacity_kg, axle_count) values
  ('c1130000-0000-4000-8000-00000000000a', 'rigid', 'N1OLD1', 'torton', 14000, null),
  ('c1130000-0000-4000-8000-00000000000a', 'trailer', 'N1OLD2', 'dry_van', 30000, 5),
  ('c1130000-0000-4000-8000-00000000000a', 'rigid', 'N1OLD3', 'stake_bed', 5000, null),
  ('c1130000-0000-4000-8000-00000000000a', 'tractor', 'N1OLD4', null, null, null);
select is(tests.unit('N1OLD1'), 'torton - torton - - -', 'an old torton: its body is not known');
select is(tests.unit('N1OLD2'), 'fifth_wheel dry_van dry_van - 5 -', 'an old trailer: its body is');
select is(tests.unit('N1OLD3'), 'other stake_bed stake_bed - - -', 'an old rigid truck with a body');
select is(tests.unit('N1OLD4'), 'fifth_wheel - - - - -', 'an old tractor');

update public.vehicles set unit_type = 'flatbed' where plate = 'N1OLD2';
select is(tests.unit('N1OLD2'), 'fifth_wheel flatbed flatbed - 5 -', 'the old app changes the body');
update public.vehicles set axle_configuration = 'T3-S2' where plate = 'N1OLD2';
update public.vehicles set axle_count = 6 where plate = 'N1OLD2';
select is(tests.unit('N1OLD2'), 'fifth_wheel flatbed flatbed - 6 false', 'axles typed in the old app win over the configuration');
update public.vehicles set body_type = 'dry_van', axle_configuration = 'C3-10' where plate = 'N1OLD1';
update public.vehicles set unit_type = 'rabon' where plate = 'N1OLD1';
select is(tests.unit('N1OLD1'), 'rabon dry_van rabon - - -', 'the old app changes the truck: its configuration is no longer known');
update public.vehicles set fleet_number = 'X' where plate = 'N1OLD3';
select is(tests.unit('N1OLD3'), 'other stake_bed stake_bed - - -', 'editing something else changes nothing here');

-- ---------------------------------------------------------------------------
-- Another carrier
-- ---------------------------------------------------------------------------
select tests.login('a1130000-0000-4000-8000-000000000002');
update public.vehicles set has_gps = true where plate = 'N1TOR1';
reset role;
select is((select has_gps from public.vehicles where plate = 'N1TOR1'), false, 'another carrier changes nothing');
set local role authenticated;
select throws_ok(
  $$ insert into public.vehicles (company_id, kind, plate, truck_type, body_type, capacity_kg)
     values ('c1130000-0000-4000-8000-00000000000a', 'trailer', 'N1BAD1', 'fifth_wheel', 'dry_van', 30000) $$,
  '42501', null, 'nor registers a unit in the company'
);
reset role;

-- The server changes a kind (no client may): the truck follows.
update public.vehicles set kind = 'tractor', unit_type = null, capacity_kg = null where plate = 'N1TOR1';
select is(tests.unit('N1TOR1'), 'fifth_wheel - - - - -', 'a rigid truck turned into a tractor keeps nothing of its body');

select ok(
  not has_function_privilege('authenticated', 'public.vehicles_sync_configuration()', 'execute'),
  'the trigger function is not called by clients'
);

select * from finish();
rollback;
