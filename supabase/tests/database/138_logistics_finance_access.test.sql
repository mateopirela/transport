-- M1b · Finanzas por empleado y registro de cobros y pagos desde Logística
-- (docs/plan-cierre-logistica.md; M-D1, L-D2):
--   * las cuatro llaves de Finanzas: ninguna por defecto, solo las da el
--     principal, y las de acción traen finance.view;
--   * cada llave abre lo suyo y nada más; un empleado con todas las demás no
--     abre nada; finance.view sola no escribe, y una llave de acción sin
--     finance.view (una fila escrita a mano) no abre nada;
--   * registrar un cobro o un pago: las mismas reglas por las dos puertas
--     (admin_record_freight_payment y logistics_record_freight_payment), con
--     quién lo registró y auditado; la función compartida no se llama directo;
--   * lo que se puede registrar es justo lo que la regla acepta;
--   * los avisos siguen las llaves, y al quitarlas o desactivar al empleado se
--     acaba el acceso en el momento; sin segundo factor no hay nada.
begin;
create extension if not exists pgtap with schema extensions;
-- This file has direct loads, as those published before N-D4 closed
-- publish_load: the owner of the tables publishes them.
create function pg_temp.publish_direct(p_load_id uuid) returns void language sql security definer set search_path = ''
as $$ update public.loads set status = 'published', published_at = now() where id = p_load_id $$;

