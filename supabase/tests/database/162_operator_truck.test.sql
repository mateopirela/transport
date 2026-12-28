-- Q2 · The truck of an operator (vehicles.current_operator_id): who may assign,
-- change and remove it, and that the unit and the operator are always of the
-- same company and business unit, whoever writes.
begin;
create extension if not exists pgtap with schema extensions;
select plan(28);

create schema tests;
grant usage on schema tests to authenticated;

create function tests.id(p_n integer) returns uuid language sql immutable
as $$ select ('b1620000-0000-4000-8000-' || lpad(p_n::text, 12, '0'))::uuid $$;

create function tests.new_user(p_n integer, p_role text) returns void language sql
as $$
  insert into auth.users (id, aud, role, email, email_confirmed_at, raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
  values (tests.id(p_n), 'authenticated', 'authenticated', 'q2-' || p_n || '@q2.test', now(),
          case when p_role = 'operator' then '{"provisioned_by": "redeem-invitation"}'::jsonb end,
          jsonb_build_object('role', p_role, 'phone', '+525500000000'), now(), now());
$$;

create function tests.login(p_n integer) returns void language sql
as $$
  select set_config('request.jwt.claims',
                    jsonb_build_object('sub', tests.id(p_n), 'role', 'authenticated', 'aal', 'aal2')::text, true);
$$;

-- What the web sends: the units changed (0 when RLS leaves the row out).
create function tests.assign(p_vehicle integer, p_operator integer) returns integer language plpgsql
as $$
declare
  v_rows integer;
begin
  update public.vehicles set current_operator_id = tests.id(p_operator) where id = tests.id(p_vehicle);
  get diagnostics v_rows = row_count;
  return v_rows;
end;
$$;

-- The operator of a unit, whoever is signed in.
create function tests.driver(p_vehicle integer) returns uuid language sql stable security definer set search_path = ''
as $$ select current_operator_id from public.vehicles where id = tests.id(p_vehicle) $$;

grant execute on all functions in schema tests to authenticated;

-- Users: 1 manager, 2 coordinator of unit A (21), 3 coordinator of unit B (22),
-- 4 operator with account (unit A), 5 manager of another carrier.
select tests.new_user(1, 'manager');
select tests.new_user(2, 'coordinator');
select tests.new_user(3, 'coordinator');
select tests.new_user(4, 'operator');
select tests.new_user(5, 'manager');
insert into public.companies (id, type, legal_name, rfc, status) values
  (tests.id(11), 'carrier', 'Fletes Ruta SA de CV', 'FRU040404CD4', 'approved'),
  (tests.id(12), 'carrier', 'Fletes Vecinos SA de CV', 'FVE040404CD4', 'approved');
update public.profiles set company_id = tests.id(11) where id in (tests.id(1), tests.id(2), tests.id(3), tests.id(4));
update public.profiles set company_id = tests.id(12) where id = tests.id(5);
insert into public.business_units (id, company_id, name) values
  (tests.id(21), tests.id(11), 'Unidad A'),
  (tests.id(22), tests.id(11), 'Unidad B');
insert into public.business_unit_coordinators (business_unit_id, company_id, profile_id) values
  (tests.id(21), tests.id(11), tests.id(2)),
  (tests.id(22), tests.id(11), tests.id(3));

-- Operators: 31 (account 4) and 32 of unit A, 33 of unit B, 34 of the other company.
insert into public.operators (id, company_id, business_unit_id, profile_id, full_name) values
  (tests.id(31), tests.id(11), tests.id(21), tests.id(4), 'Ana A'),
  (tests.id(32), tests.id(11), tests.id(21), null, 'Beto A'),
  (tests.id(33), tests.id(11), tests.id(22), null, 'Caro B');
insert into public.operators (id, company_id, full_name) values (tests.id(34), tests.id(12), 'Vecina');
-- Units: 41 and 42 of unit A, 43 of unit B.
insert into public.vehicles (id, company_id, business_unit_id, kind, plate, unit_type, capacity_kg) values
  (tests.id(41), tests.id(11), tests.id(21), 'rigid', 'QDA1621', 'dry_van', 12000),
  (tests.id(42), tests.id(11), tests.id(21), 'rigid', 'QDA1622', 'dry_van', 12000),
  (tests.id(43), tests.id(11), tests.id(22), 'rigid', 'QDB1623', 'dry_van', 12000);

set local role authenticated;

-- ---------------------------------------------------------------------------
-- The manager
-- ---------------------------------------------------------------------------
select tests.login(1);
select is(tests.assign(41, 31), 1, 'the manager gives an operator a truck of their business unit');
select is(tests.driver(41), tests.id(31), 'and it is theirs');
select is(tests.assign(41, 32), 1, 'the manager gives it to another operator');
select is(tests.driver(41), tests.id(32), 'who replaces the first one');
select is(tests.assign(41, null), 1, 'the manager takes the truck away');
select is(tests.driver(41), null, 'and nobody drives it');
select throws_ok($$ select tests.assign(41, 33) $$, '23514', 'operator belongs to another business unit',
  'an operator of another business unit of the company is refused');
select throws_ok($$ select tests.assign(43, 31) $$, '23514', 'operator belongs to another business unit',
  'in both directions');
select throws_ok($$ select tests.assign(41, 34) $$, '23503', null, 'and one of another company, by the foreign key');
select is(tests.driver(41), null, 'a refused assignment changes nothing');
select throws_ok(
  $$ insert into public.vehicles (company_id, business_unit_id, kind, plate, unit_type, capacity_kg, current_operator_id)
     values (tests.id(11), tests.id(21), 'rigid', 'QDA1624', 'dry_van', 12000, tests.id(33)) $$,
  '23514', 'operator belongs to another business unit', 'a new unit follows the same rule');
select lives_ok(
  $$ insert into public.vehicles (company_id, business_unit_id, kind, plate, unit_type, capacity_kg, current_operator_id)
     values (tests.id(11), tests.id(21), 'rigid', 'QDA1625', 'dry_van', 12000, tests.id(32)) $$,
  'and may be registered with an operator of its business unit');

-- ---------------------------------------------------------------------------
-- The coordinators
-- ---------------------------------------------------------------------------
select tests.login(2);
select is(tests.assign(42, 31), 1, 'a coordinator gives a truck of their business unit');
select throws_ok($$ select tests.assign(42, 33) $$, '23514', 'operator belongs to another business unit',
  'not to an operator of another one, whom they do not see');
select is(tests.assign(43, 31), 0, 'nor a truck of another one');
select tests.login(3);
select is(tests.assign(42, null), 0, 'the coordinator of another business unit cannot take it away');
select is(tests.driver(42), tests.id(31), 'and it stays with its operator');

-- ---------------------------------------------------------------------------
-- Everyone else
-- ---------------------------------------------------------------------------
select tests.login(4);
select is((select count(*)::integer from public.vehicles), 1, 'the operator sees the truck they were given');
select is(tests.assign(42, null), 0, 'and cannot change it');
select tests.login(5);
select is(tests.assign(42, null), 0, 'nor can the manager of another carrier');
select is(tests.assign(42, 34), 0, 'who cannot take the truck for their own operator either');
reset role;
set local role anon;
select throws_ok($$ update public.vehicles set current_operator_id = null $$, '42501', null, 'anon cannot write');
reset role;

-- ---------------------------------------------------------------------------
-- What was already there
-- ---------------------------------------------------------------------------
-- A pair saved before this rule: the unit can still be edited and freed.
alter table public.vehicles disable trigger vehicles_check_operator_business_unit;
update public.vehicles set current_operator_id = tests.id(31) where id = tests.id(43);
alter table public.vehicles enable trigger vehicles_check_operator_business_unit;
set local role authenticated;
select tests.login(1);
select lives_ok(
  $$ update public.vehicles set fleet_number = 'B-43', current_operator_id = tests.id(31) where id = tests.id(43) $$,
  'a unit saved with an operator of another business unit can still be edited');
select is(tests.assign(43, null), 1, 'and freed');

-- The moves between business units (G4) keep working with an assigned unit.
select lives_ok($$ select public.move_vehicle_to_unit(tests.id(42), tests.id(22)) $$, 'a unit moves to another business unit');
select is(tests.driver(42), null, 'without its operator');
select is(tests.assign(42, 33), 1, 'and takes one of the new business unit');

reset role;
select ok(not has_function_privilege('authenticated', 'public.vehicles_check_operator_business_unit()', 'execute'),
  'clients cannot call the trigger function');

select * from finish();
rollback;
