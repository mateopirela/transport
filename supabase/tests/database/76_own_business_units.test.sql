-- T1 · Each company registers its own business units (D19-E1):
--   * a new carrier company starts with one INTERNAL unit (is_default) and
--     its fleet, negotiations and trips land in it;
--   * the first unit the Gerente registers ABSORBS the internal one: the
--     same row, renamed, so every unit, operator, negotiation and trip is in
--     the new unit and no internal unit is left; the second one is a new row;
--   * the internal unit opens nothing to a Coordinador: one without units
--     sees nothing before or after, and a coordinator can only run a
--     registered (visible) unit;
--   * the triggers keep an internal unit alone, unnamed and without
--     coordinators on every path, RPC or not;
--   * the backfill (business_units_mark_internal, the statement the
--     migration ran): only a "Principal" nobody renamed, alone and without
--     coordinators becomes internal; nothing else changes and no row moves;
--   * register_company with `businessUnits`: created in the same
--     transaction, validated, refused for a client company;
--   * make_offer without a unit or a business unit: the only unit the caller
--     operates, the internal one included; with several, 22023.
begin;
create extension if not exists pgtap with schema extensions;
-- This file has direct loads, as those published before N-D4 closed
-- publish_load: the owner of the tables publishes them.
create function pg_temp.publish_direct(p_load_id uuid) returns void language sql security definer set search_path = ''
as $$ update public.loads set status = 'published', published_at = now() where id = p_load_id $$;

select plan(63);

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
  values (p_id, 'authenticated', 'authenticated', p_id::text || '@t1bu.test', now(), null,
          jsonb_build_object('role', p_role, 'phone', '+525500000000', 'full_name', 'Persona ' || right(p_id::text, 2)),
          now(), now());
$$;

create function tests.login(p_id uuid)
returns void
language sql
as $$
  select set_config('request.jwt.claims', jsonb_build_object('sub', p_id, 'role', 'authenticated', 'aal', 'aal2')::text, true);
$$;

create function tests.load_payload(p_days integer)
returns jsonb
language sql
stable
as $$
  select jsonb_build_object(
    'origin', jsonb_build_object('address', 'Av. Constitución 100', 'city', 'Monterrey', 'state', 'Nuevo León',
                                 'lat', 25.6866, 'lng', -100.3161),
    'destination', jsonb_build_object('address', 'Blvd. Venustiano Carranza 200', 'city', 'Saltillo',
                                      'state', 'Coahuila', 'lat', 25.4383, 'lng', -100.9737),
    'pickupWindow', jsonb_build_object('start', now() + make_interval(days => p_days),
                                       'end', now() + make_interval(days => p_days, hours => 4)),
    'deliveryWindow', jsonb_build_object('start', now() + make_interval(days => p_days + 1),
                                         'end', now() + make_interval(days => p_days + 1, hours => 6)),
    'cargoType', 'palletized', 'description', 'Tarimas', 'weightKg', 8000, 'unitType', 'dry_van',
    'specialRequirements', jsonb_build_array(), 'proposedPriceCents', 1000000
  );
$$;

create function tests.company_payload(p_kind text, p_rfc text, p_units jsonb default null)
returns jsonb
language sql
stable
as $$
  select jsonb_build_object(
    'kind', p_kind, 'legalName', 'Empresa ' || p_rfc, 'rfc', p_rfc,
    'fiscalStreet', 'Av. Constitución', 'fiscalExteriorNumber', '400', 'fiscalNeighborhood', 'Centro',
    'fiscalPostalCode', '64000', 'fiscalMunicipality', 'Monterrey', 'fiscalState', 'Nuevo León',
    'legalRepresentativeName', 'Ana Pérez'
  ) || case when p_units is null then '{}'::jsonb else jsonb_build_object('businessUnits', p_units) end;
$$;

create table tests.vals (name text primary key, id uuid);
grant select, insert on tests.vals to authenticated;

create function tests.val(p_name text)
returns uuid
language sql
stable
as $$ select id from tests.vals where name = p_name $$;

