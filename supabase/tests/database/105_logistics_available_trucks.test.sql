-- L6 · Camiones disponibles: logistics_available_trucks.
--   * the principal and an employee with loads.view read the units the carriers
--     marked as available; nobody else (employee without loads.view, a
--     deactivated one, a client, a carrier, an admin, anon);
--   * it returns only available units: not an archived availability, not an
--     archived unit, not a company that is not approved;
--   * it returns no private fleet data: no plate, fleet number, operator, ids
--     or the exact point;
--   * the filters (unit type, location) and the page work; the wildcards are literal;
--   * it needs the second factor.
begin;
create extension if not exists pgtap with schema extensions;

select plan(27);

create schema tests;
grant usage on schema tests to authenticated, anon;

create function tests.id(p_n integer)
returns uuid
language sql
immutable
as $$ select ('a1060000-0000-4000-8000-' || lpad(p_n::text, 12, '0'))::uuid $$;

create function tests.new_user(p_n integer, p_role text)
returns void
language sql
as $$
  insert into auth.users (id, aud, role, email, email_confirmed_at, raw_user_meta_data, created_at, updated_at)
  values (tests.id(p_n), 'authenticated', 'authenticated', 'l6-' || p_n || '@l6.test', now(),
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

grant execute on all functions in schema tests to authenticated, anon;

-- Fixtures: 1 P principal · 2 A employee with loads.view · 3 B employee without
-- permissions · 4 C deactivated employee with loads.view · 5 S client ·
-- 6 M carrier · 7 Z admin
select tests.new_user(n, r) from (values
  (1, 'shipper'), (2, 'logistics_employee'), (3, 'logistics_employee'), (4, 'logistics_employee'),
  (5, 'shipper'), (6, 'manager'), (7, 'shipper')) u (n, r);
update public.profiles set role = 'logistics', role_before_logistics = 'shipper' where id = tests.id(1);
update public.profiles set role = 'admin' where id = tests.id(7);
insert into public.logistics_staff (user_id, invited_by) values
  (tests.id(2), tests.id(1)), (tests.id(3), tests.id(1)), (tests.id(4), tests.id(1));
insert into public.logistics_permissions (user_id, perm, granted_by) values
  (tests.id(2), 'loads.view', tests.id(1)), (tests.id(4), 'loads.view', tests.id(1));
update public.logistics_staff set active = false, deactivated_at = now() where user_id = tests.id(4);

insert into public.companies (id, type, legal_name, rfc, status) values
  ('c1060000-0000-4000-8000-000000000001', 'carrier', 'Fletes Norte SA de CV', 'FNO040404CD1', 'approved'),
  ('c1060000-0000-4000-8000-000000000002', 'carrier', 'Transportes Pendientes SA de CV', 'TPE040404CD2', 'pending_review'),
  ('c1060000-0000-4000-8000-000000000003', 'shipper', 'Envíos Alfa SA de CV', 'EAL050505GH3', 'approved');
update public.profiles set company_id = 'c1060000-0000-4000-8000-000000000001' where id = tests.id(6);
update public.profiles set company_id = 'c1060000-0000-4000-8000-000000000003' where id = tests.id(5);

insert into public.vehicles (id, company_id, kind, plate, fleet_number, model_year, unit_type, capacity_kg) values
  ('e1060000-0000-4000-8000-000000000001', 'c1060000-0000-4000-8000-000000000001', 'rigid', 'PLACA01', 'ECO-77', 2019, 'dry_van', 30000),
  ('e1060000-0000-4000-8000-000000000002', 'c1060000-0000-4000-8000-000000000001', 'rigid', 'PLACA02', 'ECO-78', 2020, 'refrigerated', 20000),
  ('e1060000-0000-4000-8000-000000000003', 'c1060000-0000-4000-8000-000000000001', 'rigid', 'PLACA03', 'ECO-79', 2021, 'flatbed', 10000),
  ('e1060000-0000-4000-8000-000000000004', 'c1060000-0000-4000-8000-000000000001', 'tractor', 'PLACA04', 'ECO-80', 2018, null, null),
  ('e1060000-0000-4000-8000-000000000005', 'c1060000-0000-4000-8000-000000000001', 'rigid', 'PLACA05', 'ECO-81', 2018, 'tanker', 15000),
  ('e1060000-0000-4000-8000-000000000006', 'c1060000-0000-4000-8000-000000000002', 'rigid', 'PLACA06', 'ECO-82', 2018, 'dry_van', 12000);

-- Every unit has all its required documents approved and current, except the one of the
-- company not approved (its gate does not matter: the company already hides it).
insert into public.documents (company_id, requirement_id, owner_type, owner_id, storage_path, status, expires_at)
select v.company_id, r.id, 'vehicle', v.id, v.company_id || '/vehicle/' || v.id || '/' || gen_random_uuid() || '.pdf',
       'approved', case when r.requires_expiry then now() + interval '1 year' end
from public.vehicles v cross join public.document_requirements r
where v.id::text like 'e1060000%'
  and r.owner_type = 'vehicle' and r.is_required and r.archived_at is null;

-- 1 dry van, Monterrey (available) · 2 refrigerated, Guadalajara (available) ·
-- 3 flatbed, Monterrey (availability archived) · 4 tractor, "100%_Real" (available) ·
-- 5 tanker, Saltillo (available but the unit is archived) · 6 dry van of a company not approved
-- The seed has units of its own: only these stay available.
update public.vehicle_availability set archived_at = now() where archived_at is null;
-- On the hour: a row carries available_from, and the seconds and microseconds of now() may
-- spell a year or a coordinate the test below looks for.
insert into public.vehicle_availability (company_id, vehicle_id, available_from, location, city, state, archived_at) values
  ('c1060000-0000-4000-8000-000000000001', 'e1060000-0000-4000-8000-000000000001', date_trunc('hour', now()) + interval '1 day',
   extensions.st_setsrid(extensions.st_makepoint(-100.3161, 25.6866), 4326)::extensions.geography, 'Monterrey', 'Nuevo León', null),
  ('c1060000-0000-4000-8000-000000000001', 'e1060000-0000-4000-8000-000000000002', date_trunc('hour', now()) + interval '2 days',
   extensions.st_setsrid(extensions.st_makepoint(-103.3496, 20.6597), 4326)::extensions.geography, 'Guadalajara', 'Jalisco', null),
  ('c1060000-0000-4000-8000-000000000001', 'e1060000-0000-4000-8000-000000000003', date_trunc('hour', now()) + interval '1 day',
   extensions.st_setsrid(extensions.st_makepoint(-100.3161, 25.6866), 4326)::extensions.geography, 'Monterrey', 'Nuevo León', now()),
  ('c1060000-0000-4000-8000-000000000001', 'e1060000-0000-4000-8000-000000000004', date_trunc('hour', now()) + interval '3 days',
   extensions.st_setsrid(extensions.st_makepoint(-100.3161, 25.6866), 4326)::extensions.geography, '100%_Real', 'Nuevo León', null),
  ('c1060000-0000-4000-8000-000000000001', 'e1060000-0000-4000-8000-000000000005', date_trunc('hour', now()) + interval '1 day',
   extensions.st_setsrid(extensions.st_makepoint(-101.0, 25.4), 4326)::extensions.geography, 'Saltillo', 'Coahuila', null),
  ('c1060000-0000-4000-8000-000000000002', 'e1060000-0000-4000-8000-000000000006', date_trunc('hour', now()) + interval '1 day',
   extensions.st_setsrid(extensions.st_makepoint(-100.3161, 25.6866), 4326)::extensions.geography, 'Monterrey', 'Nuevo León', null);
update public.vehicles set archived_at = now() where id = 'e1060000-0000-4000-8000-000000000005';
-- Archiving the unit ends its availability in the app; here the row stays active to prove the join also filters.
update public.vehicle_availability set archived_at = null where vehicle_id = 'e1060000-0000-4000-8000-000000000005';

-- ---------------------------------------------------------------------------
-- Who may read
-- ---------------------------------------------------------------------------
select is(tests.run(1, 'select count(*) from public.logistics_available_trucks()')::int, 3,
  'the principal reads the three units that are available and approved');
select is(tests.run(2, 'select count(*) from public.logistics_available_trucks()')::int, 3,
  'an employee with loads.view reads them');
select throws_ok(
  format($q$ select tests.run(%s, 'select count(*) from public.logistics_available_trucks()') $q$, n),
  '42501', 'only Logística reads the available trucks', label || ' does not read the trucks'
)
from (values (3, 'an employee without loads.view'), (4, 'a deactivated employee'), (5, 'a client'),
             (6, 'a carrier'), (7, 'an admin')) x (n, label);
select throws_ok($$ select tests.run(1, 'select count(*) from public.logistics_available_trucks()', 'aal1') $$,
  '42501', 'only Logística reads the available trucks', 'the principal needs the second factor');
select throws_ok($$ select tests.run(2, 'select count(*) from public.logistics_available_trucks()', 'aal1') $$,
  '42501', 'only Logística reads the available trucks', 'an employee needs the second factor');
select ok(
  not has_function_privilege('anon', 'public.logistics_available_trucks(public.unit_type, text, integer, integer)', 'execute'),
  'anon does not run it'
);

-- ---------------------------------------------------------------------------
-- What it returns
-- ---------------------------------------------------------------------------
select is(
  tests.run(1, $$ select string_agg(city, ',' order by available_from) from public.logistics_available_trucks() $$),
  'Monterrey,Guadalajara,100%_Real',
  'only the units that are available, oldest availability first; not an archived availability, an archived unit or a company not approved'
);
select is(
  tests.run(1, $$ select company_name from public.logistics_available_trucks() limit 1 $$),
  'Fletes Norte SA de CV', 'it names the carrier company'
);
select is(
  pg_get_function_result('public.logistics_available_trucks(public.unit_type, text, integer, integer)'::regprocedure),
  'TABLE(kind vehicle_kind, unit_type unit_type, capacity_kg integer, city text, state text, available_from timestamp with time zone, company_name text, total_count bigint)',
  'its columns are the ones of the matrix and no more'
);
select is(
  tests.run(1, $$ select count(*) from public.logistics_available_trucks() t
                  where row_to_json(t)::text ~* '(PLACA0|ECO-7|ECO-8|e1060000|c1060000|2019|2020|-100\.3161|25\.6866)' $$)::int,
  0, 'nothing of the plate, fleet number, year, ids or the exact point appears in a row'
);
select is(
  tests.run(1, $$ select kind::text || ':' || coalesce(unit_type::text, '-') || ':' || coalesce(capacity_kg::text, '-')
                  from public.logistics_available_trucks(null, 'Guadalajara') $$),
  'rigid:refrigerated:20000', 'the kind, body and capacity of the unit'
);
select is(
  tests.run(1, $$ select kind::text || ':' || coalesce(unit_type::text, '-') || ':' || coalesce(capacity_kg::text, '-')
                  from public.logistics_available_trucks(null, '100%') $$),
  'tractor:-:-', 'a tractor has neither body nor capacity'
);

-- ---------------------------------------------------------------------------
-- Filters and pages
-- ---------------------------------------------------------------------------
select is(tests.run(1, $$ select count(*) from public.logistics_available_trucks('dry_van') $$)::int, 1,
  'it filters by unit type');
select is(tests.run(1, $$ select count(*) from public.logistics_available_trucks('flatbed') $$)::int, 0,
  'a type with no available unit gives nothing');
select is(tests.run(1, $$ select count(*) from public.logistics_available_trucks(null, 'nuevo le') $$)::int, 2,
  'it filters by part of the city or state, without caring for case');
select is(tests.run(1, $$ select count(*) from public.logistics_available_trucks(null, '%') $$)::int, 1,
  'the wildcards of LIKE are literal');
select is(tests.run(1, $$ select count(*) from public.logistics_available_trucks(null, '_') $$)::int, 1,
  'an underscore is not "any character"');
select is(
  tests.run(1, $$ select string_agg(city || ':' || total_count, ',') from public.logistics_available_trucks(null, null, 1, 1) $$),
  'Guadalajara:3', 'a page has its rows and the size of the whole list');
select throws_ok(
  $$ select tests.run(1, 'select count(*) from public.logistics_available_trucks(null, repeat(''x'', 101))') $$,
  '22023', 'filter is too long', 'the location filter has a limit');

-- A unit whose document expires after it was marked free is not listed (it cannot take a load).
update public.documents set expires_at = now() - interval '1 day'
where owner_id = 'e1060000-0000-4000-8000-000000000002' and expires_at is not null
  and id = (select id from public.documents where owner_id = 'e1060000-0000-4000-8000-000000000002' and expires_at is not null limit 1);
select is(tests.run(1, 'select count(*) from public.logistics_available_trucks()')::int, 2,
  'a unit with an expired required document is not listed, though its availability is still active');
select is(
  (select count(*)::int from public.vehicle_availability where vehicle_id = 'e1060000-0000-4000-8000-000000000002' and archived_at is null),
  1, '(its availability row is still active)');
-- It reads, it does not write: the tables stay closed to Logística.
select is(tests.run(1, 'select count(*) from public.vehicle_availability')::int, 0,
  'the principal still does not read vehicle_availability');
select is(tests.run(2, 'select count(*) from public.vehicles')::int, 0,
  'an employee still does not read the units');

select * from finish();
rollback;