select plan(107);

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
  values (tests.id(p_n), 'authenticated', 'authenticated', 'm1b-' || p_n || '@m1b.test', now(),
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


-- Every write of Finanzas and every read, as (key, name, call): what the matrix below runs.
create table tests.calls (key text, name text primary key, call text);
grant select on tests.calls to authenticated, anon;

-- The keys of employee 2, as the principal sets them.
create function tests.give(p_keys text[])
returns text
language sql
as $$ select tests.try(1, format('select public.set_logistics_employee_permissions(%L, %L)', tests.id(2), p_keys)) $$;

create function tests.held()
returns text[]
language sql
stable
as $$ select array(select perm from public.logistics_permissions where user_id = tests.id(2) order by perm) $$;

-- The keys whose calls someone may run: "open" is anything but 42501, and each
-- call is undone (the block fails on purpose), so the rows stay as they were.
create function tests.opens(p_n integer, p_aal text default 'aal2')
returns text[]
language plpgsql
as $$
declare
  r record;
  v_open text[] := '{}';
  v_state text;
begin
  for r in select * from tests.calls order by name loop
    begin
      perform tests.run(p_n, r.call, p_aal);
      raise exception 'undo' using errcode = 'P0099';
    exception when others then
      get stacked diagnostics v_state = returned_sqlstate;
    end;
    if v_state <> '42501' then
      v_open := v_open || r.name;
    end if;
  end loop;
  return v_open;
end;
$$;

create function tests.names(p_keys text[])
returns text[]
language sql
stable
as $$ select array(select name from tests.calls where key = any (p_keys) order by name) $$;

create function tests.notices(p_n integer, p_type text)
returns integer
language sql
stable
as $$ select count(*)::integer from public.notifications n where n.user_id = tests.id(p_n) and n.type::text = p_type $$;

create function tests.ledger(p_trip uuid)
returns text
language sql
stable
as $$
  select concat_ws('/', client_status, client_paid_cents, carrier_status, carrier_paid_cents)
  from public.freight_ledgers where trip_id = p_trip
$$;

-- p_sql (a payment) through both doors: the admin's and Logística's. Each one is undone.
create function tests.both(p_args text)
returns text[]
language plpgsql
as $$
declare
  v text[] := '{}';
  r record;
  v_state text;
  v_message text;
begin
  for r in select * from (values (6, 'admin_record_freight_payment'), (1, 'logistics_record_freight_payment')) x (n, fn) loop
    begin
      perform tests.run(r.n, format('select public.%s(%s)', r.fn, p_args));
      raise exception 'undo' using errcode = 'P0099';
    exception when others then
      get stacked diagnostics v_state = returned_sqlstate, v_message = message_text;
      v := v || (v_state || ': ' || v_message);
    end;
  end loop;
  return v;
end;
$$;
grant execute on all functions in schema tests to authenticated, anon, service_role;

-- ---------------------------------------------------------------------------
-- Fixtures. Users: 1 principal (JP) · 2 the employee whose keys change ·
-- 3 deactivated employee with every key · 4 client · 5 Gerente of the carrier ·
-- 6 admin · 7 operator · 8 employee with every key but those of Finanzas.
-- ---------------------------------------------------------------------------
select tests.new_user(n, r) from (values
  (1, 'shipper'), (2, 'logistics_employee'), (3, 'logistics_employee'), (4, 'shipper'), (5, 'manager'),
  (6, 'shipper'), (7, 'operator'), (8, 'logistics_employee')) u (n, r);
update public.profiles set role = 'logistics', role_before_logistics = 'shipper' where id = tests.id(1);
update public.profiles set role = 'admin' where id = tests.id(6);
update public.profiles set full_name = 'José Cobros' where id = tests.id(2);

insert into public.logistics_staff (user_id, invited_by) values (tests.id(2), tests.id(1)), (tests.id(8), tests.id(1));
insert into public.logistics_staff (user_id, invited_by, active, deactivated_at, deactivated_by)
values (tests.id(3), tests.id(1), false, now(), tests.id(1));
insert into public.logistics_permissions (user_id, perm, granted_by)
select tests.id(3), k.perm, tests.id(1) from public.logistics_permission_keys k;
insert into public.logistics_permissions (user_id, perm, granted_by)
select tests.id(8), k.perm, tests.id(1) from public.logistics_permission_keys k where k.tab <> 'finance';

insert into public.companies (id, type, legal_name, rfc, status, payment_terms_days) values
  ('c1000000-0000-4000-8000-000000000004', 'shipper', 'Envíos M1B SA de CV', 'ERA050505GH5', 'approved', 30);
insert into public.companies (id, type, legal_name, rfc, status) values
  ('c1000000-0000-4000-8000-000000000005', 'carrier', 'Fletes M1B SA de CV', 'FQP040404CD4', 'approved');
update public.profiles set company_id = ('c1000000-0000-4000-8000-' || right(id::text, 12))::uuid
where id in (tests.id(4), tests.id(5));
insert into tests.vals select 'bu', id from public.business_units where company_id = 'c1000000-0000-4000-8000-000000000005';
update public.profiles set company_id = 'c1000000-0000-4000-8000-000000000005' where id = tests.id(7);
insert into public.operators (id, company_id, business_unit_id, profile_id, full_name, license_type, license_expires_on)
values ('d1000000-0000-4000-8000-000000000006', 'c1000000-0000-4000-8000-000000000005', tests.val('bu'),
        tests.id(7), 'Óscar Pagos', 'E', public.freight_today() + 365);
insert into public.vehicles (id, company_id, business_unit_id, kind, plate, unit_type, capacity_kg) values
  ('e1000000-0000-4000-8000-00000000000a', 'c1000000-0000-4000-8000-000000000005', tests.val('bu'),
   'rigid', 'HLF1001', 'dry_van', 30000);
insert into public.documents (company_id, requirement_id, owner_type, owner_id, storage_path, status, expires_at)
select v.company_id, r.id, 'vehicle', v.id, v.company_id || '/vehicle/' || v.id || '/' || gen_random_uuid() || '.pdf',
       'approved', case when r.requires_expiry then now() + interval '1 year' end
from public.vehicles v cross join public.document_requirements r
where v.company_id = 'c1000000-0000-4000-8000-000000000005'
  and r.owner_type = 'vehicle' and r.is_required and r.archived_at is null;


-- t1: nothing paid. t2: a quick pay asked. t3: the client paid. t4: cancelled. Each of $10,000:
-- the carrier gets $9,700 and a quick pay costs it $242.50.
insert into tests.vals select 't' || n, tests.trip(1000000) from generate_series(1, 4) n;
update public.trips set created_at = now() - interval '10 days' where id in (select id from tests.vals where name ~ '^t[0-9]$');
update public.trips
set status = 'delivered', vehicle_id = 'e1000000-0000-4000-8000-00000000000a',
    operator_id = 'd1000000-0000-4000-8000-000000000006',
    assigned_at = now() - interval '4 days', started_at = now() - interval '3 days', delivered_at = now() - interval '2 days'
where id in (tests.val('t1'), tests.val('t2'), tests.val('t3'));
select tests.carrier_cfdi(tests.val('t2'));
update public.freight_ledgers set client_status = 'cancelled', carrier_status = 'cancelled' where trip_id = tests.val('t4');
delete from public.notifications;

insert into public.finance_expenses (spent_on, amount_cents, kind, description)
select public.freight_today(), 100, 'fuel', 'M1b';
insert into tests.vals select 'expense', id from public.finance_expenses where description = 'M1b';
insert into public.finance_fixed_costs (name, kind, amount_cents, starts_on)
values ('Renta M1b', 'rent', 100, date_trunc('month', public.freight_today())::date);
insert into tests.vals select 'cost', id from public.finance_fixed_costs where name = 'Renta M1b';

insert into tests.calls (key, name, call) values
  ('finance.view', 'accrual', 'select count(*) from public.logistics_finance_accrual(current_date, current_date)'),
  ('finance.view', 'cashflow', 'select count(*) from public.logistics_finance_cashflow(current_date, current_date)'),
  ('finance.view', 'open_items', 'select count(*) from public.logistics_finance_open_items()'),
  ('finance.view', 'trip_margins', 'select count(*) from public.logistics_finance_trip_margins(current_date, current_date)'),
  ('finance.view', 'budget_vs_actual', 'select count(*) from public.logistics_finance_budget_vs_actual(current_date)'),
  ('finance.view', 'payment_inbox', 'select count(*) from public.logistics_payment_inbox()'),
  ('finance.view', 'quick_pay_exposure', 'select count(*) from public.logistics_quick_pay_exposure()'),
  ('finance.view', 'payments', 'select count(*) from public.logistics_finance_payments()'),
  ('finance.view', 'trip_options', 'select count(*) from public.logistics_finance_trip_options()'),
  ('finance.view', 'outcomes', 'select count(*) from public.logistics_finance_outcomes(current_date, current_date)'),
  ('finance.record', 'recordable', 'select count(*) from public.logistics_finance_recordable()'),
  ('finance.record', 'record_payment', format(
    'select public.logistics_record_freight_payment(%L, ''client_to_fulmis'', 1, public.freight_today(), ''M1BMATRIX'')', tests.val('t1'))),
  ('finance.expenses', 'add_expense', 'select public.logistics_add_expense(current_date, 100, ''fuel'', ''x'')'),
  ('finance.expenses', 'update_expense', format(
    'select public.logistics_update_expense(%L, current_date, 200, ''fuel'', ''x'')', tests.val('expense'))),
  ('finance.expenses', 'delete_expense', format('select public.logistics_delete_expense(%L)', tests.val('expense'))),
  ('finance.expenses', 'add_fixed_cost', 'select public.logistics_add_fixed_cost(''x'', ''rent'', 100, current_date)'),
  ('finance.expenses', 'update_fixed_cost', format(
    'select public.logistics_update_fixed_cost(%L, ''x'', ''rent'', 200, current_date)', tests.val('cost'))),
  ('finance.expenses', 'set_budget', 'select public.logistics_set_budget(current_date, ''fuel'', 200)'),
  ('finance.expenses', 'delete_budget', 'select public.logistics_delete_budget(current_date, ''fuel'')'),
  ('finance.authorize', 'approve_quick_pay', format('select public.logistics_approve_quick_pay(%L, true)', tests.val('t2'))),
  ('finance.authorize', 'reject_quick_pay', format('select public.logistics_reject_quick_pay(%L, ''x'')', tests.val('t2')));

-- ---------------------------------------------------------------------------
-- The keys: nobody has them until the principal gives them
-- ---------------------------------------------------------------------------
select set_eq($$ select perm from public.logistics_permission_keys where tab = 'finance' $$,
  array['finance.view', 'finance.record', 'finance.expenses', 'finance.authorize'], 'Finanzas has four keys');
select is(tests.held(), '{}', 'a new employee has none');
select is(tests.give('{finance.view}'), 'ok', 'the principal gives finance.view');
select is(tests.held(), '{finance.view}', 'and only that one is stored');
select is(tests.give('{finance.record}'), 'ok', 'giving a key of action alone is accepted');
select is(tests.held(), '{finance.record,finance.view}', 'and brings finance.view with it, never the others');
select is(tests.give('{finance.authorize,finance.expenses}'), 'ok', 'the same with the other two');
select is(tests.held(), '{finance.authorize,finance.expenses,finance.view}', 'recording is not among them');
select is(tests.give('{trips.view}'), 'ok', 'the principal takes them away');
select is(tests.held(), '{trips.view}', 'and none is left');
select is(tests.try(p.n, format('select public.set_logistics_employee_permissions(%L, ''{finance.view}'')', tests.id(2)), p.aal),
  '42501:', p.who || ' does not give keys')
from (values (2, 'aal2', 'the employee'), (8, 'aal2', 'another employee'), (6, 'aal2', 'the admin'), (4, 'aal2', 'a client'),
             (1, 'aal1', 'the principal without the second factor')) p (n, aal, who);

-- ---------------------------------------------------------------------------
-- What each key opens
-- ---------------------------------------------------------------------------
select is(tests.opens(1), array(select name from tests.calls order by name), 'the principal opens everything');
select is(tests.opens(8), '{}', 'an employee with every other permission opens nothing of Finanzas');
select is(tests.opens(3), '{}', 'a deactivated employee with every key opens nothing');
select is(tests.opens(n), '{}', who || ' opens nothing') from (values (4, 'a client'), (5, 'a Gerente'), (7, 'an operator')) x (n, who);
select is(tests.opens(1, 'aal1'), '{}', 'the principal without the second factor opens nothing');
select is(
  (select array_agg(c.name order by c.name) from tests.calls c where tests.try_anon(c.call) <> '42501'), null, 'anon opens nothing');

select is(tests.give('{finance.view}'), 'ok', 'finance.view');
select is(tests.opens(2), tests.names('{finance.view}'), 'opens every read and no write');
select is(tests.opens(2, 'aal1'), '{}', 'not without the second factor (L-D7)');
select is(tests.give(array['finance.view', k]), 'ok', k) from unnest(array['finance.record']) k;
select is(tests.opens(2), tests.names('{finance.view,finance.record}'), 'records payments, and neither authorizes nor writes costs');
select is(tests.give('{finance.expenses}'), 'ok', 'finance.expenses');
select is(tests.opens(2), tests.names('{finance.view,finance.expenses}'), 'writes costs and budgets, and no payment');
select is(tests.give('{finance.authorize}'), 'ok', 'finance.authorize');
select is(tests.opens(2), tests.names('{finance.view,finance.authorize}'), 'decides quick pays, and records nothing');

-- A key of action without finance.view (a row written by hand) opens nothing.
delete from public.logistics_permissions where user_id = tests.id(2);
insert into public.logistics_permissions (user_id, perm) values
  (tests.id(2), 'finance.record'), (tests.id(2), 'finance.expenses'), (tests.id(2), 'finance.authorize');
select is(tests.opens(2), '{}', 'the keys of action open nothing without finance.view');

-- The tables: read with finance.view, written by nobody; the ledger and its payments stay closed.
select is(tests.give('{finance.record,finance.expenses,finance.authorize}'), 'ok', 'every key of Finanzas');
select is(tests.sees(2, $$ select 1 from public.finance_expenses where description = 'M1b' $$), 1, 'finance.view reads the expenses');
select is(tests.sees(2, $$ select 1 from public.finance_fixed_costs where name = 'Renta M1b' $$), 1, 'and the fixed costs');
select is(tests.sees(8, 'select 1 from public.finance_expenses') + tests.sees(8, 'select 1 from public.finance_fixed_costs')
  + tests.sees(8, 'select 1 from public.finance_budgets'), 0, 'without it, no row of the three tables');
select is(tests.sees(2, 'select 1 from public.freight_ledgers') + tests.sees(2, 'select 1 from public.freight_payments')
  + tests.sees(2, 'select 1 from public.trips') + tests.sees(2, 'select 1 from public.loads')
  + tests.sees(2, 'select 1 from public.companies') + tests.sees(2, 'select 1 from public.logistics_staff where user_id <> auth.uid()'), 0,
  'Finanzas opens no ledger, payment, trip, load, company or team row');
select is(tests.try(2, $$ insert into public.finance_expenses (spent_on, amount_cents, kind) values (current_date, 1, 'fuel') $$), '42501:',
  'nobody writes the tables directly');
select is(tests.try(2, c), '42501:', 'what is not delegated stays closed: ' || split_part(split_part(c, 'public.', 2), '(', 1))
from unnest(array[
  'select count(*) from public.logistics_team()', 'select public.logistics_min_margin()',
  'select public.set_logistics_min_margin(1)', 'select count(*) from public.logistics_margin_approvals_inbox()',
  format('select public.admin_record_freight_payment(%L, ''client_to_fulmis'', 1, current_date, ''X1'')', tests.val('t1')),
  format('select public.admin_approve_quick_pay(%L, true)', tests.val('t2'))]) c;

-- ---------------------------------------------------------------------------
-- The shared rule: no door of its own, and the same answer through both
-- ---------------------------------------------------------------------------
select ok(
  not has_function_privilege(r, 'public.freight_record_payment(uuid, public.freight_payment_direction, bigint, date, text, text)', 'execute'),
  r || ' cannot call the shared rule') from unnest(array['anon', 'authenticated', 'service_role']) r;
select is(tests.try(6, format($$ select public.logistics_record_freight_payment(%L, 'client_to_fulmis', 1, current_date, 'X1') $$, tests.val('t1'))),
  '42501:', 'the admin keeps his own door');

create function tests.pay(p_trip text, p_direction text, p_amount bigint, p_ref text, p_paid_on text default 'public.freight_today()')
returns text
language sql
as $$ select format('%L, %L, %s, %s, %L', tests.val(p_trip), p_direction, coalesce(p_amount::text, 'null'), p_paid_on, p_ref) $$;

select is((tests.both(args))[2], (tests.both(args))[1], 'same answer through both doors: ' || what)
from (values
  (tests.pay('t1', 'client_to_fulmis', 0, 'R1'), 'an amount of zero'),
  (tests.pay('t1', 'client_to_fulmis', null, 'R1'), 'no amount'),
  (tests.pay('t1', 'client_to_fulmis', 1000001, 'R1'), 'more than what is owed'),
  (tests.pay('t1', 'client_to_fulmis', 100, 'R-1'), 'a wrong reference'),
  (tests.pay('t1', 'client_to_fulmis', 100, 'R1', 'public.freight_today() + 1'), 'a date in the future'),
  (tests.pay('t1', 'client_to_fulmis', 100, 'R1', 'public.freight_today() - 60'), 'a date before the trip'),
  (tests.pay('t1', 'fulmis_to_carrier', 100, 'R1'), 'the carrier before the client paid'),
  (tests.pay('t4', 'client_to_fulmis', 100, 'R1'), 'a cancelled trip'),
  (tests.pay('t1', 'client_to_fulmis', 100, 'R1'), 'a good payment')
) x (args, what);
select is(tests.both(tests.pay('t1', 'fulmis_to_carrier', 100, 'R1')),
  array_fill('55000: the client has not paid this trip yet'::text, array[2]), 'and it is the rule: the carrier waits for the client');
select is(tests.both(tests.pay('t1', 'client_to_fulmis', 1000001, 'R1')),
  array_fill('22023: the payment is more than what is owed'::text, array[2]), 'and nobody records more than what is owed');
select is(tests.both(tests.pay('t1', 'client_to_fulmis', 100, 'R1')), array_fill('P0099: undo'::text, array[2]), 'a good payment passes both');

-- ---------------------------------------------------------------------------
-- An employee records; the ledger, the notices and the audit say so
-- ---------------------------------------------------------------------------
create function tests.recordable(p_n integer)
returns text
language sql
as $$ select tests.run(p_n, $q$ select string_agg(v.name || ' ' || r.direction || ' ' || r.owed_cents, ', ' order by v.name, r.direction::text)
  from public.logistics_finance_recordable(null, 100) r join tests.vals v on v.id = r.trip_id and v.name ~ '^t[0-9]$' $q$) $$;

select is(tests.recordable(2),
  't1 client_to_fulmis 1000000, t2 client_to_fulmis 1000000, t3 client_to_fulmis 1000000',
  'before any payment only the clients can be recorded, and never the cancelled trip');
select is(tests.try(2, format('select public.logistics_record_freight_payment(%s)', tests.pay('t3', 'client_to_fulmis', 400000, 'M1BC1'))), 'ok',
  'the employee records part of what a client owes');
select is(tests.ledger(tests.val('t3')), 'pending/400000/pending/0', 'the ledger counts it and stays open');
select is(tests.try(2, format('select public.logistics_record_freight_payment(%s)', tests.pay('t3', 'client_to_fulmis', 400000, 'm1b c1'))), 'ok',
  'the same reference, amount and date again is the same payment');
select is(tests.ledger(tests.val('t3')), 'pending/400000/pending/0', 'and is not counted twice');
select is(tests.try(1, format('select public.logistics_record_freight_payment(%s)', tests.pay('t1', 'client_to_fulmis', 400000, 'M1BC1'))), '23505:',
  'the reference of another trip is refused');
select is(tests.try(1, format('select public.logistics_record_freight_payment(%s)', tests.pay('t3', 'client_to_fulmis', 600000, 'M1BC2'))), 'ok',
  'the principal records the rest');
select is(tests.ledger(tests.val('t3')), 'paid/1000000/scheduled/0', 'the client is paid up and the carrier is scheduled');
select is(tests.recordable(2),
  't1 client_to_fulmis 1000000, t2 client_to_fulmis 1000000, t3 fulmis_to_carrier 970000', 'now that carrier can be paid');
select is(tests.try(2, format('select public.logistics_record_freight_payment(%s)', tests.pay('t3', 'fulmis_to_carrier', 970000, 'M1BP1'))), 'ok',
  'the employee records what was sent to the carrier');
select is(tests.ledger(tests.val('t3')), 'paid/1000000/paid/970000', 'and the trip is settled');
select is((select string_agg(p.spei_reference || ' ' || coalesce(u.n::text, '?'), ', ' order by p.spei_reference)
           from public.freight_payments p join public.freight_ledgers f on f.id = p.ledger_id
           left join (values (1, tests.id(1)), (2, tests.id(2))) u (n, id) on u.id = p.recorded_by
           where f.trip_id = tests.val('t3')), 'M1BC1 2, M1BC2 1, M1BP1 2', 'each payment keeps who recorded it');
select is((select count(*)::integer from public.audit_log where table_name = 'freight_payments' and actor_id = tests.id(2) and action = 'insert'), 2,
  'audit_log has the two of the employee');
select is((select count(*)::integer from public.audit_log where table_name = 'freight_payments' and actor_id = tests.id(1) and action = 'insert'), 1,
  'and the one of the principal');
select is(tests.run(1, format($$ select count(*) from public.logistics_employee_activity(%L, 'finance') where table_name = 'freight_payments'
    and after_data ->> 'spei_reference' in ('M1BC1', 'M1BP1') $$, tests.id(2))), '2',
  'the principal reads them in the history of the employee, under Finanzas');
select is(tests.notices(5, 'freight_payment_received') > 0, true, 'the carrier is told of its payment, as when the admin records it');
select is(tests.run(2, format($$ select string_agg(spei_reference || ' ' || recorded_by_name, ', ' order by spei_reference)
    from public.logistics_finance_payments(100) where trip_id = %L and spei_reference in ('M1BC1', 'M1BP1') $$, tests.val('t3'))),
  'M1BC1 José Cobros, M1BP1 José Cobros', 'the list says who recorded each one');

-- ---------------------------------------------------------------------------
-- The notices follow the keys
-- ---------------------------------------------------------------------------
select is(tests.give('{finance.view}'), 'ok', 'an employee who only sees Finanzas');
select is(tests.try(5, format('select public.request_quick_pay(%L, 250)', tests.val('t2'))), 'ok', 'a carrier asks for a quick pay');
select is(tests.notices(1, 'quick_pay_requested'), 1, 'the principal is told');
select is(tests.notices(6, 'quick_pay_requested'), 1, 'and the admin');
select is(tests.notices(2, 'quick_pay_requested') + tests.notices(3, 'quick_pay_requested') + tests.notices(8, 'quick_pay_requested'), 0,
  'no employee without finance.authorize is');
select is(tests.recordable(1), 't1 client_to_fulmis 1000000, t2 client_to_fulmis 1000000', 'a request still to decide cannot be paid');
select is(tests.try(1, format('select public.logistics_reject_quick_pay(%L, ''No'')', tests.val('t2'))), 'ok', 'it is rejected');
select is(tests.give('{finance.authorize}'), 'ok', 'now the employee may authorize');
select is(tests.try(5, format('select public.request_quick_pay(%L, 250)', tests.val('t2'))), 'ok', 'the carrier asks again');
select is(tests.notices(2, 'quick_pay_requested'), 1, 'and the employee is told');
select is(tests.sees(2, $$ select 1 from public.notifications where type = 'quick_pay_requested' $$), 1, 'and reads it');
delete from public.logistics_permissions where user_id = tests.id(2) and perm = 'finance.view';
select is(tests.sees(2, $$ select 1 from public.notifications where type = 'quick_pay_requested' $$), 0,
  'a finance.authorize left without finance.view by hand does not read it');
select is((select count(*)::integer from public.logistics_recipients('finance.authorize') r (u) where r.u = tests.id(2)), 0,
  'nor is told of the next one');
select is(tests.give('{finance.authorize}'), 'ok', 'giving it again brings finance.view back');
select is(tests.try(2, format('select public.logistics_approve_quick_pay(%L)', tests.val('t2'))), 'ok', 'the employee approves it');
select is((select quick_pay_approved_by from public.freight_ledgers where trip_id = tests.val('t2')), tests.id(2), 'with their name on it');
select is(tests.recordable(1), 't1 client_to_fulmis 1000000, t2 client_to_fulmis 1000000, t2 fulmis_to_carrier 945750',
  'an approved quick pay can be recorded before the client pays, less its fee');
select is(tests.try(2, format('select public.logistics_record_freight_payment(%s)', tests.pay('t2', 'fulmis_to_carrier', 945750, 'M1BP2'))), '42501:',
  'authorizing does not let them record it');

select is(tests.give('{finance.view}'), 'ok', 'the principal takes finance.authorize away');
select is(tests.sees(2, $$ select 1 from public.notifications where type = 'quick_pay_requested' $$), 0, 'the notice they had is hidden');

update public.freight_ledgers set client_due_on = public.freight_today() - 1, client_status = 'invoiced' where trip_id = tests.val('t1');
select set_config('request.jwt.claims', '', true);
select ok(public.process_freight_due() >= 1, 'a client goes past its date');
-- Only this trip: the demo seed has clients past their date too.
select is((select string_agg(w.n || '=' || (select count(*) from public.notifications n
    where n.user_id = tests.id(w.n) and n.type = 'freight_overdue' and n.data ->> 'tripId' = tests.val('t1')::text), ' ' order by w.n)
  from (values (1), (2), (3), (8)) w(n)), '1=1 2=1 3=0 8=0', 'the overdue payment reaches the principal and who sees Finanzas');

-- ---------------------------------------------------------------------------
-- What the screen reads instead of trips and loads
-- ---------------------------------------------------------------------------
update public.loads set brokered = true where id = (select load_id from public.trips where id = tests.val('t3'));
select is(tests.run(2, format('select count(*) from public.logistics_finance_trip_options() where trip_id = %L', tests.val('t3'))), '1',
  'a brokered trip can be chosen for an expense');
select is(tests.run(2, format('select count(*) from public.logistics_finance_trip_options() where trip_id = %L', tests.val('t1'))), '0',
  'a direct one is not Logística''s');
select ok(tests.run(2, $$ select count(*) from public.logistics_finance_outcomes(public.freight_today() - 2, public.freight_today())
    where kind = 'trip' and delivered_at is not null $$)::integer >= 1, 'the deliveries of the period reach an employee with finance.view');
select is(tests.try(2, $$ select count(*) from public.logistics_finance_outcomes(current_date, current_date - 60) $$), '22023:', 'a range backwards is refused');

-- ---------------------------------------------------------------------------
-- Deactivating ends it
-- ---------------------------------------------------------------------------
select is(tests.give('{finance.record,finance.expenses,finance.authorize}'), 'ok', 'with every key of Finanzas');
select is(tests.try(1, format('select public.deactivate_logistics_employee(%L)', tests.id(2))), 'ok', 'the principal deactivates the employee');
select is(tests.opens(2), '{}', 'and nothing of Finanzas opens, with the session still valid');

select * from finish();
rollback;