-- How many rows of p_sql p_uid sees.
create function tests.sees(p_uid uuid, p_sql text)
returns bigint
language plpgsql
as $$
declare
  v_count bigint;
begin
  perform tests.login(p_uid);
  execute 'set local role authenticated';
  execute format('select count(*) from (%s) x', p_sql) into v_count;
  execute 'reset role';
  return v_count;
end;
$$;

-- The active units of a company as "name:internal", by name.
create function tests.units(p_company uuid)
returns text
language sql
stable
as $$
  select coalesce(string_agg(b.name || ':' || b.is_default, ',' order by b.name), '')
  from public.business_units b
  where b.company_id = p_company and b.archived_at is null;
$$;

grant execute on all functions in schema tests to authenticated;

-- ---------------------------------------------------------------------------
-- Fixtures. Users a76…: 01 S shipper, 02 M manager of F, 03 N coordinator of
-- F without units, 04 X manager of G, 05 C coordinator of G, 06–09 accounts
-- without a company (three managers and a shipper) for register_company.
-- Companies c76…: 01 shipper, 02 F, 03 G, 04–08 the backfill cases.
-- ---------------------------------------------------------------------------
select tests.new_user('a7600000-0000-4000-8000-000000000001', 'shipper');
select tests.new_user('a7600000-0000-4000-8000-000000000002', 'manager');
select tests.new_user('a7600000-0000-4000-8000-000000000003', 'coordinator');
select tests.new_user('a7600000-0000-4000-8000-000000000004', 'manager');
select tests.new_user('a7600000-0000-4000-8000-000000000005', 'coordinator');
select tests.new_user('a7600000-0000-4000-8000-000000000006', 'manager');
select tests.new_user('a7600000-0000-4000-8000-000000000007', 'manager');
select tests.new_user('a7600000-0000-4000-8000-000000000008', 'manager');
select tests.new_user('a7600000-0000-4000-8000-000000000009', 'shipper');

insert into public.companies (id, type, legal_name, rfc, status) values
  ('c7600000-0000-4000-8000-000000000001', 'shipper', 'Envíos Uno SA de CV', 'EUN050505GH5', 'approved'),
  ('c7600000-0000-4000-8000-000000000002', 'carrier', 'Fletes F SA de CV', 'FFF040404CD1', 'approved'),
  ('c7600000-0000-4000-8000-000000000003', 'carrier', 'Fletes G SA de CV', 'FGG040404CD2', 'approved');
update public.profiles set company_id = 'c7600000-0000-4000-8000-000000000001'
where id = 'a7600000-0000-4000-8000-000000000001';
update public.profiles set company_id = 'c7600000-0000-4000-8000-000000000002'
where id in ('a7600000-0000-4000-8000-000000000002', 'a7600000-0000-4000-8000-000000000003');
update public.profiles set company_id = 'c7600000-0000-4000-8000-000000000003'
where id in ('a7600000-0000-4000-8000-000000000004', 'a7600000-0000-4000-8000-000000000005');

-- ---------------------------------------------------------------------------
-- A new carrier company starts with the internal unit
-- ---------------------------------------------------------------------------
select is(tests.units('c7600000-0000-4000-8000-000000000002'), 'Principal:true',
  'a new carrier company gets one unit, the internal one');
select is(
  (select count(*)::int from public.business_units where company_id = 'c7600000-0000-4000-8000-000000000001'),
  0, 'a client company gets none');
select has_index('public', 'business_units', 'business_units_company_default_key',
  'at most one internal unit per company (unique index)');

insert into tests.vals
select 'f_internal', id from public.business_units where company_id = 'c7600000-0000-4000-8000-000000000002';

-- The fleet, a negotiation and a trip of F, all without naming a unit.
insert into public.vehicles (id, company_id, kind, plate, unit_type, capacity_kg) values
  ('e7600000-0000-4000-8000-00000000000a', 'c7600000-0000-4000-8000-000000000002', 'rigid', 'TUA7601', 'dry_van', 30000);
