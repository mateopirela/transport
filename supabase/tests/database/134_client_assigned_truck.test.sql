-- N5 · The truck assigned to a client's trip (client_assigned_truck):
--   * the facts it returns, and no other column;
--   * who: the company of the load, by the permissions of N8; another client,
--     the carriers, Logística, the admin and anon get nothing;
--   * no row before the assignment; nulls for a unit from before N1;
--   * the client still reads no row of vehicles nor operators.
begin;
create extension if not exists pgtap with schema extensions;

select plan(24);

create schema tests;
grant usage on schema tests to authenticated, anon;

create function tests.id(p_n integer)
returns uuid
language sql
immutable
as $$ select ('aa340000-0000-4000-8000-' || lpad(p_n::text, 12, '0'))::uuid $$;

-- Runs p_sql as user p_n (role authenticated) and returns its first value.
create function tests.run(p_n integer, p_sql text)
returns text
language plpgsql
as $$
declare
  v text;
begin
  perform set_config('request.jwt.claims',
    jsonb_build_object('sub', tests.id(p_n), 'role', 'authenticated', 'aal', 'aal2')::text, true);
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

create table tests.vals (name text primary key, id uuid);
grant select on tests.vals to authenticated;
create function tests.val(p_name text)
returns uuid
language sql
stable
as $$ select id from tests.vals where name = p_name $$;

-- The truck of the trip as user p_n reads it: the whole row as JSON, or null.
create function tests.truck(p_n integer)
returns jsonb
language sql
as $$ select tests.run(p_n, 'select to_jsonb(x) from public.client_assigned_truck(tests.val(''trip'')) x')::jsonb $$;

-- 1 main administrator of the client · 2 employee with trips.view · 3 with
-- trips.manage · 4 with loads.view only · 5 to deactivate · 6 another client ·
-- 7 the Gerente of the carrier · 8 admin · 9 Logística · 10 another carrier
insert into auth.users (id, aud, role, email, email_confirmed_at, raw_user_meta_data, created_at, updated_at)
select tests.id(n), 'authenticated', 'authenticated', 'n5-' || n || '@n5.test', now(),
       jsonb_build_object('role', case when n in (7, 10) then 'manager' else 'shipper' end,
                          'phone', '+525500000000', 'full_name', 'Prueba ' || n), now(), now()
from generate_series(1, 10) n;
update public.profiles set role = 'logistics', role_before_logistics = 'shipper' where id = tests.id(9);
update public.profiles set role = 'admin' where id = tests.id(8);

insert into public.companies (id, type, legal_name, rfc, status) values
  ('ca340000-0000-4000-8000-000000000001', 'shipper', 'Envíos N5 SA de CV', 'EWD050505GH5', 'approved'),
  ('ca340000-0000-4000-8000-000000000006', 'shipper', 'Otros Envíos N5 SA de CV', 'OEN050505GH9', 'approved'),
  ('ca340000-0000-4000-8000-000000000007', 'carrier', 'Fletes N5 SA de CV', 'FWD040404CD4', 'approved'),
  ('ca340000-0000-4000-8000-000000000010', 'carrier', 'Otros Fletes N5 SA de CV', 'OFN040404CD8', 'approved');
update public.profiles p set company_id = ('ca340000-0000-4000-8000-' || right(p.id::text, 12))::uuid
where p.id in (tests.id(1), tests.id(6), tests.id(7), tests.id(10));
update public.profiles set company_id = 'ca340000-0000-4000-8000-000000000001'
where id in (tests.id(2), tests.id(3), tests.id(4), tests.id(5));
select tests.run(1, format('select public.set_client_employee_permissions(%L, %L)', tests.id(n), perms))
from (values (2, '{trips.view}'), (3, '{trips.manage}'), (4, '{loads.view}'), (5, '{trips.view}')) x (n, perms);

insert into public.vehicles (id, company_id, kind, plate, fleet_number, model_year, truck_type, body_type, body_length_ft,
                             axle_configuration, capacity_kg, has_camera, has_gps)
values ('ea340000-0000-4000-8000-000000000001', 'ca340000-0000-4000-8000-000000000007', 'trailer', 'N5FULL1', 'N5-01', 2021,
        'fifth_wheel', 'flatbed', 40, 'T3-S2-R4', 40000, true, false);
-- As a client from before N1 writes it: unit_type alone.
insert into public.vehicles (id, company_id, kind, plate, unit_type, capacity_kg)
values ('ea340000-0000-4000-8000-000000000002', 'ca340000-0000-4000-8000-000000000007', 'rigid', 'N5OLD02', 'rabon', 8000);
insert into public.operators (id, company_id, full_name)
values ('da340000-0000-4000-8000-000000000001', 'ca340000-0000-4000-8000-000000000007', 'Óscar Operador');

