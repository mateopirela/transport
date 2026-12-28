-- O1 · Anular un cobro o un pago mal registrado (docs/decisiones.md, O-D1 a O-D6):
--   * lo hacen el principal de Logística (con segundo factor) y el admin; ningún
--     empleado, tampoco con todas las claves de Finanzas, ni las partes;
--   * el registro original no cambia: queda una fila aparte con motivo, autor y
--     fecha, y no se anula dos veces;
--   * saldos, estados, pago rápido, factura, flujo, listas y avisos lo siguen, y
--     la misma clave SPEI se puede registrar otra vez con los datos correctos.
-- Dos sesiones a la vez: 54_freight_ledger_concurrency.
begin;
create extension if not exists pgtap with schema extensions;
create function pg_temp.publish_direct(p_load_id uuid) returns void language sql security definer set search_path = ''
as $$ update public.loads set status = 'published', published_at = now() where id = p_load_id $$;

select plan(102);

-- ---------------------------------------------------------------------------
-- Helpers (rolled back with the transaction)
-- ---------------------------------------------------------------------------
create schema tests;
grant usage on schema tests to authenticated, anon, service_role;

create function tests.id(p_n integer)
returns uuid
language sql
immutable
as $$ select ('a1430000-0000-4000-8000-' || lpad(p_n::text, 12, '0'))::uuid $$;

create function tests.new_user(p_n integer, p_role text)
returns void
language sql
as $$
  insert into auth.users (id, aud, role, email, email_confirmed_at, raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
  values (tests.id(p_n), 'authenticated', 'authenticated', 'o1-' || p_n || '@o1.test', now(),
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
    'e1430000-0000-4000-8000-00000000000a'))::uuid;
  v_trip := tests.run(4, format('select public.accept_offer(%L)', v_offer))::uuid;
  return v_trip;
end;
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


-- The arguments of a payment dated p_ago days ago.
create function tests.pay(p_n integer, p_trip text, p_direction text, p_amount bigint, p_reference text, p_ago integer default 0)
returns text
language sql
as $$
  select tests.try(p_n, format('select public.%s(%L, %L, %s, public.freight_today() - %s, %L)',
    case when p_n = 6 then 'admin_record_freight_payment' else 'logistics_record_freight_payment' end,
    tests.val(p_trip), p_direction, p_amount, p_ago, p_reference))
$$;

-- The last payment recorded with a reference.
create function tests.payment(p_reference text)
returns uuid
language sql
stable
security definer
as $$ select id from public.freight_payments where spei_reference = p_reference order by created_at desc, ctid desc limit 1 $$;

create function tests.reverse(p_n integer, p_reference text, p_reason text default 'Se registró por error', p_aal text default 'aal2')
returns text
language sql
as $$ select tests.try(p_n, format('select public.reverse_freight_payment(%L, %L)', tests.payment(p_reference), p_reason), p_aal) $$;

-- Both sides as someone reads them: statuses at read time.
create function tests.reads(p_trip text)
returns text
language sql
stable
as $$
  select public.freight_effective_client_status(client_status, client_due_on) || '/'
      || public.freight_effective_carrier_status(carrier_status, carrier_due_on, client_status)
  from public.freight_ledgers where trip_id = tests.val(p_trip)
$$;