insert into public.operators (id, company_id, full_name) values
  ('d7600000-0000-4000-8000-00000000000a', 'c7600000-0000-4000-8000-000000000002', 'Óscar A');

set local role authenticated;
select tests.login('a7600000-0000-4000-8000-000000000001');
insert into tests.vals select 'load1', public.create_load(tests.load_payload(1));
select pg_temp.publish_direct(tests.val('load1'));
insert into tests.vals select 'load2', public.create_load(tests.load_payload(2));
select pg_temp.publish_direct(tests.val('load2'));
select tests.login('a7600000-0000-4000-8000-000000000002');
select lives_ok(
  $$ insert into tests.vals select 'offer1', public.make_offer(tests.val('load1'), 1000000) $$,
  'D19-E2: the Gerente of a company with only the internal unit offers without a unit or a business unit');
select tests.login('a7600000-0000-4000-8000-000000000001');
insert into tests.vals select 'trip1', public.accept_offer(tests.val('offer1'));
reset role;

select is(
  (select count(*)::int from (
     select business_unit_id from public.vehicles where company_id = 'c7600000-0000-4000-8000-000000000002'
     union all select business_unit_id from public.operators where company_id = 'c7600000-0000-4000-8000-000000000002'
     union all select business_unit_id from public.negotiations where carrier_company_id = 'c7600000-0000-4000-8000-000000000002'
     union all select business_unit_id from public.trips where carrier_company_id = 'c7600000-0000-4000-8000-000000000002'
   ) x where x.business_unit_id = tests.val('f_internal')),
  4, 'the unit, the operator, the negotiation and the trip land in the internal unit');

-- ---------------------------------------------------------------------------
-- The internal unit opens nothing to a Coordinador
-- ---------------------------------------------------------------------------
select is(tests.sees('a7600000-0000-4000-8000-000000000003', 'select 1 from public.vehicles'), 0::bigint,
  'a Coordinador without units sees no unit of the internal unit');
select is(tests.sees('a7600000-0000-4000-8000-000000000003', 'select 1 from public.trips'), 0::bigint, 'nor its trips');
select is(tests.sees('a7600000-0000-4000-8000-000000000003', 'select 1 from public.negotiations'), 0::bigint,
  'nor its negotiations');
select is(tests.sees('a7600000-0000-4000-8000-000000000003', 'select 1 from public.operators'), 0::bigint,
  'nor its operators');
set local role authenticated;
select tests.login('a7600000-0000-4000-8000-000000000003');
select is(public.auth_business_unit_ids(), '{}'::uuid[], 'the Coordinador operates no business unit');
select throws_ok(
  $$ select public.make_offer(tests.val('load2'), 1000000) $$, '22023', 'business_unit_id is required',
  'and cannot offer: the internal unit is not theirs');
select throws_ok($$ select public.create_business_unit('Mía') $$, '42501', null,
  'nor register a business unit: that is the Gerente''s');
reset role;

-- ---------------------------------------------------------------------------
-- The first registered unit absorbs the internal one
-- ---------------------------------------------------------------------------
set local role authenticated;
select tests.login('a7600000-0000-4000-8000-000000000002');
select is(public.create_business_unit('  Norte '), tests.val('f_internal'),
  'the first unit the Gerente registers is the internal row itself');
reset role;
select is(tests.units('c7600000-0000-4000-8000-000000000002'), 'Norte:false',
  'it takes the new name and stops being internal: no internal unit is left');
select is(
  (select created_by from public.business_units where id = tests.val('f_internal')),
  'a7600000-0000-4000-8000-000000000002'::uuid, 'and it is the Gerente''s');
