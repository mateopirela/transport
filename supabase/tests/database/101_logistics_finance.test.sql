-- L10 · Finanzas de Logística (L-D2), base de datos:
--   * who reads and writes: the principal of Logística (aal2) and the admin. An
--     employee with every permission but those of Finanzas, a deactivated
--     employee, a client, a carrier and anon: nothing, in the tables and in
--     every RPC (138_logistics_finance_access covers the keys of Finanzas);
--   * the tables have no direct write, and every write is audited;
--   * the figures: accrual (devengado) and cash (flujo) are separate and differ
--     on the same data; months without data are rows of zeros; a cancelled
--     ledger is out; the margins per trip add up to the month; the quick pay
--     fee is not a carrier cost;
--   * receivables and payables with their due dates and aging;
--   * a month against its budget;
--   * authorizing payments: only the principal (the admin keeps his own RPCs);
--     the rules of the admin (exposure limit) are the same ones; an employee
--     cannot; the decision is audited.
begin;
create extension if not exists pgtap with schema extensions;
-- This file has direct loads, as those published before N-D4 closed
-- publish_load: the owner of the tables publishes them.
create function pg_temp.publish_direct(p_load_id uuid) returns void language sql security definer set search_path = ''
as $$ update public.loads set status = 'published', published_at = now() where id = p_load_id $$;

select plan(126);

-- ---------------------------------------------------------------------------
-- Helpers (rolled back with the transaction)
-- ---------------------------------------------------------------------------
create schema tests;
grant usage on schema tests to authenticated, anon, service_role;

create function tests.id(p_n integer)
returns uuid
language sql
immutable
as $$ select ('a1000000-0000-4000-8000-' || lpad(p_n::text, 12, '0'))::uuid $$;

