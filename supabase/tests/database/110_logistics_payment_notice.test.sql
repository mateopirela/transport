-- M1 · Pagos por autorizar: el aviso de pago rápido al principal (L-D2).
--   * request_quick_pay avisa (`quick_pay_requested`) a los admins, como antes, y
--     ahora también al principal de Logística, con el neto rápido y la tarifa,
--     marcado `logistics: true`;
--   * a un empleado solo con finance.authorize (M1b, 138_logistics_finance_access):
--     ni con todos los demás permisos, ni desactivado; sin las llaves de
--     Finanzas tampoco puede llamar a las RPC de pagos;
--   * una solicitud rechazada y pedida otra vez avisa otra vez;
--   * quitarle el rol al principal borra estos avisos con los demás de Logística;
--   * el principal decide (aprueba y rechaza) y el cliente, el transportista y el
--     operador no.
begin;
create extension if not exists pgtap with schema extensions;
-- This file has direct loads, as those published before N-D4 closed
-- publish_load: the owner of the tables publishes them.
create function pg_temp.publish_direct(p_load_id uuid) returns void language sql security definer set search_path = ''
as $$ update public.loads set status = 'published', published_at = now() where id = p_load_id $$;

select plan(30);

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
  values (tests.id(p_n), 'authenticated', 'authenticated', 'm1-' || p_n || '@m1.test', now(),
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
-- Fixtures. Users: 1 principal (JP) · 2 employee with every other permission ·
-- 3 deactivated employee · 4 client · 5 Gerente of the carrier · 6 admin ·
-- 7 operator · 8 employee without permissions.
-- ---------------------------------------------------------------------------
select tests.new_user(n, r) from (values
  (1, 'shipper'), (2, 'logistics_employee'), (3, 'logistics_employee'), (4, 'shipper'), (5, 'manager'),
  (6, 'shipper'), (7, 'operator'), (8, 'logistics_employee')) u (n, r);
update public.profiles set role = 'logistics', role_before_logistics = 'shipper' where id = tests.id(1);
update public.profiles set role = 'admin' where id = tests.id(6);

insert into public.logistics_staff (user_id, invited_by) values (tests.id(2), tests.id(1)), (tests.id(8), tests.id(1));
insert into public.logistics_permissions (user_id, perm, granted_by)
select tests.id(2), k.perm, tests.id(1) from public.logistics_permission_keys k
where k.tab <> 'finance';
insert into public.logistics_staff (user_id, invited_by, active, deactivated_at, deactivated_by)
values (tests.id(3), tests.id(1), false, now(), tests.id(1));
insert into public.logistics_permissions (user_id, perm, granted_by)
select tests.id(3), k.perm, tests.id(1) from public.logistics_permission_keys k
where k.tab <> 'finance';

insert into public.companies (id, type, legal_name, rfc, status, payment_terms_days) values
  ('c1000000-0000-4000-8000-000000000004', 'shipper', 'Envíos M1 SA de CV', 'ERA050505GH5', 'approved', 30);
insert into public.companies (id, type, legal_name, rfc, status) values
  ('c1000000-0000-4000-8000-000000000005', 'carrier', 'Fletes M1 SA de CV', 'FQP040404CD4', 'approved');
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

-- One trip of $10,000: the carrier gets 97 % ($9,700), 2.5 % of that is the quick pay fee ($242.50).
insert into tests.vals values ('t1', tests.trip(1000000));
select tests.deliver(tests.val('t1'), 1, 5);
select tests.carrier_cfdi(tests.val('t1'));

-- Before the request nobody has the notice.
select is((select count(*) from public.notifications where type = 'quick_pay_requested')::integer, 0,
  'no quick pay notice before the request');

select is(tests.try(5, format('select public.request_quick_pay(%L, 250)', tests.val('t1'))), 'ok',
  'the Gerente of the carrier asks for the quick pay');

create function tests.notices(p_n integer)
returns integer
language sql
stable
as $$ select count(*)::integer from public.notifications n where n.user_id = tests.id(p_n) and n.type = 'quick_pay_requested' $$;

-- ---------------------------------------------------------------------------
-- Who is told
-- ---------------------------------------------------------------------------
select is(tests.notices(1), 1, 'the principal gets the notice');
select is(tests.notices(6), 1, 'the admin still gets his');
select is(tests.notices(2) + tests.notices(3) + tests.notices(8), 0,
  'no employee does: not with every other permission, not deactivated, not without any');
select is(tests.notices(4) + tests.notices(5) + tests.notices(7), 0, 'nor the client, the carrier or the operator');
select is((select count(*) from public.notifications n join public.profiles p on p.id = n.user_id
           where n.type = 'quick_pay_requested' and p.role not in ('admin', 'logistics'))::integer, 0,
  'only admins and principals get a row, whoever else is in the database');

select is(
  (select data ->> 'tripId' || '/' || (data ->> 'amountCents') || '/' || (data ->> 'feeBps') || '/' || (data ->> 'logistics')
   from public.notifications where user_id = tests.id(1) and type = 'quick_pay_requested'),
  tests.val('t1') || '/945750/250/true',
  'the principal''s notice carries the trip, the quick net, the fee and the logistics mark');
select is((select data ? 'logistics' from public.notifications where user_id = tests.id(6) and type = 'quick_pay_requested'),
  false, 'the admin''s notice stays as it was, without the mark');

select is(public.logistics_notice_perm('quick_pay_requested'), 'finance.authorize',
  'only finance.authorize opens the notice for an employee (logistics_notice_perm)');
select is(tests.sees(1, $$ select 1 from public.notifications where type = 'quick_pay_requested' $$), 1,
  'the principal reads it');
select is(tests.sees(2, $$ select 1 from public.notifications where type = 'quick_pay_requested' $$), 0,
  'an employee with every other permission reads none');

-- A notice an employee was somehow given is still hidden (the restrictive policy) and never e-mailed.
insert into public.notifications (user_id, type, data)
select tests.id(2), 'quick_pay_requested', data from public.notifications
where user_id = tests.id(1) and type = 'quick_pay_requested';
select is(tests.sees(2, $$ select 1 from public.notifications where type = 'quick_pay_requested' $$), 0,
  'even a row written for an employee stays hidden from them');
delete from public.notifications where user_id = tests.id(2) and type = 'quick_pay_requested';

-- ---------------------------------------------------------------------------
-- The payment RPCs refuse an employee without the keys of Finanzas
-- ---------------------------------------------------------------------------
select is(tests.denied($$ select * from public.logistics_payment_inbox() $$), tests.refused(),
  'the inbox: not an employee without the keys of Finanzas, nor the rest');
select is(tests.denied($$ select * from public.logistics_quick_pay_exposure() $$), tests.refused(),
  'the exposure: not an employee without the keys of Finanzas, nor the rest');
select is(tests.denied(format($$ select public.logistics_approve_quick_pay(%L) $$, tests.val('t1'))), tests.refused(),
  'approving: not an employee without the keys of Finanzas, nor the rest');
select is(tests.denied(format($$ select public.logistics_reject_quick_pay(%L, 'No') $$, tests.val('t1'))), tests.refused(),
  'rejecting: not an employee without the keys of Finanzas, nor the rest');
select is(tests.try(8, $$ select * from public.logistics_payment_inbox() $$), '42501:',
  'an employee without permissions neither');
select is((select carrier_status::text from public.freight_ledgers where trip_id = tests.val('t1')), 'quick_pay_requested',
  'after all the refusals the request still waits');

-- ---------------------------------------------------------------------------
-- The principal sees the request and decides
-- ---------------------------------------------------------------------------
select is(tests.run(1, $$ select count(*) from public.logistics_payment_inbox() where kind = 'quick_pay_request' $$), '1',
  'the principal sees the request in the inbox');
select is(tests.try(1, format($$ select public.logistics_reject_quick_pay(%L, 'Falta la factura') $$, tests.val('t1'))), 'ok',
  'the principal rejects it with a reason');
select is(tests.run(1, $$ select count(*) from public.logistics_payment_inbox() where kind = 'quick_pay_request' $$), '0',
  'it leaves the inbox');
select is(tests.try(5, format('select public.request_quick_pay(%L, 250)', tests.val('t1'))), 'ok',
  'the carrier asks again');
select is(tests.notices(1), 2, 'and the principal is told again');
select is(tests.notices(2) + tests.notices(3) + tests.notices(8), 0, 'still no employee');
select is(tests.try(1, format($$ select public.logistics_approve_quick_pay(%L) $$, tests.val('t1'))), 'ok',
  'the principal approves the second request');
select is(tests.run(1, $$ select count(*) from public.logistics_payment_inbox() where kind = 'scheduled' $$), '1',
  'it is authorized and waits to be sent');

-- ---------------------------------------------------------------------------
-- Taking the role away takes the notices
-- ---------------------------------------------------------------------------
select is(tests.try(6, format($$ select public.admin_set_logistics(%L, false) $$, tests.id(1))), 'ok',
  'the admin takes the role of principal away');
select is(tests.notices(1), 0, 'the principal''s quick pay notices go with the role');
select is(tests.notices(6), 2, 'the admin keeps his');

select * from finish();
rollback;