select is(
  (select count(*)::int from (
     select business_unit_id from public.vehicles where company_id = 'c7600000-0000-4000-8000-000000000002'
     union all select business_unit_id from public.operators where company_id = 'c7600000-0000-4000-8000-000000000002'
     union all select business_unit_id from public.negotiations where carrier_company_id = 'c7600000-0000-4000-8000-000000000002'
     union all select business_unit_id from public.trips where carrier_company_id = 'c7600000-0000-4000-8000-000000000002'
   ) x
   join public.business_units b on b.id = x.business_unit_id and b.name = 'Norte' and not b.is_default
     and b.archived_at is null),
  4, 'the unit, the operator, the negotiation and the trip are all in the new unit: none is left without one');
select is(tests.sees('a7600000-0000-4000-8000-000000000003', 'select 1 from public.vehicles')
          + tests.sees('a7600000-0000-4000-8000-000000000003', 'select 1 from public.trips')
          + tests.sees('a7600000-0000-4000-8000-000000000003', 'select 1 from public.negotiations'),
  0::bigint, 'the Coordinador without units still sees nothing after the absorption');
select is(tests.sees('a7600000-0000-4000-8000-000000000002', 'select 1 from public.vehicles')
          + tests.sees('a7600000-0000-4000-8000-000000000002', 'select 1 from public.trips'),
  2::bigint, 'and the Gerente still sees the unit and the trip');

set local role authenticated;
select tests.login('a7600000-0000-4000-8000-000000000002');
insert into tests.vals select 'f_sur', public.create_business_unit('Sur');
reset role;
select isnt(tests.val('f_sur'), tests.val('f_internal'), 'the second unit is a new row');
select is(tests.units('c7600000-0000-4000-8000-000000000002'), 'Norte:false,Sur:false', 'and the company has both');
select is(
  (select count(*)::int from public.vehicles
   where company_id = 'c7600000-0000-4000-8000-000000000002' and business_unit_id = tests.val('f_internal')),
  1, 'the second unit takes nothing from the first');

set local role authenticated;
select tests.login('a7600000-0000-4000-8000-000000000002');
select throws_ok(
  $$ select public.make_offer(tests.val('load2'), 1000000) $$, '22023', 'business_unit_id is required',
  'D19-E2: with several units and no unit proposed, the offer needs a unit (the apps ask for the truck)');
select lives_ok(
  $$ select public.make_offer(tests.val('load2'), 1000000, null, 'e7600000-0000-4000-8000-00000000000a') $$,
  'with the unit proposed, its business unit is the offer''s');
reset role;
select is(
  (select business_unit_id from public.negotiations where load_id = tests.val('load2')),
  tests.val('f_internal'), 'the negotiation is in the unit''s business unit');

-- ---------------------------------------------------------------------------
-- A coordinator runs only registered units
-- ---------------------------------------------------------------------------
insert into tests.vals
select 'g_internal', id from public.business_units where company_id = 'c7600000-0000-4000-8000-000000000003';
insert into public.vehicles (id, company_id, kind, plate, unit_type, capacity_kg) values
  ('e7600000-0000-4000-8000-00000000000b', 'c7600000-0000-4000-8000-000000000003', 'rigid', 'TUB7601', 'dry_van', 30000);
select is(tests.sees('a7600000-0000-4000-8000-000000000005', 'select 1 from public.vehicles'), 0::bigint,
  'the Coordinador of G sees nothing while G only has its internal unit');
set local role authenticated;
select tests.login('a7600000-0000-4000-8000-000000000004');
select lives_ok(
  $$ select public.set_coordinator_units('a7600000-0000-4000-8000-000000000005', array[tests.val('g_internal')]) $$,
  'the Gerente assigns the Coordinador to the unit by its id');
reset role;
select is(tests.units('c7600000-0000-4000-8000-000000000003'), 'Principal:false',
  'which turns it into a regular unit, listed in "Mi empresa" with its coordinator');
select is(tests.sees('a7600000-0000-4000-8000-000000000005', 'select 1 from public.vehicles'), 1::bigint,
  'only then does the Coordinador see its units: by the Gerente''s assignment, never by the internal unit');