insert into tests.vals values ('load', tests.run(1, format('select public.request_brokered_load(%L::jsonb, null)',
  jsonb_build_object(
    'origin', jsonb_build_object('address', 'Av. Constitución 100', 'city', 'Monterrey', 'state', 'Nuevo León',
                                 'lat', 25.6866, 'lng', -100.3161),
    'destination', jsonb_build_object('address', 'Blvd. V. Carranza 200', 'city', 'Saltillo', 'state', 'Coahuila',
                                      'lat', 25.4383, 'lng', -100.9737),
    'pickupWindow', jsonb_build_object('start', now() + interval '1 day', 'end', now() + interval '1 day 4 hours'),
    'deliveryWindow', jsonb_build_object('start', now() + interval '2 days', 'end', now() + interval '2 days 6 hours'),
    'cargoType', 'palletized', 'description', 'Tarimas N5', 'weightKg', 8000, 'unitType', 'flatbed',
    'specialRequirements', jsonb_build_array(), 'proposedPriceCents', 1150000)))::uuid);
select tests.run(9, 'select public.admin_quote_brokered_load(tests.val(''load''), 1200000, 1080000)');
select tests.run(1, 'select public.approve_brokered_quote(tests.val(''load''), 1200000)');
insert into tests.vals values ('offer', tests.run(7,
  'select public.make_offer(tests.val(''load''), 1080000, null, ''ea340000-0000-4000-8000-000000000001'')')::uuid);
insert into tests.vals values ('trip', tests.run(9, 'select public.accept_offer(tests.val(''offer''))')::uuid);

-- ---------------------------------------------------------------------------
-- Before the assignment
-- ---------------------------------------------------------------------------
select is((select vehicle_id from public.trips where id = tests.val('trip')), null, 'the trip has no truck yet');
select is(tests.truck(1), null, 'without a truck there is nothing to show');

update public.trips
set vehicle_id = 'ea340000-0000-4000-8000-000000000001', operator_id = 'da340000-0000-4000-8000-000000000001',
    assigned_at = now(), status = 'assigned'
where id = tests.val('trip');

-- ---------------------------------------------------------------------------
-- What it returns, and to whom
-- ---------------------------------------------------------------------------
select is(
  tests.truck(1),
  '{"truck_type": "fifth_wheel", "body_type": "flatbed", "body_length_ft": 40, "double_trailer": true,
    "plate": "N5FULL1", "carrier_name": "Fletes N5 SA de CV", "operator_name": "Óscar Operador",
    "has_camera": true, "has_gps": false}'::jsonb,
  'the main administrator reads these facts and nothing else'
);
select isnt(tests.truck(2), null, 'an employee with trips.view reads it');
select isnt(tests.truck(3), null, 'and one with trips.manage, which includes trips.view');
select is(tests.truck(n), null, label)
from (values
  (4, 'an employee without trips.view does not'),
  (6, 'another client company does not'),
  (7, 'nor the carrier: it has its own fleet'),
  (10, 'nor another carrier'),
  (9, 'nor Logística: it has its own screens'),
  (8, 'nor the admin')) x (n, label);

select isnt(tests.truck(5), null, 'an employee reads it while active');
select tests.run(1, format('select public.deactivate_client_employee(%L)', tests.id(5)));
select is(tests.truck(5), null, 'and not once deactivated, with the same token');

select is(tests.run(1, 'select count(*) from public.client_assigned_truck(gen_random_uuid())'), '0',
  'a trip that does not exist answers the same as one of another company');
select is(tests.run(1, 'select count(*) from public.client_assigned_truck(null)'), '0', 'and so does no trip');

-- ---------------------------------------------------------------------------
-- The tables stay closed
-- ---------------------------------------------------------------------------
select is(tests.run(1, 'select count(*) from public.vehicles'), '0', 'the client reads no row of vehicles');
select is(tests.run(1, 'select count(*) from public.operators'), '0', 'nor of operators');
select ok(not has_function_privilege('anon', 'public.client_assigned_truck(uuid)', 'execute'), 'anon cannot call it');
select ok(has_function_privilege('authenticated', 'public.client_assigned_truck(uuid)', 'execute'),
  'a session can');
select ok(
  (select p.prosecdef and p.proconfig @> array['search_path=""'] and p.provolatile = 's'
   from pg_proc p where p.oid = 'public.client_assigned_truck(uuid)'::regprocedure),
  'it is a stable security definer with a fixed search_path'
);

-- ---------------------------------------------------------------------------
-- A unit from before N1, and another truck
-- ---------------------------------------------------------------------------
update public.trips set vehicle_id = 'ea340000-0000-4000-8000-000000000002' where id = tests.val('trip');
select is(tests.truck(1) ->> 'plate', 'N5OLD02', 'with another truck it is that one');
select is(tests.truck(1) ->> 'truck_type', 'rabon', 'an old unit has its type');
select is(
  jsonb_strip_nulls(tests.truck(1) - array['plate', 'carrier_name', 'operator_name', 'truck_type']), '{}'::jsonb,
  'and null, never false, in what nobody recorded'
);
select is(tests.truck(6), null, 'which another client company does not read either');

select * from finish();
rollback;
