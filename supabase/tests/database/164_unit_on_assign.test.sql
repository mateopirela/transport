-- Y4 · The unit of a contracted trip matches what the load asked for:
--   * assign_trip refuses a unit known not to match, whoever calls it, and says
--     what conflicts; what is not recorded does not exclude; a tractor counts
--     with its trailers; a load that asks for no truck takes any;
--   * the unit the trip has and the one of the accepted offer are not judged
--     again, and a trip that set off goes on;
--   * load_unit_conflicts is the other side of the rule of the offers;
--   * carrier_trip_refused_units tells the form the same, only to whoever
--     could assign the trip and only about the units they could name.
-- Helpers of 142_offer_unit_rule; documents of 97_route_for_every_trip.
begin;
create extension if not exists pgtap with schema extensions;

select plan(74);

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

create schema tests;
grant usage on schema tests to authenticated, anon;

create function tests.id(p_n integer)
returns uuid
language sql
immutable
as $$ select ('a1640000-0000-4000-8000-' || lpad(p_n::text, 12, '0'))::uuid $$;

create function tests.cid(p_n integer)
returns uuid
language sql
immutable
as $$ select ('c1640000-0000-4000-8000-' || lpad(p_n::text, 12, '0'))::uuid $$;

create function tests.new_user(p_n integer, p_role text)
returns void
language sql
as $$
  insert into auth.users (id, aud, role, email, email_confirmed_at, raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
  values (tests.id(p_n), 'authenticated', 'authenticated', 'y4-' || p_n || '@y4.test', now(),
          case when p_role = 'operator' then '{"provisioned_by": "redeem-invitation"}'::jsonb end,
          jsonb_build_object('role', p_role, 'phone', '+525500000000', 'full_name', 'Prueba ' || p_n), now(), now());
$$;

create function tests.run(p_n integer, p_sql text, p_aal text default 'aal2')
returns text
language plpgsql
as $$
declare
  v text;
begin
  perform set_config('request.jwt.claims',
    jsonb_build_object('sub', tests.id(p_n), 'role', 'authenticated', 'aal', p_aal)::text, true);
  execute 'set local role authenticated';
  execute p_sql into v;
  execute 'reset role';
  return v;
exception
  when others then
    execute 'reset role';
    raise;
end;
$$;

-- A load of the client S (company 6), published directly as before N-D4, from Monterrey to Saltillo that
-- asks for a T3-S2 with one 53 ft dry van, with p_changes over it.
create function tests.new_load(p_id uuid, p_changes jsonb default '{}', p_status text default 'published')
returns uuid
language plpgsql
as $$
declare
  l public.loads;
begin
  l := jsonb_populate_record(null::public.loads, jsonb_build_object(
    'id', p_id, 'shipper_company_id', tests.cid(6), 'status', p_status, 'brokered', false,
    'origin_address', 'Av. Constitución 100', 'origin_city', 'Monterrey', 'origin_state', 'Nuevo León',
    'origin_lat', 25.6866, 'origin_lng', -100.3161,
    'destination_address', 'Blvd. V. Carranza 200', 'destination_city', 'Saltillo', 'destination_state', 'Coahuila',
    'destination_lat', 25.4383, 'destination_lng', -100.9737,
    'pickup_window_start', now() + interval '3 days', 'pickup_window_end', now() + interval '3 days 4 hours',
    'delivery_window_start', now() + interval '4 days', 'delivery_window_end', now() + interval '4 days 6 hours',
    'cargo_type', 'palletized', 'description', 'Tarimas Y4', 'weight_kg', 20000, 'unit_type', 'dry_van',
    'truck_type', 'fifth_wheel', 'body_type', 'dry_van', 'body_length_ft', 53, 'double_trailer', false,
    'axle_configuration', 'T3-S2', 'proposed_price_cents', 1100000, 'created_by', tests.id(6)
  ) || p_changes);
  insert into public.loads (id, shipper_company_id, status, published_at, brokered,
    origin_address, origin_city, origin_state, origin_lat, origin_lng,
    destination_address, destination_city, destination_state, destination_lat, destination_lng,
    pickup_window_start, pickup_window_end, delivery_window_start, delivery_window_end,
    cargo_type, description, weight_kg, volume_m3, unit_type, truck_type, body_type, body_length_ft, double_trailer,
    axle_configuration, special_requirements, proposed_price_cents, created_by)
  values (l.id, l.shipper_company_id, l.status, case when l.status <> 'draft' then now() end, l.brokered,
    l.origin_address, l.origin_city, l.origin_state, l.origin_lat, l.origin_lng,
    l.destination_address, l.destination_city, l.destination_state, l.destination_lat, l.destination_lng,
    l.pickup_window_start, l.pickup_window_end, l.delivery_window_start, l.delivery_window_end,
    l.cargo_type, l.description, l.weight_kg, l.volume_m3, l.unit_type, l.truck_type, l.body_type, l.body_length_ft,
    l.double_trailer, l.axle_configuration, coalesce(l.special_requirements, '{}'), l.proposed_price_cents, l.created_by);
  return l.id;
end;
$$;

create sequence tests.plate;

-- A dry van trailer of 53 ft and 30 t recorded as T3-S2, with p_changes over it.
create function tests.new_unit(p_id uuid, p_company uuid, p_changes jsonb default '{}')
returns uuid
language plpgsql
as $$
declare
  v public.vehicles;
begin
  v := jsonb_populate_record(null::public.vehicles, jsonb_build_object(
    'kind', 'trailer', 'truck_type', 'fifth_wheel', 'body_type', 'dry_van', 'body_length_ft', 53,
    'capacity_kg', 30000, 'axle_configuration', 'T3-S2') || p_changes);
  insert into public.vehicles (id, company_id, business_unit_id, kind, plate, truck_type, body_type, unit_type, body_length_ft, capacity_kg,
    capacity_m3, axle_configuration, double_trailer, axle_count, tare_kg, max_gross_kg, archived_at)
  values (p_id, p_company, (select b.id from public.business_units b where b.company_id = p_company and b.id <> tests.cid(99)),
    v.kind, 'YB' || lpad(nextval('tests.plate')::text, 5, '0'), v.truck_type, v.body_type,
    v.unit_type, v.body_length_ft, v.capacity_kg, v.capacity_m3, v.axle_configuration, v.double_trailer, v.axle_count,
    v.tare_kg, v.max_gross_kg, v.archived_at);
  return p_id;
end;
$$;

-- What load_unit_conflicts says of the unit p_unit, first of p_units of a
-- company of its own, for a load with p_load over it: 'fits', or what
-- conflicts. 'DIFFERS' when unit_may_take_load, the rule of the offers, does
-- not agree.
create function tests.conflicts(p_load jsonb, variadic p_units jsonb[])
returns text
language plpgsql
as $$
declare
  v_first uuid := gen_random_uuid();
  v_load uuid := gen_random_uuid();
  v text;
begin
  begin
    perform tests.new_load(v_load, p_load, 'draft');
    for i in 1 .. cardinality(p_units) loop
      perform tests.new_unit(case when i = 1 then v_first else gen_random_uuid() end, tests.cid(500), p_units[i]);
    end loop;
    select coalesce((select 'no: ' || array_to_string(c.conflicts, ',')
                     from public.load_unit_conflicts(v_load, tests.cid(500)) c where c.vehicle_id = v_first), 'fits') into v;
    if (v = 'fits') <> public.unit_may_take_load(v_load, tests.cid(500), v_first) then
      v := 'DIFFERS';
    end if;
    -- Undoes the load and the units.
    raise exception 'undo' using errcode = 'P0999';
  exception
    when sqlstate 'P0999' then null;
  end;
  return v;
end;
$$;

-- ---------------------------------------------------------------------------
-- Fixtures: 6 S client · 7 T client · 8 Z admin · 10 A carrier, with a unit
-- that fits, one of each kind that does not and one without data · 11 B
-- carrier · 15 coordinator of the business unit "Otra" of A · 16 and 17
-- operators of A · 1 P principal of Logística.
-- ---------------------------------------------------------------------------
select tests.new_user(n, r) from (values
  (1, 'shipper'), (6, 'shipper'), (7, 'shipper'), (8, 'shipper'), (10, 'manager'), (11, 'manager'), (15, 'coordinator'),
  (16, 'operator'), (17, 'operator')) u (n, r);
update public.profiles set role = 'logistics', role_before_logistics = 'shipper' where id = tests.id(1);
update public.profiles set role = 'admin' where id = tests.id(8);
insert into public.companies (id, type, legal_name, rfc, status) values
  (tests.cid(6), 'shipper', 'Envíos Y4 SA de CV', 'EWT050505GK5', 'approved'),
  (tests.cid(7), 'shipper', 'Otros Envíos Y4 SA de CV', 'EWT050505GK6', 'approved'),
  (tests.cid(10), 'carrier', 'Fletes Y4 A SA de CV', 'FAT040404CK1', 'approved'),
  (tests.cid(11), 'carrier', 'Fletes Y4 B SA de CV', 'FBT040404CK2', 'approved'),
  (tests.cid(500), 'carrier', 'Fletes Y4 X SA de CV', 'FXT040404CK3', 'approved');
update public.profiles set company_id = tests.cid(n) from (values (6), (7), (10), (11)) x (n) where id = tests.id(n);
insert into public.business_units (id, company_id, name) values (tests.cid(99), tests.cid(10), 'Otra');
update public.profiles set company_id = tests.cid(10) where id in (tests.id(15), tests.id(16), tests.id(17));
insert into public.business_unit_coordinators (business_unit_id, company_id, profile_id)
values (tests.cid(99), tests.cid(10), tests.id(15));
insert into public.operators (id, company_id, business_unit_id, profile_id, full_name, phone, license_type)
select tests.cid(n), tests.cid(10), (select b.id from public.business_units b where b.company_id = tests.cid(10) and b.id <> tests.cid(99)),
       tests.id(n), 'Operador ' || n, '+525500000000', 'E'
from (values (16), (17)) x (n);

select tests.new_unit(tests.cid(110), tests.cid(10));
select tests.new_unit(tests.cid(111), tests.cid(10), '{"body_type": "flatbed"}');
select tests.new_unit(tests.cid(112), tests.cid(10), '{"body_length_ft": null, "axle_configuration": null}');
select tests.new_unit(tests.cid(113), tests.cid(10), '{"kind": "tractor", "body_type": null, "body_length_ft": null, "capacity_kg": null}');
select tests.new_unit(tests.cid(114), tests.cid(10), '{"kind": "tractor", "body_type": null, "body_length_ft": null, "capacity_kg": null,
  "axle_configuration": "T3-S2-R4"}');
select tests.new_unit(tests.cid(115), tests.cid(10), '{"kind": "rigid", "truck_type": "torton", "axle_configuration": null}');
select tests.new_unit(tests.cid(116), tests.cid(10), '{"body_length_ft": 48, "capacity_kg": 15000}');
-- In the business unit of the coordinator: one that fits and one that does not.
select tests.new_unit(tests.cid(118), tests.cid(10));
select tests.new_unit(tests.cid(119), tests.cid(10), '{"body_type": "tanker"}');
update public.vehicles set business_unit_id = tests.cid(99) where id in (tests.cid(118), tests.cid(119));
select tests.new_unit(tests.cid(120), tests.cid(11));
select tests.new_unit(tests.cid(121), tests.cid(11), '{"body_type": "flatbed"}');

-- 201 to 206: the full request. 202: a load from before N2, which asks for no truck.
select tests.new_load(tests.cid(n)) from (values (201), (203), (204), (205), (206)) x (n);
select tests.new_load(tests.cid(202), '{"truck_type": null, "body_type": null, "body_length_ft": null, "double_trailer": null,
  "axle_configuration": null}');

-- The trip of a load: the carrier offers with p_vehicle, or none, and S accepts.
create function tests.contract(p_load integer, p_vehicle integer default null)
returns void
language plpgsql
as $$
declare
  v_offer text;
begin
  v_offer := tests.run(10, format('select public.make_offer(%L, 1000000, null, %L, %L)', tests.cid(p_load), tests.cid(p_vehicle),
    (select b.id from public.business_units b where b.company_id = tests.cid(10) and b.id <> tests.cid(99))));
  perform tests.run(6, format('select public.accept_offer(%L)', v_offer));
end;
$$;
create function tests.trip(p_load integer)
returns uuid
language sql
as $$ select id from public.trips where load_id = tests.cid(p_load) $$;
create function tests.assign(p_n integer, p_load integer, p_vehicle integer, p_operator integer default 16)
returns text
language sql
as $$ select tests.run(p_n, format('select public.assign_trip(%L, %L, %L)', tests.trip(p_load), tests.cid(p_vehicle), tests.cid(p_operator))) $$;
create function tests.unit_of(p_load integer)
returns text
language sql
as $$ select right(vehicle_id::text, 3) || ' ' || right(operator_id::text, 2) from public.trips where load_id = tests.cid(p_load) $$;
create function tests.refused(p_n integer, p_load integer)
returns text
language sql
as $$ select tests.run(p_n, format('select string_agg(right(r.vehicle_id::text, 3), '','' order by r.vehicle_id) from public.carrier_trip_refused_units(%L) r',
  tests.trip(p_load))) $$;

-- ---------------------------------------------------------------------------
-- What conflicts, one requirement at a time
-- ---------------------------------------------------------------------------
select is(tests.conflicts(l, variadic u), expected, label)
from (values
  ('{}'::jsonb, array['{}'::jsonb], 'fits', 'the same unit'),
  ('{}', array['{"kind": "rigid", "truck_type": "torton", "axle_configuration": null}'::jsonb], 'no: truck_type', 'another kind of truck'),
  ('{"truck_type": "torton", "unit_type": "torton", "body_length_ft": 24, "double_trailer": null, "axle_configuration": null}',
   array['{"kind": "rigid", "truck_type": "rabon", "axle_configuration": null}'::jsonb], 'no: truck_type', 'a rabon for a torton'),
  ('{}', array['{"body_type": "flatbed"}'::jsonb], 'no: body', 'another body'),
  ('{}', array['{"body_length_ft": 48}'::jsonb], 'no: length', 'a shorter box'),
  ('{"body_length_ft": 48}', array['{}'::jsonb], 'fits', 'a longer one'),
  ('{}', array['{"axle_configuration": "T3-S2-R4"}'::jsonb], 'no: double_trailer', 'a full for a single trailer'),
  ('{}', array['{"axle_configuration": "T2-S1"}'::jsonb], 'no: axles', 'fewer axles'),
  ('{}', array['{"axle_configuration": "T3-S3"}'::jsonb], 'fits', 'one axle more'),
  ('{}', array['{"capacity_kg": 19999}'::jsonb], 'no: weight', 'less capacity than the weight'),
  ('{}', array['{"max_gross_kg": 34000, "tare_kg": 15000}'::jsonb], 'no: weight', 'a gross weight that leaves less'),
  ('{"volume_m3": 90}', array['{"capacity_m3": 80}'::jsonb], 'no: volume', 'less volume'),
  ('{}', array['{"body_type": "flatbed", "body_length_ft": 40, "capacity_kg": 100}'::jsonb], 'no: body,length,weight', 'everything that conflicts'),
  ('{"volume_m3": 90}', array['{"body_length_ft": null, "axle_configuration": null}'::jsonb], 'fits', 'what is not recorded is no conflict'),
  ('{"truck_type": null, "body_type": null, "body_length_ft": null, "double_trailer": null, "axle_configuration": null}',
   array['{"body_type": "flatbed", "capacity_kg": 1}'::jsonb], 'fits', 'a load that asks for no truck takes any'),
  -- Tractor and trailer: the combination that comes closest.
  ('{}', array['{"kind": "tractor", "body_type": null, "body_length_ft": null, "capacity_kg": null}'::jsonb, '{}'], 'fits', 'a tractor with a trailer that fits'),
  ('{}', array['{"kind": "tractor", "body_type": null, "body_length_ft": null, "capacity_kg": null}'::jsonb,
               '{"body_type": "flatbed", "body_length_ft": 40}', '{"body_length_ft": 48}'], 'no: length', 'a tractor whose trailers all fall short: the closest one'),
  ('{}', array['{"kind": "tractor", "body_type": null, "body_length_ft": null, "capacity_kg": null}'::jsonb], 'fits', 'a tractor without any trailer recorded'),
  ('{}', array['{"kind": "tractor", "body_type": null, "body_length_ft": null, "capacity_kg": null, "axle_configuration": "T3-S2-R4"}'::jsonb, '{}'],
   'no: ', 'a tractor for two trailers in a company with one of a single: nothing to name')
) x (l, u, expected, label);

-- ---------------------------------------------------------------------------
-- Assigning
-- ---------------------------------------------------------------------------
select tests.contract(201);
select tests.contract(202);
select tests.contract(203, 110);
select is(tests.refused(10, 201), '111,114,115,116,119', 'the manager reads which units the trip does not take');
select is(tests.run(10, format('select string_agg(array_to_string(r.conflicts, '',''), '' / '' order by r.vehicle_id)
    from public.carrier_trip_refused_units(%L) r where r.vehicle_id in (%L, %L)', tests.trip(201), tests.cid(111), tests.cid(116))),
  'body / length,weight', 'and why');
select throws_ok(format('select tests.assign(10, 201, %s)', u), '22023', 'vehicle not found: it does not match the load (' || c || ')', label)
from (values (111, 'body', 'another body is refused'), (116, 'length, weight', 'a shorter one with less capacity is refused'),
             (115, 'truck_type', 'another kind of truck is refused')) x (u, c, label);
select throws_ok($$ select tests.assign(10, 201, 114) $$, '22023', null, 'a tractor for two trailers is refused');
select throws_ok($$ select tests.assign(8, 201, 111) $$, '22023', 'vehicle not found: it does not match the load (body)', 'also to the platform admin');
select is((select status::text from public.trips where id = tests.trip(201)), 'pending_assignment', 'and the trip still waits');
select throws_ok($$ select tests.assign(10, 201, 121) $$, '22023', 'vehicle not found', 'a unit of another company says nothing about whether it matches');
select throws_ok($$ select tests.assign(11, 201, 121) $$, '42501', 'trip not found', 'another company does not reach the trip');
select throws_ok($$ select tests.assign(15, 201, 119) $$, '42501', 'trip not found', 'nor a coordinator of another business unit');
select lives_ok($$ select tests.assign(10, 201, 112) $$, 'a unit without data is assigned');
select lives_ok($$ select tests.assign(10, 202, 111, 17) $$, 'a load that asked for no truck takes any unit');
select is(tests.refused(10, 202), null, 'and its list is empty');

-- ---------------------------------------------------------------------------
-- Changing it
-- ---------------------------------------------------------------------------
select throws_ok($$ select tests.assign(10, 201, 111) $$, '22023', 'vehicle not found: it does not match the load (body)', 'a change is refused too');
select is(tests.unit_of(201), '112 16', 'and the trip keeps its unit and its operator');
select lives_ok($$ select tests.assign(10, 201, 113) $$, 'a tractor with a trailer that matches is taken');
select lives_ok($$ select tests.assign(10, 201, 110) $$, 'and so is the unit that matches');
-- Its data is corrected once assigned: the trip keeps it.
update public.vehicles set body_type = 'flatbed' where id = tests.cid(110);
select is(tests.refused(10, 201), '111,114,115,116,119', 'the unit the trip has is not judged again');
select lives_ok($$ select tests.assign(10, 201, 110, 17) $$, 'so its operator can change');
select is(tests.unit_of(201), '110 17', 'with the same unit');
select lives_ok($$ select tests.assign(10, 201, 112, 17) $$, 'once it is changed');
select throws_ok($$ select tests.assign(10, 201, 110, 17) $$, '22023', 'vehicle not found: it does not match the load (body)', 'it does not come back');

-- The unit of the accepted offer is the one contracted (N-D34).
select is(tests.refused(10, 203), '111,114,115,116,119', 'the one of the accepted offer is not refused');
select lives_ok($$ select tests.assign(10, 203, 110) $$, 'the carrier assigns the unit that was contracted');
select lives_ok($$ select tests.assign(10, 203, 112) $$, 'changes it for another');
select lives_ok($$ select tests.assign(10, 203, 110) $$, 'and goes back to it');
-- The admin contracts a unit that does not match (manual contracting).
select lives_ok($$ select tests.run(8, format('select public.admin_create_offer(%L, %L, 900000, null, %L, true)', tests.cid(204), tests.cid(10),
  tests.cid(116))) $$, 'the admin contracts naming a unit that does not match');
select throws_ok($$ select tests.assign(10, 204, 111) $$, '22023', null, 'another one that does not is refused');
select lives_ok($$ select tests.assign(10, 204, 116) $$, 'the one contracted is assigned');

-- ---------------------------------------------------------------------------
-- A coordinator: the units of the business unit of the trip
-- ---------------------------------------------------------------------------
select is(tests.refused(15, 201), null, 'nothing of a trip of another business unit');
-- The manager moves the trip with a unit of the coordinator.
select lives_ok($$ select tests.assign(10, 201, 118) $$, 'the trip goes to the business unit of the unit');
select is(tests.refused(15, 201), '119', 'the coordinator reads only about the units they could name');
select is(tests.refused(10, 201), '110,111,114,115,116,119', 'the manager about all of them');
select is(tests.refused(n, 201), null, label)
from (values (11, 'another carrier reads none'), (6, 'nor the client'), (7, 'nor another client'), (16, 'nor the operator'),
             (1, 'nor Logística'), (8, 'nor the admin')) x (n, label);

-- ---------------------------------------------------------------------------
-- A trip that set off
-- ---------------------------------------------------------------------------
update public.trips set status = 'in_transit' where id = tests.trip(204);
select is(tests.refused(10, 204), null, 'a trip on the road has nothing to choose');
select throws_ok($$ select tests.assign(10, 204, 110) $$, '55000', 'cannot assign a trip in status in_transit', 'nor takes another unit');
select is(tests.unit_of(204), '116 16', 'and goes on with its own');
select throws_ok($$ select tests.run(10, format('update public.trips set vehicle_id = %L where id = %L returning 1', tests.cid(111), tests.trip(201))) $$,
  '42501', null, 'nobody writes the unit of a trip without assign_trip');

-- ---------------------------------------------------------------------------
-- Grants
-- ---------------------------------------------------------------------------
select ok(not has_function_privilege('anon', 'public.carrier_trip_refused_units(uuid)', 'execute'), 'anon does not run it');
select ok(not has_function_privilege(r, f, 'execute'), f || ' is internal for ' || r)
from (values ('anon'), ('authenticated'), ('service_role')) a (r),
     (values ('public.load_unit_comparison(uuid, uuid, boolean, boolean)'), ('public.load_unit_conflicts(uuid, uuid)'),
             ('public.trip_refused_units(uuid)')) b (f);
select is((select count(*)::integer from pg_proc p join pg_namespace n on n.oid = p.pronamespace
           where n.nspname = 'public' and p.prosrc ~ 'update public\.trips[^;]*vehicle_id = '), 1, 'assign_trip is the only one that writes the unit of a trip');

select * from finish();
rollback;