select is(
  (select count(*)::int from public.business_unit_coordinators bc
   join public.business_units b on b.id = bc.business_unit_id
   where b.is_default),
  0, 'no internal unit has a coordinator, anywhere');

-- ---------------------------------------------------------------------------
-- The triggers keep an internal unit alone and unnamed
-- ---------------------------------------------------------------------------
insert into public.companies (id, type, legal_name, rfc, status) values
  ('c7600000-0000-4000-8000-000000000004', 'carrier', 'Fletes H SA de CV', 'FHH040404CD3', 'approved'),
  ('c7600000-0000-4000-8000-000000000005', 'carrier', 'Fletes I SA de CV', 'FII040404CD4', 'approved'),
  ('c7600000-0000-4000-8000-000000000006', 'carrier', 'Fletes J SA de CV', 'FJJ040404CD5', 'approved'),
  ('c7600000-0000-4000-8000-000000000007', 'carrier', 'Fletes K SA de CV', 'FKK040404CD6', 'approved'),
  ('c7600000-0000-4000-8000-000000000008', 'carrier', 'Fletes L SA de CV', 'FLL040404CD7', 'approved');

-- H: a second unit inserted without the RPC (the seed, the service role).
insert into public.business_units (company_id, name) values ('c7600000-0000-4000-8000-000000000004', 'Bajío');
select is(tests.units('c7600000-0000-4000-8000-000000000004'), 'Bajío:false,Principal:false',
  'a second active unit inserted directly leaves no internal unit: "Principal" becomes a regular one');
select throws_ok(
  $$ update public.business_units set is_default = true
     where company_id = 'c7600000-0000-4000-8000-000000000004' and name = 'Principal' $$,
  '55000', 'only a business unit that is alone and has no coordinators can be internal',
  'a unit with company cannot be made internal');
select throws_ok(
  $$ update public.business_units set is_default = true where id = tests.val('g_internal') $$,
  '55000', null, 'nor a unit a coordinator runs');
insert into public.business_units (company_id, name, is_default)
values ('c7600000-0000-4000-8000-000000000004', 'Falsa interna', true);
select is(
  (select is_default from public.business_units
   where company_id = 'c7600000-0000-4000-8000-000000000004' and name = 'Falsa interna'),
  false, 'a unit inserted as internal into a company that has units is stored as a regular one');

-- I: renamed with the RPC by its Gerente.
update public.profiles set company_id = 'c7600000-0000-4000-8000-000000000005'
where id = 'a7600000-0000-4000-8000-000000000006';
set local role authenticated;
select tests.login('a7600000-0000-4000-8000-000000000006');
select lives_ok(
  $$ select public.rename_business_unit(
       (select id from public.business_units where company_id = 'c7600000-0000-4000-8000-000000000005'), 'Refrigerados') $$,
  'the Gerente renames the internal unit by its id');
reset role;
select is(tests.units('c7600000-0000-4000-8000-000000000005'), 'Refrigerados:false',
  'a unit somebody named is theirs: it stops being internal');
update public.profiles set company_id = null where id = 'a7600000-0000-4000-8000-000000000006';

-- ---------------------------------------------------------------------------
-- The backfill of the migration (business_units_mark_internal)
-- ---------------------------------------------------------------------------
select ok(
  not has_function_privilege('authenticated', 'public.business_units_mark_internal()', 'execute')
  and not has_function_privilege('service_role', 'public.business_units_mark_internal()', 'execute')
  and not has_function_privilege('anon', 'public.business_units_mark_internal()', 'execute'),
  'no API role can run the backfill');

-- The state before T1: every "Principal" is a regular unit.
--   J: "Principal" alone, with a unit and an operator      → internal.
--   K: "Principal" alone, run by a coordinator              → stays.
--   L: "Principal" and an archived unit (the company registered one once) → stays.
--   H: "Principal" and other units                          → stays.
--   I: renamed ("Refrigerados")                             → stays.
update public.business_units set is_default = false
where company_id in ('c7600000-0000-4000-8000-000000000006', 'c7600000-0000-4000-8000-000000000007',
                     'c7600000-0000-4000-8000-000000000008');