create function tests.month_cash()
returns text
language sql
as $$ select tests.run(1, 'select collected_cents || ''/'' || carrier_paid_cents
  from public.logistics_finance_cashflow(public.freight_today(), public.freight_today())') $$;
grant execute on all functions in schema tests to authenticated, anon, service_role;

-- ---------------------------------------------------------------------------
-- Fixtures. Users: 1 principal (JP) · 2 an employee with every key · 4 client ·
-- 5 Gerente of the carrier · 6 admin · 7 operator.
-- ---------------------------------------------------------------------------
select tests.new_user(n, r) from (values
  (1, 'shipper'), (2, 'logistics_employee'), (4, 'shipper'), (5, 'manager'), (6, 'shipper'), (7, 'operator')) u (n, r);
update public.profiles set role = 'logistics', role_before_logistics = 'shipper' where id = tests.id(1);
update public.profiles set role = 'admin' where id = tests.id(6);
update public.profiles set full_name = 'JP Principal' where id = tests.id(1);
insert into public.logistics_staff (user_id, invited_by) values (tests.id(2), tests.id(1));
insert into public.logistics_permissions (user_id, perm, granted_by)
select tests.id(2), k.perm, tests.id(1) from public.logistics_permission_keys k;

insert into public.companies (id, type, legal_name, rfc, status, payment_terms_days) values
  ('c1430000-0000-4000-8000-000000000004', 'shipper', 'Envíos O1 SA de CV', 'ERA050505GH5', 'approved', 30);
insert into public.companies (id, type, legal_name, rfc, status) values
  ('c1430000-0000-4000-8000-000000000005', 'carrier', 'Fletes O1 SA de CV', 'FQP040404CD4', 'approved');
update public.profiles set company_id = ('c1430000-0000-4000-8000-' || right(id::text, 12))::uuid
where id in (tests.id(4), tests.id(5));
insert into tests.vals select 'bu', id from public.business_units where company_id = 'c1430000-0000-4000-8000-000000000005';
update public.profiles set company_id = 'c1430000-0000-4000-8000-000000000005' where id = tests.id(7);
insert into public.operators (id, company_id, business_unit_id, profile_id, full_name, license_type, license_expires_on)
values ('d1430000-0000-4000-8000-000000000006', 'c1430000-0000-4000-8000-000000000005', tests.val('bu'),
        tests.id(7), 'Óscar Pagos', 'E', public.freight_today() + 365);
insert into public.vehicles (id, company_id, business_unit_id, kind, plate, unit_type, capacity_kg) values
  ('e1430000-0000-4000-8000-00000000000a', 'c1430000-0000-4000-8000-000000000005', tests.val('bu'),
   'rigid', 'HLF1001', 'dry_van', 30000);
insert into public.documents (company_id, requirement_id, owner_type, owner_id, storage_path, status, expires_at)
select v.company_id, r.id, 'vehicle', v.id, v.company_id || '/vehicle/' || v.id || '/' || gen_random_uuid() || '.pdf',
       'approved', case when r.requires_expiry then now() + interval '1 year' end
from public.vehicles v cross join public.document_requirements r
where v.company_id = 'c1430000-0000-4000-8000-000000000005'
  and r.owner_type = 'vehicle' and r.is_required and r.archived_at is null;

-- Six trips of $10,000: the carrier gets $9,700. t6 is not delivered.
insert into tests.vals select 't' || n, tests.trip(1000000) from generate_series(1, 6) n;
update public.trips set created_at = now() - interval '60 days' where id in (select id from tests.vals where name ~ '^t[0-9]$');
update public.trips
set status = 'delivered', vehicle_id = 'e1430000-0000-4000-8000-00000000000a',
    operator_id = 'd1430000-0000-4000-8000-000000000006',
    assigned_at = now() - interval '4 days', started_at = now() - interval '3 days', delivered_at = now() - interval '2 days'
where id in (select id from tests.vals where name ~ '^t[1-5]$');
delete from public.notifications;
-- What the demo seed already has this month.
create temporary table cash_before as select tests.month_cash() as v;
grant select on cash_before to authenticated;
create function tests.cash()
returns text
language sql
as $$
  select (split_part(tests.month_cash(), '/', 1)::bigint - split_part(v, '/', 1)::bigint) || '/'
      || (split_part(tests.month_cash(), '/', 2)::bigint - split_part(v, '/', 2)::bigint) from cash_before
$$;

-- ---------------------------------------------------------------------------
-- The table
-- ---------------------------------------------------------------------------
select is((select relrowsecurity from pg_class where oid = 'public.freight_payment_reversals'::regclass), true, 'RLS is on');
select is((select array_agg(polname::text || ':' || polcmd::text) from pg_policy where polrelid = 'public.freight_payment_reversals'::regclass),
  '{freight_payment_reversals_select_admin:r}', 'with one policy, to read');
select is(tests.pay(1, 't1', 'client_to_fulmis', 400000, 'O1C1'), 'ok', 'a payment recorded by mistake');

-- Who may
select is(tests.reverse(n, 'O1C1', 'Motivo', aal), '42501:', who || ' cannot take it out')
from (values (2, 'aal2', 'an employee with every key'), (4, 'aal2', 'the client'), (5, 'aal2', 'the carrier'),
             (7, 'aal2', 'an operator'), (1, 'aal1', 'the principal without the second factor'),
             (6, 'aal1', 'the admin without the second factor')) x (n, aal, who);
select is(tests.try_anon(format('select public.reverse_freight_payment(%L, ''Motivo'')', tests.payment('O1C1'))), '42501', 'nor anon');
select is(tests.reverse(1, 'O1C1', reason), '22023:', 'a reason is required: ' || what)
from (values (null, 'null'), ('   ', 'blank'), (' ab ', 'two letters'), (repeat('x', 501), 'too long')) x (reason, what);
select is(tests.try(1, format('select public.reverse_freight_payment(%L, ''Motivo'')', gen_random_uuid())), 'P0002:', 'an unknown payment');
select is(tests.ledger(tests.val('t1')), 'pending/400000/pending/0', 'nothing of that moved the ledger');

-- ---------------------------------------------------------------------------
-- A partial payment
-- ---------------------------------------------------------------------------
select is(tests.pay(1, 't1', 'client_to_fulmis', 100000, 'O1C2'), 'ok', 'another part, this one right');
select is(tests.cash(), '500000/0', 'both are in the cash of the month');
create temporary table original as select to_jsonb(p) as row from public.freight_payments p where spei_reference = 'O1C1';
select is(tests.reverse(1, 'O1C1', '  Era de otro viaje '), 'ok', 'the principal takes the first one out');
select is((select to_jsonb(p) from public.freight_payments p where spei_reference = 'O1C1'), (select row from original), 'its row did not change');
select is(tests.ledger(tests.val('t1')), 'pending/100000/pending/0', 'only its amount leaves the balance');
select is(tests.cash(), '100000/0', 'and the cash of its month');
select is((select reason || '/' || (reversed_by = tests.id(1)) || '/' || (created_at is not null)
  from public.freight_payment_reversals where payment_id = tests.payment('O1C1')), 'Era de otro viaje/true/true',
  'with its reason, who did it and when');
select is((select count(*)::integer from public.audit_log where table_name = 'freight_payment_reversals'
  and action = 'insert' and actor_id = tests.id(1)), 1, 'it is audited');
select is(tests.reverse(1, 'O1C1'), '55000:already_reversed', 'it is not taken out twice');
select is(tests.reverse(6, 'O1C1'), '55000:already_reversed', 'by the admin neither');
select is(tests.ledger(tests.val('t1')), 'pending/100000/pending/0', 'and the balance moved once');

-- The table: the admin reads it, nobody writes it
select is(tests.sees(n, format('select 1 from public.freight_payment_reversals where payment_id = %L', tests.payment('O1C1'))), rows, who)
from (values (6, 1, 'the admin reads the correction'), (1, 0, 'the principal does not read the table'), (2, 0, 'nor an employee'),
             (4, 0, 'nor the client'), (5, 0, 'nor the carrier')) x (n, rows, who);
select is(tests.try(6, q), '42501:', 'the admin cannot ' || split_part(q, ' ', 1) || ' it directly')
from unnest(array[
  format('insert into public.freight_payment_reversals (payment_id, reason) values (%L, ''Motivo'')', tests.payment('O1C2')),
  'update public.freight_payment_reversals set reason = ''Otro''',
  'delete from public.freight_payment_reversals']) q;

-- What each one reads
select is(tests.run(1, $$ select string_agg(spei_reference || ':' || coalesce(reversal_reason || ' ' || reversed_by_name, '-'), ', ' order by spei_reference)
  from public.logistics_finance_payments(100) where spei_reference like 'O1C%' $$), 'O1C1:Era de otro viaje JP Principal, O1C2:-',
  'Finanzas lists both, one with its correction');
select is(tests.run(6, format($$ select string_agg((x ->> 'speiReference') || ':' || coalesce(x ->> 'reversalReason', '-'), ', ' order by x ->> 'speiReference')
  from public.admin_freight_ledger() l, jsonb_array_elements(l.payments) x where l.trip_id = %L $$, tests.val('t1'))),
  'O1C1:Era de otro viaje, O1C2:-', 'so does the admin');
select is(tests.run(4, format($$ select paid_cents || ' ' || (select string_agg(x ->> 'speiReference', ',') from jsonb_array_elements(payments) x)
  from public.shipper_freight_ledger() where trip_id = %L $$, tests.val('t1'))), '100000 O1C2', 'the client reads the one that counts, and its balance');

-- The same key again, with the right amount; and on another trip
select is(tests.pay(2, 't1', 'client_to_fulmis', 900000, 'O1C1'), 'ok', 'an employee records the right payment with the same key');
select is(tests.ledger(tests.val('t1')), 'paid/1000000/scheduled/0', 'and it counts');
select is((select count(*)::integer from public.freight_payments where spei_reference = 'O1C1'), 2, 'next to the wrong one');
select is(tests.pay(2, 't1', 'client_to_fulmis', 900000, 'O1C1'), 'ok', 'a retry finds it');
select is(tests.pay(1, 't2', 'client_to_fulmis', 900000, 'O1C1'), '23505:', 'the key of a payment that counts is still taken');
select throws_ok(format($$ insert into public.freight_payments (ledger_id, direction, amount_cents, paid_on, spei_reference)
  select ledger_id, direction, 1, paid_on, spei_reference from public.freight_payments where id = %L $$, tests.payment('O1C1')),
  '23505', null, 'also for a row written without the function');

-- ---------------------------------------------------------------------------
-- A full payment of the client
-- ---------------------------------------------------------------------------
select is(tests.reverse(6, 'O1C1'), 'ok', 'the admin takes out the payment that completed it');
select is(tests.ledger(tests.val('t1')), 'pending/100000/pending/0', 'the client owes again and the carrier is not scheduled');
select is(tests.pay(1, 't1', 'fulmis_to_carrier', 970000, 'O1X'), '55000:', 'so the carrier cannot be paid');

-- With the invoice of Fulmis, and past its date
select is(tests.pay(1, 't2', 'client_to_fulmis', 1000000, 'O1D1'), 'ok', 't2 is paid');
insert into public.freight_invoices (trip_id, direction, cfdi_uuid, issuer_rfc, receiver_rfc, total_cents, currency, issued_at, validation, xml_path, pdf_path)
values (tests.val('t2'), 'fulmis_to_client', gen_random_uuid(), 'FUL201015AB1', 'ERA050505GH5', 1000000, 'MXN', now(), 'validated',
        tests.val('t2') || '/fulmis_to_client/' || gen_random_uuid() || '.xml',
        tests.val('t2') || '/fulmis_to_client/' || gen_random_uuid() || '.pdf');
update public.freight_ledgers set client_due_on = public.freight_today() - 1, carrier_due_on = public.freight_today() - 1
where trip_id = tests.val('t2');
select is(tests.reverse(1, 'O1D1'), 'ok', 'its payment was wrong');
select is(tests.ledger(tests.val('t2')), 'invoiced/0/pending/0', 'it goes back to invoiced: the invoice still stands');
select is(tests.reads('t2'), 'overdue/on_hold', 'and everybody reads it overdue at once, and the carrier on hold');
select is(tests.run(1, format($$ select string_agg(kind || ' ' || open_cents || ' ' || status, ', ' order by kind)
  from public.logistics_finance_open_items() where trip_id = %L $$, tests.val('t2'))), 'payable 970000 on_hold, receivable 1000000 overdue',
  'as the open items and the Excel');
select set_config('request.jwt.claims', '', true);
select ok(public.process_freight_due() >= 2, 'the daily job marks it');
select is(tests.ledger(tests.val('t2')), 'overdue/0/on_hold/0', 'for good');
select is(tests.pay(1, 't2', 'client_to_fulmis', 300000, 'O1D2'), 'ok', 'a part is paid late');
select is(tests.reverse(1, 'O1D2'), 'ok', 'and taken out');
select is(tests.ledger(tests.val('t2')), 'overdue/0/on_hold/0', 'an overdue trip stays overdue and on hold');

-- ---------------------------------------------------------------------------
-- The carrier's payments
-- ---------------------------------------------------------------------------
select is(tests.pay(1, 't3', 'client_to_fulmis', 1000000, 'O1E1'), 'ok', 't3 is paid');
select is(tests.pay(1, 't3', 'fulmis_to_carrier', 700000, 'O1E2'), 'ok', 'and its carrier, in two parts');
select is(tests.pay(1, 't3', 'fulmis_to_carrier', 270000, 'O1E3'), 'ok', 'the second one');
select is(tests.ledger(tests.val('t3')), 'paid/1000000/paid/970000', 'settled');
select is(tests.reverse(1, 'O1E3', 'Lo reclamó Cliente Secreto'), 'ok', 'the second part was wrong');
select is(tests.ledger(tests.val('t3')), 'paid/1000000/scheduled/700000', 'the carrier is owed that part, scheduled');
select is(tests.notices(5, 'freight_payment_reversed'), 1, 'the Gerente is told');
select is((select data ->> 'amountCents' || '/' || (data ->> 'direction') || '/' || (data::text like '%Secreto%')
  from public.notifications where user_id = tests.id(5) and type::text = 'freight_payment_reversed'), '270000/fulmis_to_carrier/false',
  'of the amount, never of the reason');
select is(tests.notices(4, 'freight_payment_reversed'), 0, 'the client is told of none of its own, as with the payments (N-D6)');
select is(tests.run(5, format($$ select pending_cents || ' ' || (select string_agg(x ->> 'speiReference', ',') from jsonb_array_elements(payments) x)
  from public.carrier_freight_ledger() where trip_id = %L $$, tests.val('t3'))), '270000 O1E2', 'Cobranza shows what is left and the payment that counts');
-- The client's payment is wrong too, with money already sent.
select is(tests.reverse(1, 'O1E1'), 'ok', 'then the client''s payment is taken out');
select is(tests.ledger(tests.val('t3')), 'pending/0/pending/700000', 'what was sent stays, and the rest waits for the client');
select is(tests.pay(1, 't3', 'client_to_fulmis', 1000000, 'O1E1'), 'ok', 'recorded right');
select is(tests.pay(1, 't3', 'fulmis_to_carrier', 270000, 'O1E3'), 'ok', 'and the carrier''s part');
select is(tests.ledger(tests.val('t3')), 'paid/1000000/paid/970000', 'settled again');
select is(tests.reverse(1, 'O1E1'), 'ok', 'a wrong client''s payment after the carrier was paid in full');
select is(tests.ledger(tests.val('t3')), 'pending/0/paid/970000', 'the carrier stays paid');
select is(tests.reverse(1, 'O1E3'), 'ok', 'and that one wrong too');
select is(tests.ledger(tests.val('t3')), 'pending/0/pending/700000', 'waits for the client');

-- ---------------------------------------------------------------------------
-- Quick pay
-- ---------------------------------------------------------------------------
select tests.carrier_cfdi(tests.val('t4'));
select is(tests.pay(1, 't4', 'client_to_fulmis', 200000, 'O1F1'), 'ok', 't4: the client pays a part');
select is(tests.try(5, format('select public.request_quick_pay(%L, 250)', tests.val('t4'))), 'ok', 'the carrier asks for the quick pay');
select is(tests.reverse(1, 'O1F1'), 'ok', 'the part was wrong');
select is(tests.ledger(tests.val('t4')), 'pending/0/quick_pay_requested/0', 'the request still waits');
select is(tests.pay(1, 't4', 'client_to_fulmis', 1000000, 'O1F2'), 'ok', 'the client pays in full: the request is withdrawn');
select is(tests.reverse(1, 'O1F2'), 'ok', 'that payment was wrong');
select is(tests.ledger(tests.val('t4')), 'pending/0/pending/0', 'the carrier waits as before');
select is(tests.try(5, format('select public.request_quick_pay(%L, 250)', tests.val('t4'))), 'ok', 'and may ask again');
create temporary table exposure as select public.freight_quick_pay_exposure_cents() as v;
select is(tests.try(1, format('select public.logistics_approve_quick_pay(%L, true)', tests.val('t4'))), 'ok', 'it is approved');
select is(tests.pay(1, 't4', 'client_to_fulmis', 1000000, 'O1F3'), 'ok', 'the client pays');
select is(public.freight_quick_pay_exposure_cents() - (select v from exposure), 0::bigint, 'nothing is exposed');
select is(tests.pay(1, 't4', 'fulmis_to_carrier', 945750, 'O1F4'), 'ok', 'the carrier gets its net less the fee');
select is(tests.reverse(1, 'O1F3'), 'ok', 'the client''s payment was wrong');
select is(tests.ledger(tests.val('t4')), 'pending/0/paid/945750', 'the quick pay already made stays');
select is(public.freight_quick_pay_exposure_cents() - (select v from exposure), 945750::bigint, 'and is exposed again');
select is(tests.reverse(1, 'O1F4'), 'ok', 'so was the carrier''s');
select is(tests.ledger(tests.val('t4')), 'pending/0/scheduled/0', 'its quick pay is still approved, so it can be recorded');
select is(tests.pay(1, 't4', 'fulmis_to_carrier', 945750, 'O1F4'), 'ok', 'and it is');

-- ---------------------------------------------------------------------------
-- A cancelled trip
-- ---------------------------------------------------------------------------
select is(tests.pay(1, 't6', 'client_to_fulmis', 300000, 'O1G1'), 'ok', 't6: a part');
select is(tests.pay(1, 't6', 'client_to_fulmis', 200000, 'O1G2'), 'ok', 'and another');
update public.trips set status = 'cancelled', cancelled_at = now(), cancellation_reason = 'x', cancellation_reason_code = 'other',
  cancelled_by_side = 'shipper' where id = tests.val('t6');
select is((select needs_review from public.freight_ledgers where trip_id = tests.val('t6')), true, 'cancelled with payments: to review');
select is(tests.reverse(1, 'O1G1'), 'ok', 'one was wrong');
select is(tests.ledger(tests.val('t6')) || (select needs_review from public.freight_ledgers where trip_id = tests.val('t6')),
  'cancelled/200000/cancelled/0true', 'it stays cancelled and to review');
select is(tests.reverse(1, 'O1G2'), 'ok', 'so was the other');
select is(tests.ledger(tests.val('t6')) || (select needs_review from public.freight_ledgers where trip_id = tests.val('t6')),
  'cancelled/0/cancelled/0false', 'without money there is nothing to review');

-- Every balance is the sum of the payments that count.
select is((select count(*)::integer from public.freight_ledgers f
  cross join lateral (
    select coalesce(sum(p.amount_cents) filter (where p.direction = 'client_to_fulmis'), 0) as client,
           coalesce(sum(p.amount_cents) filter (where p.direction = 'fulmis_to_carrier'), 0) as carrier
    from public.freight_payments p where p.ledger_id = f.id
      and not exists (select 1 from public.freight_payment_reversals r where r.payment_id = p.id)) s
  where f.trip_id in (select id from tests.vals) and (f.client_paid_cents <> s.client or f.carrier_paid_cents <> s.carrier)),
  0, 'every balance adds up');

select * from finish();
rollback;