create function tests.new_user(p_n integer, p_role text)
returns void
language sql
as $$
  insert into auth.users (id, aud, role, email, email_confirmed_at, raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
  values (tests.id(p_n), 'authenticated', 'authenticated', 'l10-' || p_n || '@l10.test', now(),
          case when p_role = 'operator' then '{"provisioned_by": "redeem-invitation"}'::jsonb end,
          jsonb_build_object('role', p_role, 'phone', '+525500000000'), now(), now());
$$;

create table tests.vals (name text primary key, id uuid);
grant select, insert on tests.vals to authenticated, service_role;

create function tests.val(p_name text)
returns uuid
language sql
stable
as $$ select id from tests.vals where name = p_name $$;

-- p_sql as user p_n (role authenticated): its first value as text.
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

-- 'ok', or the SQLSTATE and the detail of its error.
create function tests.try(p_n integer, p_sql text, p_aal text default 'aal2')
returns text
language plpgsql
as $$
declare
  v_state text;
  v_detail text;
begin
  begin
    perform tests.run(p_n, p_sql, p_aal);
  exception when others then
    get stacked diagnostics v_state = returned_sqlstate, v_detail = pg_exception_detail;
    return v_state || ':' || coalesce(v_detail, '');
  end;
  return 'ok';
end;
$$;

create function tests.try_anon(p_sql text)
returns text
language plpgsql
as $$
declare
  v_state text;
begin
  perform set_config('request.jwt.claims', jsonb_build_object('role', 'anon')::text, true);
  execute 'set local role anon';
  begin
    execute p_sql;
  exception when others then
    get stacked diagnostics v_state = returned_sqlstate;
    execute 'reset role';
    return v_state;
  end;
  execute 'reset role';
  return 'ok';
end;
$$;

-- Rows of p_sql as user p_n.
create function tests.sees(p_n integer, p_sql text, p_aal text default 'aal2')
returns integer
language sql
as $$ select tests.run(p_n, format('select count(*) from (%s) x', p_sql), p_aal)::integer $$;

-- A contracted trip: the shipper (4) publishes a load, the carrier (5) offers
-- p_amount with the vehicle and the shipper accepts.
create function tests.trip(p_amount bigint)
returns uuid
language plpgsql
as $$
declare
  v_load uuid;
  v_offer uuid;
  v_trip uuid;
begin
  v_load := tests.run(4, format($f$ select public.create_load(jsonb_build_object(
    'origin', jsonb_build_object('address', 'Av. Constitución 100', 'city', 'Monterrey', 'state', 'Nuevo León',
                                 'lat', 25.6866, 'lng', -100.3161),
    'destination', jsonb_build_object('address', 'Blvd. Venustiano Carranza 200', 'city', 'Saltillo',
                                      'state', 'Coahuila', 'lat', 25.4383, 'lng', -100.9737),
    'pickupWindow', jsonb_build_object('start', now() + interval '1 day', 'end', now() + interval '1 day 4 hours'),
    'deliveryWindow', jsonb_build_object('start', now() + interval '2 days', 'end', now() + interval '2 days 6 hours'),
    'cargoType', 'palletized', 'description', 'Tarimas', 'weightKg', 8000, 'unitType', 'dry_van',
    'specialRequirements', jsonb_build_array(), 'proposedPriceCents', %s)) $f$, p_amount))::uuid;
  perform tests.run(4, format('select pg_temp.publish_direct(%L)', v_load));
  v_offer := tests.run(5, format('select public.make_offer(%L, %s, null, %L)', v_load, p_amount,
    'e1000000-0000-4000-8000-00000000000a'))::uuid;
  v_trip := tests.run(4, format('select public.accept_offer(%L)', v_offer))::uuid;
  return v_trip;
end;
$$;

-- The first day of the month p_months_ago before M2 (May 2021: far from the
-- demo seed, so the figures below are only this file's).
create function tests.month(p_months_ago integer)
returns date
language sql
immutable
as $$ select (date '2021-05-01' - make_interval(months => p_months_ago))::date $$;

-- Whether a trip is one of this file's.
create function tests.mine(p_trip uuid)
returns boolean
language sql
stable
as $$ select exists (select 1 from tests.vals where id = p_trip and name ~ '^t[0-9]$') $$;

-- Delivered in the month p_months_ago before M2, on day p_day.
create function tests.deliver(p_trip uuid, p_months_ago integer, p_day integer)
returns void
language sql
as $$
  update public.trips t
  set status = 'delivered', vehicle_id = 'e1000000-0000-4000-8000-00000000000a',
      operator_id = 'd1000000-0000-4000-8000-000000000006',
      delivered_at = d.at, started_at = d.at - interval '1 day', assigned_at = d.at - interval '3 days'
  from (select ((tests.month(p_months_ago) + (p_day - 1))::timestamp + interval '12 hours')
               at time zone 'America/Mexico_City' as at) d
  where t.id = p_trip;
$$;

create function tests.carrier_cfdi(p_trip uuid)
returns void
language sql
as $$
  insert into public.freight_invoices (
    trip_id, direction, cfdi_uuid, issuer_rfc, receiver_rfc, total_cents, currency, issued_at, validation, xml_path
  )
  select p_trip, 'carrier_to_fulmis', gen_random_uuid(), 'FQP040404CD4', 'FUL201015AB1',
         f.carrier_net_cents, 'MXN', now(), 'validated',
         p_trip || '/carrier_to_fulmis/' || gen_random_uuid() || '.xml'
  from public.freight_ledgers f where f.trip_id = p_trip;
$$;

-- p_sql as an employee with every other permission, a deactivated one, a client, a
-- carrier, an operator, the principal without aal2 and anon.
create function tests.denied(p_sql text)
returns text[]
language sql
as $$
  select array[tests.try(2, p_sql), tests.try(3, p_sql), tests.try(4, p_sql), tests.try(5, p_sql),
               tests.try(7, p_sql), tests.try(1, p_sql, 'aal1'), tests.try_anon(p_sql)]
$$;

create function tests.refused()
returns text[]
language sql
as $$ select array['42501:', '42501:', '42501:', '42501:', '42501:', '42501:', '42501'] $$;

grant execute on all functions in schema tests to authenticated, anon, service_role;


-- ---------------------------------------------------------------------------
-- Fixtures. Users: 1 principal (JP) · 2 employee with every permission ·
-- 3 deactivated employee · 4 client · 5 Gerente of the carrier · 6 admin ·
-- 7 operator · 8 Gerente of another carrier.
-- ---------------------------------------------------------------------------
select tests.new_user(n, r) from (values
  (1, 'shipper'), (2, 'logistics_employee'), (3, 'logistics_employee'), (4, 'shipper'), (5, 'manager'),
  (6, 'shipper'), (7, 'operator'), (8, 'manager')) u (n, r);
update public.profiles set role = 'logistics', role_before_logistics = 'shipper' where id = tests.id(1);
update public.profiles set role = 'admin' where id = tests.id(6);

insert into public.logistics_staff (user_id, invited_by) values (tests.id(2), tests.id(1));
insert into public.logistics_permissions (user_id, perm, granted_by)
select tests.id(2), k.perm, tests.id(1) from public.logistics_permission_keys k
where k.tab <> 'finance';
insert into public.logistics_staff (user_id, invited_by, active, deactivated_at, deactivated_by)
values (tests.id(3), tests.id(1), false, now(), tests.id(1));
insert into public.logistics_permissions (user_id, perm, granted_by)
select tests.id(3), k.perm, tests.id(1) from public.logistics_permission_keys k
where k.tab <> 'finance';

insert into public.companies (id, type, legal_name, rfc, status, payment_terms_days) values
  ('c1000000-0000-4000-8000-000000000004', 'shipper', 'Envíos L10 SA de CV', 'ERA050505GH5', 'approved', 30);
insert into public.companies (id, type, legal_name, rfc, status) values
  ('c1000000-0000-4000-8000-000000000005', 'carrier', 'Fletes L10 SA de CV', 'FQP040404CD4', 'approved'),
  ('c1000000-0000-4000-8000-000000000008', 'carrier', 'Fletes Ajenos L10 SA de CV', 'FAJ040404CD5', 'approved');
update public.profiles set company_id = ('c1000000-0000-4000-8000-' || right(id::text, 12))::uuid
where id in (tests.id(4), tests.id(5), tests.id(8));
insert into tests.vals select 'bu', id from public.business_units where company_id = 'c1000000-0000-4000-8000-000000000005';
update public.profiles set company_id = 'c1000000-0000-4000-8000-000000000005' where id = tests.id(7);
insert into public.operators (id, company_id, business_unit_id, profile_id, full_name, license_type, license_expires_on)
values ('d1000000-0000-4000-8000-000000000006', 'c1000000-0000-4000-8000-000000000005', tests.val('bu'),
        tests.id(7), 'Óscar Finanzas', 'E', public.freight_today() + 365);
insert into public.vehicles (id, company_id, business_unit_id, kind, plate, unit_type, capacity_kg) values
  ('e1000000-0000-4000-8000-00000000000a', 'c1000000-0000-4000-8000-000000000005', tests.val('bu'),
   'rigid', 'HLF1001', 'dry_van', 30000);
insert into public.documents (company_id, requirement_id, owner_type, owner_id, storage_path, status, expires_at)
select v.company_id, r.id, 'vehicle', v.id, v.company_id || '/vehicle/' || v.id || '/' || gen_random_uuid() || '.pdf',
       'approved', case when r.requires_expiry then now() + interval '1 year' end
from public.vehicles v cross join public.document_requirements r
where v.company_id = 'c1000000-0000-4000-8000-000000000005'
  and r.owner_type = 'vehicle' and r.is_required and r.archived_at is null;

-- Seven trips of the shipper; the carrier gets 97 % (3 % commission):
-- T1 $10,000, T2 $20,000, T3 $5,000, T4 $7,000 (cancelled), T5, T6 and T7 $10,000.
insert into tests.vals values
  ('t1', tests.trip(1000000)), ('t2', tests.trip(2000000)), ('t3', tests.trip(500000)),
  ('t4', tests.trip(700000)), ('t5', tests.trip(1000000)), ('t6', tests.trip(1000000)),
  ('t7', tests.trip(1000000));
-- March 2021 (M0): T1 (day 10), T2 (day 20) and T4 (day 12, then cancelled).
-- April 2021 (M1): T3, T5, T6 and T7 (day 5).
select tests.deliver(tests.val('t1'), 2, 10), tests.deliver(tests.val('t2'), 2, 20),
       tests.deliver(tests.val('t4'), 2, 12), tests.deliver(tests.val('t3'), 1, 5),
       tests.deliver(tests.val('t5'), 1, 5), tests.deliver(tests.val('t6'), 1, 5),
       tests.deliver(tests.val('t7'), 1, 5);
update public.freight_ledgers set client_status = 'cancelled', carrier_status = 'cancelled'
where trip_id = tests.val('t4');
select tests.carrier_cfdi(tests.val(t)) from unnest(array['t3', 't5', 't6', 't7']) t;
-- T3, T5, T6 and T7 ask for the quick pay (the Gerente, 2.5 %).
select tests.run(5, format('select public.request_quick_pay(%L, 250)', tests.val(t)))
from unnest(array['t3', 't5', 't6', 't7']) t;

-- The principal records M0 and M1: a diesel for T1 (accrues in M0, where T1 was
-- delivered), a rent, the taxes and a payroll; one fixed cost and the budgets.
select tests.run(1, format($$ select public.logistics_add_expense(%L, 20000, 'fuel', 'Diésel del viaje 1', %L, %L) $$,
  (tests.month(1) + 2)::text, tests.val('t1'), (tests.month(1) + 3)::text));
select tests.run(1, format($$ select public.logistics_add_expense(%L, 5000, 'rent', 'Renta de la bodega', null, %L) $$,
  (tests.month(2) + 2)::text, (tests.month(2) + 2)::text));
select tests.run(1, format($$ select public.logistics_add_expense(%L, 10000, 'taxes', 'ISR provisional', null, null) $$,
  (tests.month(1) + 1)::text));
select tests.run(1, format($$ select public.logistics_add_expense(%L, 30000, 'payroll', 'Nómina de la quincena', null, null) $$,
  (tests.month(1) + 9)::text));
select tests.run(1, format($$ select public.logistics_add_fixed_cost('Oficina', 'rent', 100000, %L, null) $$,
  tests.month(2)::text));
-- A cost of T4, the cancelled trip: operating, since T4 has no revenue to sit next to.
select tests.run(1, format($$ select public.logistics_add_expense(%L, 7000, 'other', 'Maniobra del viaje 4 cancelado', %L, null) $$,
  (tests.month(2) + 5)::text, tests.val('t4')));
-- The office rent of M0 was paid (a fixed cost alone moves no cash).
select tests.run(1, format($$ select public.logistics_add_expense(%L, 100000, 'fixed_payment', 'Pago de la renta de la oficina', null, %L) $$,
  (tests.month(2) + 4)::text, (tests.month(2) + 4)::text));
select tests.run(1, format($$ select public.logistics_set_budget(%L, 'revenue', 3500000) $$, tests.month(2)::text));
select tests.run(1, format($$ select public.logistics_set_budget(%L, 'fuel', 10000) $$, tests.month(2)::text));
select tests.run(1, format($$ select public.logistics_set_budget(%L, 'rent', 80000) $$, tests.month(2)::text));

-- ---------------------------------------------------------------------------
-- Tables: who reads
-- ---------------------------------------------------------------------------
select is(tests.sees(1, 'select * from public.finance_expenses'), 6, 'the principal reads the expenses');
select is(tests.sees(6, 'select * from public.finance_expenses'), 6, 'the admin reads them too');
select is(tests.sees(1, 'select * from public.finance_fixed_costs'), 1, 'the principal reads the fixed costs');
select is(tests.sees(1, 'select * from public.finance_budgets'), 3, 'and the budgets');
select is(tests.sees(6, 'select * from public.finance_budgets') + tests.sees(6, 'select * from public.finance_fixed_costs'), 4,
  'the admin reads budgets and fixed costs');
select is(tests.sees(2, 'select * from public.finance_expenses')
          + tests.sees(2, 'select * from public.finance_fixed_costs')
          + tests.sees(2, 'select * from public.finance_budgets'), 0,
  'an employee with every other permission reads nothing of Finanzas');
select is(tests.sees(3, 'select * from public.finance_expenses')
          + tests.sees(3, 'select * from public.finance_fixed_costs')
          + tests.sees(3, 'select * from public.finance_budgets'), 0, 'nor a deactivated employee');
select is(tests.sees(4, 'select * from public.finance_expenses')
          + tests.sees(4, 'select * from public.finance_budgets'), 0, 'nor the client');
select is(tests.sees(5, 'select * from public.finance_expenses')
          + tests.sees(5, 'select * from public.finance_fixed_costs'), 0, 'nor the carrier');
select is(tests.sees(7, 'select * from public.finance_expenses'), 0, 'nor the operator');
select is(tests.sees(1, 'select * from public.finance_expenses', 'aal1'), 0,
  'the principal without the second factor reads nothing');
select is(tests.try_anon('select * from public.finance_expenses'), '42501', 'anon has no privilege on the tables');
select is(tests.try_anon('select * from public.finance_budgets'), '42501', 'not on the budgets either');
select is(tests.sees(1, 'select * from public.freight_ledgers') + tests.sees(1, 'select * from public.freight_payments'), 0,
  'the principal still does not read the freight ledger tables: the admin''s book is not opened');

-- No direct writes, whoever.
select is(tests.try(1, $$ insert into public.finance_expenses (spent_on, amount_cents, kind, description)
  values (public.freight_today(), 100, 'fuel', 'directo') $$), '42501:', 'the principal cannot insert an expense directly');
select is(tests.try(6, $$ update public.finance_expenses set amount_cents = 1 $$), '42501:',
  'nor the admin update it');
select is(tests.try(1, $$ delete from public.finance_fixed_costs $$), '42501:', 'nor delete a fixed cost');
select is(tests.try(1, $$ insert into public.finance_budgets (month, kind, amount_cents)
  values (date_trunc('month', public.freight_today())::date, 'fuel', 1) $$), '42501:', 'nor write a budget');

-- ---------------------------------------------------------------------------
-- Writes: who and what
-- ---------------------------------------------------------------------------
select is(tests.denied($$ select public.logistics_add_expense(public.freight_today(), 100, 'fuel', 'x') $$), tests.refused(),
  'adding an expense: not an employee with every other permission, a deactivated one, a client, a carrier, an operator, not without aal2, not anon');
select is(array[
    tests.try(2, $$ select public.logistics_add_fixed_cost('x', 'rent', 100, public.freight_today()) $$),
    tests.try(2, $$ select public.logistics_set_budget(public.freight_today(), 'fuel', 100) $$),
    tests.try(2, format($$ select public.logistics_update_expense(%L, public.freight_today(), 100, 'fuel', 'x') $$, gen_random_uuid())),
    tests.try(2, format($$ select public.logistics_delete_expense(%L) $$, gen_random_uuid())),
    tests.try(2, format($$ select public.logistics_update_fixed_cost(%L, 'x', 'rent', 100, public.freight_today()) $$, gen_random_uuid())),
    tests.try(2, $$ select public.logistics_delete_budget(public.freight_today(), 'fuel') $$),
    tests.try(4, $$ select public.logistics_set_budget(public.freight_today(), 'fuel', 100) $$),
    tests.try(5, $$ select public.logistics_add_fixed_cost('x', 'rent', 100, public.freight_today()) $$)
  ], array['42501:', '42501:', '42501:', '42501:', '42501:', '42501:', '42501:', '42501:'],
  'the other writes: an employee, a client and a carrier do none');
select is(tests.try(6, format($$ select public.logistics_add_expense(%L, 100, 'other', 'Del admin') $$, (tests.month(0) + 5)::text)), 'ok',
  'the admin records an expense');
select is(array[
    tests.try(1, $$ select public.logistics_add_expense(public.freight_today(), 0, 'fuel', 'x') $$),
    tests.try(1, $$ select public.logistics_add_expense(public.freight_today(), -5, 'fuel', 'x') $$),
    tests.try(1, $$ select public.logistics_add_expense(public.freight_today(), 100, 'revenue', 'x') $$),
    tests.try(1, $$ select public.logistics_add_expense(public.freight_today(), 100, 'vacaciones', 'x') $$),
    tests.try(1, $$ select public.logistics_add_expense(public.freight_today(), 100, 'fuel', '   ') $$),
    tests.try(1, $$ select public.logistics_add_expense(public.freight_today() + 2, 100, 'fuel', 'x') $$),
    tests.try(1, $$ select public.logistics_add_expense(public.freight_today(), 100, 'fuel', 'x', null, public.freight_today() + 2) $$),
    tests.try(1, $$ select public.logistics_add_expense(null, 100, 'fuel', 'x') $$),
    tests.try(1, $$ select public.logistics_add_expense(public.freight_today(), 200000000000, 'fuel', 'x') $$),
    tests.try(1, format($$ select public.logistics_add_expense(public.freight_today(), 100, 'fuel', 'x', %L) $$, gen_random_uuid()))
  ], array['22023:', '22023:', '22023:', '22023:', '22023:', '22023:', '22023:', '22023:', '22023:', 'P0002:'],
  'an expense needs a positive amount, a known cost type, a description, no future date and a trip that exists');
select is(array[
    tests.try(1, $$ select public.logistics_add_fixed_cost('x', 'rent', 0, public.freight_today()) $$),
    tests.try(1, $$ select public.logistics_add_fixed_cost('x', 'revenue', 100, public.freight_today()) $$),
    tests.try(1, $$ select public.logistics_add_fixed_cost('x', 'fixed_payment', 100, public.freight_today()) $$),
    tests.try(1, $$ select public.logistics_set_budget(public.freight_today(), 'fixed_payment', 100) $$),
    tests.try(1, $$ select public.logistics_add_fixed_cost('', 'rent', 100, public.freight_today()) $$),
    tests.try(1, $$ select public.logistics_add_fixed_cost('x', 'rent', 100, date '2026-06-01', date '2026-05-01') $$)
  ], array['22023:', '22023:', '22023:', '22023:', '22023:', '22023:'],
  'a fixed cost needs a name, a known type (not `fixed_payment`, nor a budget), a positive amount and an end after its start');
select is(array[
    tests.try(1, $$ select public.logistics_set_budget(public.freight_today(), 'vacaciones', 100) $$),
    tests.try(1, $$ select public.logistics_set_budget(public.freight_today(), 'fuel', -1) $$),
    tests.try(1, $$ select public.logistics_set_budget(null, 'fuel', 1) $$),
    tests.try(1, $$ select public.logistics_delete_budget(date '2020-03-01', 'fuel') $$)
  ], array['22023:', '22023:', '22023:', 'P0002:'],
  'a budget needs a month, a known type or revenue, and an amount of zero or more');
select is(tests.run(1, format($$ select public.logistics_set_budget(%L, 'fuel', 15000) = public.logistics_set_budget(%L, 'fuel', 15000) $$,
    (tests.month(2) + 10)::text, tests.month(2)::text)), 'true',
  'setting a budget again in the same month changes it, it does not add one');
select is(tests.run(1, format($$ select amount_cents from public.finance_budgets where month = %L and kind = 'fuel' $$, tests.month(2)::text)),
  '15000', 'the new amount stays');
select tests.run(1, format($$ select public.logistics_set_budget(%L, 'fuel', 10000) $$, tests.month(2)::text));
-- Update and delete.
select tests.run(1, $$ select public.logistics_add_expense(public.freight_today(), 12300, 'other', 'Para borrar') $$);
select is(tests.run(1, $$ select count(*) from public.finance_expenses where description = 'Para borrar' $$), '1', 'it is recorded');
select tests.run(1, $$ select public.logistics_update_expense(id, public.freight_today(), 45600, 'software', 'Corregido')
  from public.finance_expenses where description = 'Para borrar' $$);
select is(tests.run(1, $$ select amount_cents || kind from public.finance_expenses where description = 'Corregido' $$),
  '45600software', 'an expense is edited');
select tests.run(1, $$ select public.logistics_delete_expense(id) from public.finance_expenses where description = 'Corregido' $$);
select is(tests.run(1, $$ select count(*) from public.finance_expenses where description = 'Corregido' $$), '0', 'and deleted');
select is(tests.try(1, format($$ select public.logistics_delete_expense(%L) $$, gen_random_uuid())), 'P0002:', 'an unknown one is not found');
select tests.run(1, format($$ select public.logistics_update_fixed_cost(id, 'Oficina', 'rent', 100000, %L, %L)
  from public.finance_fixed_costs where name = 'Oficina' $$, tests.month(2)::text, tests.month(2)::text));
select is(tests.run(1, $$ select count(*) from public.finance_fixed_costs where ends_on is not null $$), '1',
  'a fixed cost can end');
select tests.run(1, format($$ select public.logistics_update_fixed_cost(id, 'Oficina', 'rent', 100000, %L, null)
  from public.finance_fixed_costs where name = 'Oficina' $$, tests.month(2)::text));

-- Audit
select is(
  (select count(*)::integer from public.audit_log
   where table_name = 'finance_expenses' and actor_id = tests.id(1) and action = 'insert'),
  7, 'every expense of the principal is in audit_log with his id');
select ok(
  exists (select 1 from public.audit_log where table_name = 'finance_expenses' and action = 'delete' and actor_id = tests.id(1)),
  'the deletion is audited too');
select ok(
  exists (select 1 from public.audit_log where table_name = 'finance_budgets' and actor_id = tests.id(1)),
  'and the budgets');
select ok(
  exists (select 1 from public.audit_log where table_name = 'finance_expenses' and action = 'insert' and actor_id = tests.id(6)),
  'and the admin''s');

-- ---------------------------------------------------------------------------
-- Accrual (devengado). M0 = March 2021, M1 = April, M2 = May.
-- ---------------------------------------------------------------------------
create function tests.accrual(p_column text, p_months_ago integer)
returns text
language sql
as $$
  select tests.run(1, format($f$ select %s::text from public.logistics_finance_accrual(%L, %L) where month = %L $f$,
    p_column, tests.month(2), tests.month(0), tests.month(p_months_ago)));
$$;
grant execute on function tests.accrual(text, integer) to authenticated;

select is(tests.run(1, format($$ select count(*) from public.logistics_finance_accrual(%L, %L) $$, tests.month(2), tests.month(0))),
  '3', 'three months, three rows');
select is(tests.accrual('revenue_cents', 2), '3000000', 'M0 revenue: T1 + T2 (T4 was cancelled)');
select is(tests.accrual('carrier_cost_cents', 2), '2910000', 'M0 carrier cost: 97 % of each');
select is(tests.accrual('trip_expenses_cents', 2), '20000',
  'M0 direct costs: the diesel of T1 accrues with its delivery, not with its date');
select is(tests.accrual('margin_cents', 2), '70000', 'M0 margin after the direct costs');
select is(tests.accrual('margin_bps', 2), '233', 'M0 margin in basis points');
select is(tests.accrual('operating_expenses_cents', 2), '12000', 'M0 operating expenses, with the cost of the cancelled T4 (not in the margin, which adds up the trips)');
select is(tests.accrual('fixed_costs_cents', 2), '100000', 'M0 fixed costs');
select is(tests.accrual('uafir_cents', 2), '-42000', 'M0 UAFIR (accrual)');
select is(tests.accrual('net_result_cents', 2), '-42000', 'M0 result');
select is(tests.accrual('revenue_cents', 1), '3500000', 'M1 revenue: T3, T5, T6 and T7');
select is(tests.accrual('carrier_cost_cents', 1), '3395000', 'M1 carrier cost: no quick pay approved yet, the whole net');
select is(tests.accrual('below_line_cents', 1), '10000', 'M1 taxes are below the UAFIR line');
select is(tests.accrual('operating_expenses_cents', 1), '30000', 'M1 payroll is operating');
select is(tests.accrual('uafir_cents', 1), '-25000', 'M1 UAFIR: the taxes are not in it');
select is(tests.accrual('net_result_cents', 1), '-35000', 'M1 result after taxes');
select is(tests.accrual('uafir_cumulative_cents', 1), '-67000', 'the cumulative UAFIR adds M0 and M1');
select is(tests.accrual('revenue_cents', 0), '0', 'M2 (nothing delivered) has zero revenue');
select is(tests.accrual('margin_bps', 0), null, 'and no margin percentage');
select is(tests.accrual('uafir_cents', 0), '-100100', 'but the fixed cost and the admin''s expense are there');
select is(tests.run(6, format($$ select revenue_cents from public.logistics_finance_accrual(%L, %L) where month = %L $$,
  tests.month(2), tests.month(0), tests.month(2))), '3000000', 'the admin reads the same');
select is(tests.denied(format($$ select * from public.logistics_finance_accrual(%L, %L) $$, tests.month(2), tests.month(0))),
  tests.refused(), 'accrual: nobody else');
select is(array[
    tests.try(1, $$ select * from public.logistics_finance_accrual(null, public.freight_today()) $$),
    tests.try(1, $$ select * from public.logistics_finance_accrual(public.freight_today(), public.freight_today() - 40) $$),
    tests.try(1, $$ select * from public.logistics_finance_accrual(date '2020-01-01', date '2026-01-01') $$),
    tests.try(1, $$ select * from public.logistics_finance_accrual(public.freight_today(), public.freight_today()) $$)
  ], array['22023:', '22023:', '22023:', 'ok'], 'the range is 1 to 60 months, in order');
select is(tests.run(1, $$ select count(*) from public.logistics_finance_accrual(date '2025-01-01', date '2025-01-31') $$), '1',
  'a month with no records is one row of zeros');
select is(tests.run(1, $$ select revenue_cents + margin_cents + operating_expenses_cents + below_line_cents from public.logistics_finance_accrual(date '2025-01-01', date '2025-01-31') $$),
  '0', 'zeros indeed');

-- ---------------------------------------------------------------------------
-- Cash (flujo): the same months, by the day the money moved
-- ---------------------------------------------------------------------------
-- T2: the client paid in full and Fulmis paid the carrier; T1: a partial payment.
insert into public.freight_payments (ledger_id, direction, amount_cents, paid_on, spei_reference, recorded_by)
select f.id, v.direction::public.freight_payment_direction, v.amount, v.paid_on, v.ref, tests.id(6)
from public.freight_ledgers f
join (values
  ('t2', 'client_to_fulmis', 2000000::bigint, tests.month(2) + 25, 'L10REF1'),
  ('t2', 'fulmis_to_carrier', 1940000::bigint, tests.month(1) + 2, 'L10REF2'),
  ('t1', 'client_to_fulmis', 400000::bigint, tests.month(1) + 7, 'L10REF3')
) v (trip, direction, amount, paid_on, ref) on f.trip_id = tests.val(v.trip);
update public.freight_ledgers
set client_paid_cents = 2000000, client_status = 'paid', carrier_paid_cents = 1940000, carrier_status = 'paid'
where trip_id = tests.val('t2');
update public.freight_ledgers set client_paid_cents = 400000 where trip_id = tests.val('t1');

create function tests.cash(p_column text, p_months_ago integer)
returns text
language sql
as $$
  select tests.run(1, format($f$ select %s::text from public.logistics_finance_cashflow(%L, %L) where month = %L $f$,
    p_column, tests.month(2), tests.month(0), tests.month(p_months_ago)));
$$;
grant execute on function tests.cash(text, integer) to authenticated;

select is(tests.cash('collected_cents', 2), '2000000', 'M0 cash: T2 paid by the client');
select is(tests.cash('expenses_paid_cents', 2), '5000', 'M0 cash: the rent was paid in M0');
select is(tests.cash('net_cash_cents', 2), '1895000', 'M0 net cash');
select is(tests.cash('carrier_paid_cents', 1), '1940000', 'M1 cash: the carrier was paid in M1');
select is(tests.cash('collected_cents', 1), '400000', 'M1 cash: the partial payment of T1');
select is(tests.cash('expenses_paid_cents', 1), '20000', 'M1 cash: the diesel paid, not the unpaid payroll nor the taxes');
select is(tests.cash('net_cash_cents', 1), '-1560000', 'M1 net cash (the fixed cost of M1 was not paid, so it moves no cash)');
select is(tests.cash('fixed_costs_paid_cents', 2), '100000', 'M0 cash: the rent payment of the office');
select is(tests.cash('net_cash_cumulative_cents', 0), '335000', 'cumulative cash at the current month');
select isnt(tests.accrual('uafir_cents', 2), tests.cash('net_cash_cents', 2),
  'accrual and cash are different figures for the same month');
select is(tests.denied(format($$ select * from public.logistics_finance_cashflow(%L, %L) $$, tests.month(2), tests.month(0))),
  tests.refused(), 'cash: nobody else');

-- ---------------------------------------------------------------------------
-- Receivables and payables
-- ---------------------------------------------------------------------------
select is(tests.run(1, $$ select count(*) from public.logistics_finance_open_items('receivable') where tests.mine(trip_id) $$), '5',
  'receivables: T1 (partly paid), T3, T5, T6 and T7; not T2 (paid) nor T4 (cancelled)');
select is(tests.run(1, $$ select sum(open_cents) from public.logistics_finance_open_items('receivable') where tests.mine(trip_id) $$),
  '4100000', 'what the clients still owe');
select is(tests.run(1, format($$ select days_overdue > 0 and status = 'overdue' and aging_bucket <> 'not_due'
  from public.logistics_finance_open_items('receivable') where trip_id = %L $$, tests.val('t1'))), 'true',
  'T1 is past its due date (30 days after a delivery two months ago)');
select is(tests.run(1, $$ select bool_and((days_overdue = 0) = (aging_bucket = 'not_due'))
  from public.logistics_finance_open_items('receivable') where due_on is not null and tests.mine(trip_id) $$), 'true',
  'the aging bucket agrees with the days overdue');
select is(tests.run(1, $$ select count(*) from public.logistics_finance_open_items('payable') where tests.mine(trip_id) $$), '5',
  'payables: T1, T3, T5, T6 and T7; not T2 (paid) nor T4 (cancelled)');
select is(tests.run(1, $$ select sum(open_cents) from public.logistics_finance_open_items('payable') where tests.mine(trip_id) $$), '4365000',
  'what Fulmis owes the carriers');
select is(tests.run(1, $$ select count(*) from public.logistics_finance_open_items() where tests.mine(trip_id) $$), '10', 'both together');
select is(tests.try(1, $$ select * from public.logistics_finance_open_items('otra') $$), '22023:', 'only receivable or payable');
select is(tests.denied($$ select * from public.logistics_finance_open_items() $$), tests.refused(),
  'receivables and payables: nobody else');

-- ---------------------------------------------------------------------------
-- Margin per trip
-- ---------------------------------------------------------------------------
select is(tests.run(1, format($$ select count(*) from public.logistics_finance_trip_margins(%L, %L) $$, tests.month(2), tests.month(0))),
  '6', 'six delivered trips and the cancelled one is out');
select is(tests.run(1, format($$ select margin_cents || '/' || margin_bps from public.logistics_finance_trip_margins(%L, %L)
  where trip_id = %L $$, tests.month(2), tests.month(0), tests.val('t1'))), '10000/100',
  'T1: $10,000 - $9,700 carrier - $200 diesel = $100');
select is(tests.run(1, format($$ select sum(margin_cents) from public.logistics_finance_trip_margins(%L, %L)
  where delivered_at < %L $$, tests.month(2), tests.month(0), (tests.month(1)::text || ' 00:00-06')::timestamptz)),
  tests.accrual('margin_cents', 2), 'the margins of M0''s trips add up to the month');
select is(tests.run(1, format($$ select sum(margin_cents) from public.logistics_finance_trip_margins(%L, %L)
  where delivered_at >= %L $$, tests.month(2), tests.month(0), (tests.month(1)::text || ' 00:00-06')::timestamptz)),
  tests.accrual('margin_cents', 1), 'and the margins of M1''s');
select is(tests.run(1, format($$ select count(*) from public.logistics_finance_trip_margins(%L, %L) $$, tests.month(1), tests.month(1))),
  '4', 'the range filters by month');
select is(tests.denied(format($$ select * from public.logistics_finance_trip_margins(%L, %L) $$, tests.month(2), tests.month(0))),
  tests.refused(), 'margin per trip: nobody else');

-- ---------------------------------------------------------------------------
-- A month against its budget
-- ---------------------------------------------------------------------------
select is(
  tests.run(1, format($$ select string_agg(kind || ':' || budget_cents || ':' || actual_cents || ':' || variance_cents, ',' order by
    (kind = 'revenue') desc, kind) from public.logistics_finance_budget_vs_actual(%L) $$, tests.month(2)::text)),
  'revenue:3500000:3000000:-500000,fuel:10000:20000:10000,rent:80000:105000:25000',
  'M0: revenue below its target, fuel and rent above their budgets (rent includes the fixed cost)');
select is(
  tests.run(1, format($$ select string_agg(kind || ':' || coalesce(budget_cents::text, '-') || ':' || actual_cents, ',' order by kind)
    from public.logistics_finance_budget_vs_actual(%L) $$, tests.month(1)::text)),
  'payroll:-:30000,rent:-:100000,revenue:-:3500000,taxes:-:10000',
  'M1 has no budget: the actuals only, and the types without anything are left out');
select is(tests.denied(format($$ select * from public.logistics_finance_budget_vs_actual(%L) $$, tests.month(2))),
  tests.refused(), 'budget against actual: nobody else');

-- ---------------------------------------------------------------------------
-- Authorizing payments: the principal alone
-- ---------------------------------------------------------------------------
select is(tests.run(1, $$ select count(*) from public.logistics_payment_inbox() where kind = 'quick_pay_request' and tests.mine(trip_id) $$), '4',
  'the principal sees the four requests waiting');
select is(tests.run(1, format($$ select amount_cents || '/' || fee_cents from public.logistics_payment_inbox() where trip_id = %L $$,
  tests.val('t3'))), '472875/12125', 'with what the carrier would receive and the fee');
select is(tests.run(1, format($$ select carrier_invoice_blocker is null from public.logistics_payment_inbox() where trip_id = %L $$,
  tests.val('t3'))), 'true', 'and nothing blocks them (the CFDI is validated)');
select is(tests.denied($$ select * from public.logistics_payment_inbox() $$), tests.refused(), 'the inbox: nobody else');
select is(tests.try(6, $$ select * from public.logistics_payment_inbox() $$), '42501:',
  'not even the admin: it is the principal''s (he keeps admin_freight_ledger)');
select is(tests.run(1, $$ select count(*) from public.logistics_quick_pay_exposure() $$), '1', 'the principal reads the exposure');
select is(tests.denied($$ select * from public.logistics_quick_pay_exposure() $$), tests.refused(), 'nobody else does');
select is(tests.try(6, $$ select * from public.logistics_quick_pay_exposure() $$), '42501:', 'the admin reads it with admin_quick_pay_exposure');

select is(tests.denied(format($$ select public.logistics_approve_quick_pay(%L, true) $$, tests.val('t3'))), tests.refused(),
  'approving: not an employee with every other permission, not a deactivated one, not a client, a carrier, an operator, not without aal2, not anon');
select is(tests.try(6, format($$ select public.logistics_approve_quick_pay(%L, true) $$, tests.val('t3'))), '42501:',
  'the admin does not approve through the principal''s RPC');
select is(tests.denied(format($$ select public.logistics_reject_quick_pay(%L, 'No') $$, tests.val('t3'))), tests.refused(),
  'rejecting: the same people are refused');
select is(tests.try(6, format($$ select public.logistics_reject_quick_pay(%L, 'No') $$, tests.val('t3'))), '42501:',
  'nor the admin');
select is(tests.try(1, format($$ select public.admin_approve_quick_pay(%L, true) $$, tests.val('t3'))), '42501:',
  'the principal does not use the admin''s RPC (it stays the admin''s)');
select is(tests.try(2, format($$ select public.admin_approve_quick_pay(%L, true) $$, tests.val('t3'))), '42501:',
  'nor the employee');
select is(
  (select carrier_status::text from public.freight_ledgers where trip_id = tests.val('t3')), 'quick_pay_requested',
  'and nothing moved');

-- T3: the principal approves.
select is(tests.try(1, format($$ select public.logistics_approve_quick_pay(%L) $$, tests.val('t3'))), 'ok', 'the principal approves T3');
select is(
  (select carrier_status::text || '/' || (quick_pay_approved_by = tests.id(1))::text
   from public.freight_ledgers where trip_id = tests.val('t3')), 'scheduled/true',
  'T3 is scheduled and he is the one who approved');
select ok(
  exists (select 1 from public.audit_log where table_name = 'freight_ledgers' and action = 'update'
          and actor_id = tests.id(1) and record_id = (select id from public.freight_ledgers where trip_id = tests.val('t3'))),
  'the decision is in audit_log with his id');
select is(tests.try(1, format($$ select public.logistics_approve_quick_pay(%L) $$, tests.val('t3'))), '55000:not_requested',
  'a second approval finds nothing pending');
select is(tests.try(1, format($$ select public.logistics_approve_quick_pay(%L) $$, gen_random_uuid())), 'P0002:', 'an unknown trip');
select is(tests.accrual('carrier_cost_cents', 1), '3382875', 'the approved fee is no longer a carrier cost: $121.25 less in M1');

-- The exposure limit of the admin rules the principal too.
select is(tests.try(6, $$ select public.admin_set_platform_setting('freight.quick_pay_exposure_limit_cents', '100000') $$), 'ok',
  'the admin sets a low exposure limit');
select is(tests.try(1, format($$ select public.logistics_approve_quick_pay(%L) $$, tests.val('t5'))), '55000:over_limit',
  'the principal is stopped by it, as the admin would be');
select is(tests.try(1, format($$ select public.logistics_approve_quick_pay(%L, true) $$, tests.val('t5'))), 'ok',
  'and he can confirm it');
-- T6: the principal rejects, with a reason.
select is(tests.try(1, format($$ select public.logistics_reject_quick_pay(%L, '  ') $$, tests.val('t6'))), '22023:', 'a rejection needs a reason');
select is(tests.try(1, format($$ select public.logistics_reject_quick_pay(%L, 'Falta la factura') $$, tests.val('t6'))), 'ok',
  'the principal rejects T6');
select is(
  (select (carrier_status <> 'quick_pay_requested')::text || '/' || quick_pay_rejection_reason
   from public.freight_ledgers where trip_id = tests.val('t6')), 'true/Falta la factura', 'with the reason the carrier sees');
-- T7: the admin keeps his own approval.
select is(tests.try(6, format($$ select public.admin_approve_quick_pay(%L, true) $$, tests.val('t7'))), 'ok',
  'the admin still approves with his RPC');
select is(
  (select (quick_pay_approved_by = tests.id(6))::text from public.freight_ledgers where trip_id = tests.val('t7')), 'true',
  'and it is his name');
select is(tests.try(6, format($$ select public.admin_reject_quick_pay(%L, 'x') $$, tests.val('t7'))), '55000:not_requested',
  'the admin''s rejection keeps its rule');
select is(tests.try(2, format($$ select public.admin_reject_quick_pay(%L, 'x') $$, tests.val('t6'))), '42501:',
  'and its refusal');
-- What changed in the figures.
select is(tests.run(1, $$ select count(*) from public.logistics_payment_inbox() where kind = 'quick_pay_request' and tests.mine(trip_id) $$), '0',
  'nothing waits any more');
select is(tests.run(1, $$ select count(*) from public.logistics_payment_inbox() where kind = 'scheduled' and tests.mine(trip_id) $$), '3',
  'T3, T5 and T7 are authorized and to be sent');
select is(tests.accrual('carrier_cost_cents', 1), '3334375', 'M1 carrier cost after the three approvals');
select is(tests.accrual('uafir_cents', 1), '35625', 'M1 UAFIR');
select is(tests.run(1, $$ select sum(open_cents) from public.logistics_finance_open_items('payable') where tests.mine(trip_id) $$), '4304375',
  'payables follow what the carriers will receive');
select is(tests.sees(1, 'select * from public.freight_ledgers'), 0, 'the principal never read the ledger table itself');

select * from finish();
rollback;