insert into public.vehicles (id, company_id, kind, plate, unit_type, capacity_kg) values
  ('e7600000-0000-4000-8000-00000000000c', 'c7600000-0000-4000-8000-000000000006', 'rigid', 'TUC7601', 'dry_van', 30000);
insert into public.operators (id, company_id, full_name) values
  ('d7600000-0000-4000-8000-00000000000c', 'c7600000-0000-4000-8000-000000000006', 'Carla C');
update public.profiles set company_id = 'c7600000-0000-4000-8000-000000000007'
where id = 'a7600000-0000-4000-8000-000000000003';
insert into public.business_unit_coordinators (business_unit_id, company_id, profile_id)
select b.id, b.company_id, 'a7600000-0000-4000-8000-000000000003'
from public.business_units b where b.company_id = 'c7600000-0000-4000-8000-000000000007';
insert into public.business_units (company_id, name, archived_at)
values ('c7600000-0000-4000-8000-000000000008', 'Vieja', now());

create table tests.before as
select 'vehicles' as t, id, business_unit_id from public.vehicles
union all select 'operators', id, business_unit_id from public.operators
union all select 'negotiations', id, business_unit_id from public.negotiations
union all select 'trips', id, business_unit_id from public.trips;
create table tests.units_before as
select id, company_id, name, archived_at, is_default from public.business_units;

select is(public.business_units_mark_internal(), 1, 'the backfill marks exactly one unit of the fixtures: J''s');
select is(tests.units('c7600000-0000-4000-8000-000000000006'), 'Principal:true',
  'a "Principal" nobody renamed, alone and without coordinators becomes internal');
select is(tests.units('c7600000-0000-4000-8000-000000000007'), 'Principal:false',
  'a "Principal" a coordinator runs stays a regular unit: the Coordinador keeps exactly what they had');
select is(tests.sees('a7600000-0000-4000-8000-000000000003', 'select 1 from public.business_unit_coordinators'), 1::bigint,
  'and still runs it');
select is(tests.units('c7600000-0000-4000-8000-000000000008'), 'Principal:false',
  'a "Principal" of a company that registered another unit once (now archived) stays');
select is(tests.units('c7600000-0000-4000-8000-000000000004'), 'Bajío:false,Falsa interna:false,Principal:false',
  'a "Principal" with other units stays');
select is(tests.units('c7600000-0000-4000-8000-000000000005'), 'Refrigerados:false', 'a renamed unit stays');
select is_empty(
  $$ select t, id from (
       select 'vehicles' as t, id, business_unit_id from public.vehicles
       union all select 'operators', id, business_unit_id from public.operators
       union all select 'negotiations', id, business_unit_id from public.negotiations
       union all select 'trips', id, business_unit_id from public.trips
     ) now_
     full join tests.before b using (t, id)
     where now_.business_unit_id is distinct from b.business_unit_id $$,
  'no unit, operator, negotiation or trip changes its business unit, in any company');
select is_empty(
  $$ select u.id from public.business_units u
     full join tests.units_before b using (id)
     where (u.company_id, u.name, u.archived_at) is distinct from (b.company_id, b.name, b.archived_at) $$,
  'no business unit is created, deleted, renamed or archived: only is_default changes');
select is(public.business_units_mark_internal(), 0, 'running it again changes nothing');
select is_empty(
  $$ select c.id from public.companies c
     where c.type = 'carrier'
       and not exists (select 1 from public.business_units b where b.company_id = c.id and b.archived_at is null) $$,
  'every carrier company has an active business unit');
select is_empty(
  $$ select b.company_id from public.business_units b
     where b.is_default and b.archived_at is null
       and exists (select 1 from public.business_units o
                   where o.company_id = b.company_id and o.id <> b.id and o.archived_at is null) $$,
  'no internal unit shares its company with another active unit');

-- ---------------------------------------------------------------------------
-- register_company with the company's business units
-- ---------------------------------------------------------------------------
set local role authenticated;
select tests.login('a7600000-0000-4000-8000-000000000006');
select throws_ok(
  $$ select public.register_company(tests.company_payload('carrier', 'RUA040404CD5', '["Norte", " norte "]')) $$,
  '22023', 'business unit names must be different', 'two units with the same name (case and spaces aside) are refused');
select throws_ok(
  $$ select public.register_company(tests.company_payload('carrier', 'RUA040404CD5', '["Norte", "  "]')) $$,
  '22023', 'business unit name must be 1 to 80 characters', 'an empty name is refused');
select throws_ok(
  $$ select public.register_company(tests.company_payload('carrier', 'RUA040404CD5', '["Norte", 7]')) $$,
  '22023', 'business unit name must be 1 to 80 characters', 'a name is a text');
select throws_ok(
  $$ select public.register_company(tests.company_payload('carrier', 'RUA040404CD5', '"Norte"')) $$,
  '22023', 'businessUnits must be a list of names', 'the units come as a list');
select throws_ok(
  $$ select public.register_company(tests.company_payload('carrier', 'RUA040404CD5',
       (select jsonb_agg('Unidad ' || n) from generate_series(1, 11) n))) $$,
  '22023', 'at most 10 business units can be registered at once', 'at most ten at once');
reset role;
select is(
  (select count(*)::int from public.companies where rfc = 'RUA040404CD5'), 0,
  'a refused list registers nothing');

set local role authenticated;
select tests.login('a7600000-0000-4000-8000-000000000006');
insert into tests.vals
select 'r_carrier', public.register_company(tests.company_payload('carrier', 'RUA040404CD5', '["Norte", " Bajío "]'));
reset role;
select is(tests.units(tests.val('r_carrier')), 'Bajío:false,Norte:false',
  'the Gerente registers the company with its two units, trimmed, and no internal unit is left');
select is(
  (select count(*)::int from public.business_units where company_id = tests.val('r_carrier')), 2,
  'exactly two rows: the first one absorbed the internal unit');

set local role authenticated;
select tests.login('a7600000-0000-4000-8000-000000000007');
insert into tests.vals
select 'r_owner', public.register_company(tests.company_payload('owner_operator', 'RUB040404CD6', '["Mi camión"]'));
reset role;
select is(tests.units(tests.val('r_owner')), 'Mi camión:false', 'a hombre-camión registers his unit too');
select is(
  (select b.name from public.operators o join public.business_units b on b.id = o.business_unit_id
   where o.company_id = tests.val('r_owner') and o.profile_id = 'a7600000-0000-4000-8000-000000000007'),
  'Mi camión', 'and his operator row is in it');

set local role authenticated;
select tests.login('a7600000-0000-4000-8000-000000000008');
insert into tests.vals
select 'r_plain', public.register_company(tests.company_payload('owner_operator', 'RUC040404CD7', '[]'));
reset role;
select is(tests.units(tests.val('r_plain')), 'Principal:true',
  'without units (or with an empty list) the company keeps the internal unit');
select is(
  (select b.is_default from public.operators o join public.business_units b on b.id = o.business_unit_id
   where o.company_id = tests.val('r_plain')),
  true, 'where the hombre-camión''s operator row goes');

set local role authenticated;
select tests.login('a7600000-0000-4000-8000-000000000009');
select throws_ok(
  $$ select public.register_company(tests.company_payload('shipper', 'RUD040404CD8', '["Norte"]')) $$,
  '22023', 'only carrier companies have business units', 'a client company cannot register business units');
select lives_ok(
  $$ select public.register_company(tests.company_payload('shipper', 'RUD040404CD8', '[]')) $$,
  'an empty list is fine for a client');
reset role;
select is(
  (select count(*)::int from public.business_units b join public.companies c on c.id = b.company_id
   where c.rfc = 'RUD040404CD8'),
  0, 'and the client company has no business unit');

select * from finish();
rollback;
