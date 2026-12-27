-- T1 · Cobranza only for the Gerente (D53). One check per path a Coordinador
-- had into the carrier's collection, each next to the Gerente's (who keeps
-- it) and with the strongest case: the Coordinador A who negotiated the trip
-- and runs its business unit.
--   1. freight_invoices (the policy);
--   2. the files of the `invoices` bucket;
--   3. uploading the carrier's CFDI (check and record, as the Edge Function);
--   4. carrier_freight_ledger();
--   5. the tables freight_ledgers and freight_payments;
--   6. request_quick_pay();
--   7. carrier_quick_pay_fee_bps();
--   8. the collection notifications: who is told from now on;
--   9. the ones already delivered: no longer readable.
-- And what does not change: the Coordinador still sees the trips of their
-- unit (D19) and gets every other notification.
-- The flows end to end (payments, the daily job, the quick pay decisions)
-- are in 53_freight_ledger, 56_freight_invoices and 59_quick_pay.
begin;
create extension if not exists pgtap with schema extensions;
-- This file has direct loads, as those published before N-D4 closed
-- publish_load: the owner of the tables publishes them.
create function pg_temp.publish_direct(p_load_id uuid) returns void language sql security definer set search_path = ''
as $$ update public.loads set status = 'published', published_at = now() where id = p_load_id $$;

select plan(36);

-- ---------------------------------------------------------------------------
-- Test helpers (rolled back with the transaction)
-- ---------------------------------------------------------------------------
create schema tests;
grant usage on schema tests to authenticated, service_role;

create function tests.new_user(p_id uuid, p_role text)
returns void
language sql
as $$
  insert into auth.users (id, aud, role, email, email_confirmed_at, raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
  values (p_id, 'authenticated', 'authenticated', p_id::text || '@t1cob.test', now(),
          case when p_role = 'operator' then '{"provisioned_by": "redeem-invitation"}'::jsonb end,
          jsonb_build_object('role', p_role, 'phone', '+525500000000'), now(), now());
$$;

create function tests.login(p_id uuid)
returns void
language sql
as $$
  select set_config('request.jwt.claims', jsonb_build_object('sub', p_id, 'role', 'authenticated', 'aal', 'aal2')::text, true);
$$;

create table tests.vals (name text primary key, id uuid);
grant select, insert on tests.vals to authenticated, service_role;

create function tests.val(p_name text)
returns uuid
language sql
stable
as $$ select id from tests.vals where name = p_name $$;

-- A contracted trip MTY → Saltillo: p_shipper publishes, p_offerer offers
-- p_amount with p_vehicle and p_shipper accepts. Returns the trip.
create function tests.trip(p_shipper uuid, p_offerer uuid, p_vehicle uuid, p_amount bigint)
returns uuid
language plpgsql
as $$
declare
  v_load uuid;
  v_offer uuid;
  v_trip uuid;
begin
  perform tests.login(p_shipper);
  execute 'set local role authenticated';
  v_load := public.create_load(jsonb_build_object(
    'origin', jsonb_build_object('address', 'Av. Constitución 100', 'city', 'Monterrey', 'state', 'Nuevo León',
                                 'lat', 25.6866, 'lng', -100.3161),
    'destination', jsonb_build_object('address', 'Blvd. Venustiano Carranza 200', 'city', 'Saltillo',
                                      'state', 'Coahuila', 'lat', 25.4383, 'lng', -100.9737),
    'pickupWindow', jsonb_build_object('start', now() + interval '1 day', 'end', now() + interval '1 day 4 hours'),
    'deliveryWindow', jsonb_build_object('start', now() + interval '2 days', 'end', now() + interval '2 days 6 hours'),
    'cargoType', 'palletized', 'description', 'Tarimas', 'weightKg', 8000, 'unitType', 'dry_van',
    'specialRequirements', jsonb_build_array(), 'proposedPriceCents', p_amount
  ));
  perform pg_temp.publish_direct(v_load);
  perform tests.login(p_offerer);
  v_offer := public.make_offer(v_load, p_amount, null, p_vehicle);
  perform tests.login(p_shipper);
  v_trip := public.accept_offer(v_offer);
  execute 'reset role';
  return v_trip;
end;
$$;

-- Runs p_sql as p_uid: its first value as text, or the SQLSTATE of its error.
create function tests.as_user(p_uid uuid, p_sql text)
returns text
language plpgsql
as $$
declare
  v text;
begin
  perform tests.login(p_uid);
  execute 'set local role authenticated';
  begin
    execute p_sql into v;
  exception when others then
    execute 'reset role';
    return sqlstate;
  end;
  execute 'reset role';
  return v;
end;
$$;

-- check_freight_invoice_service for the carrier's CFDI of p_trip uploaded by
-- p_user, as the Edge Function (service role): 'ok' or the SQLSTATE.
create function tests.upload(p_fn text, p_user uuid, p_trip uuid)
returns text
language plpgsql
as $$
begin
  perform set_config('request.jwt.claims', '{"role": "service_role"}', true);
  execute 'set local role service_role';
  begin
    if p_fn = 'check' then
      perform public.check_freight_invoice_service(
        p_user, p_trip, 'carrier_to_fulmis', gen_random_uuid(), 'FCO040404CD4', 'XAXX010101000', 970000, 'MXN');
    else
      perform public.record_freight_invoice_service(
        p_user, p_trip, 'carrier_to_fulmis', gen_random_uuid(), 'FCO040404CD4', 'XAXX010101000', 970000, 'MXN',
        (now() at time zone 'America/Mexico_City')::timestamp,
        p_trip || '/carrier_to_fulmis/' || gen_random_uuid() || '.xml', null);
    end if;
  exception when others then
    execute 'reset role';
    return sqlstate;
  end;
  execute 'reset role';
  return 'ok';
end;
$$;

-- Who got a notification of p_type about the fixtures' company, as letters.
create function tests.told(p_type text)
returns text
language sql
stable
as $$
  select coalesce(string_agg(u.letter, '' order by u.letter), '')
  from public.notifications n
  join (values ('a7700000-0000-4000-8000-000000000003'::uuid, 'M'), ('a7700000-0000-4000-8000-000000000004', 'A'),
               ('a7700000-0000-4000-8000-000000000005', 'B'), ('a7700000-0000-4000-8000-000000000006', 'O'))
       as u(id, letter) on u.id = n.user_id
  where n.type::text = p_type and n.data ->> 'probe' = 't1';
$$;

grant execute on all functions in schema tests to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Fixtures. Users a77…: 01 S shipper, 03 M manager, 04 A coordinator of unit
-- A, 05 B coordinator of unit B, 06 O operator (unit A), 08 Z admin.
-- ---------------------------------------------------------------------------
select tests.new_user('a7700000-0000-4000-8000-000000000001', 'shipper');
select tests.new_user('a7700000-0000-4000-8000-000000000003', 'manager');
select tests.new_user('a7700000-0000-4000-8000-000000000004', 'coordinator');
select tests.new_user('a7700000-0000-4000-8000-000000000005', 'coordinator');
select tests.new_user('a7700000-0000-4000-8000-000000000006', 'operator');
select tests.new_user('a7700000-0000-4000-8000-000000000008', 'shipper');
update public.profiles set role = 'admin' where id = 'a7700000-0000-4000-8000-000000000008';

insert into public.companies (id, type, legal_name, rfc, status, payment_terms_days) values
  ('c7700000-0000-4000-8000-000000000001', 'shipper', 'Envíos Cobranza SA de CV', 'ECO050505GH5', 'approved', 30);
insert into public.companies (id, type, legal_name, rfc, status) values
  ('c7700000-0000-4000-8000-000000000002', 'carrier', 'Fletes Cobranza SA de CV', 'FCO040404CD4', 'approved');
update public.profiles set company_id = 'c7700000-0000-4000-8000-000000000001'
where id = 'a7700000-0000-4000-8000-000000000001';
update public.profiles set company_id = 'c7700000-0000-4000-8000-000000000002'
where id in ('a7700000-0000-4000-8000-000000000003', 'a7700000-0000-4000-8000-000000000004',
             'a7700000-0000-4000-8000-000000000005', 'a7700000-0000-4000-8000-000000000006');

update public.business_units set name = 'Unidad A' where company_id = 'c7700000-0000-4000-8000-000000000002';
insert into tests.vals select 'bu_a', id from public.business_units where company_id = 'c7700000-0000-4000-8000-000000000002';
insert into public.business_units (id, company_id, name)
values ('b7700000-0000-4000-8000-00000000000b', 'c7700000-0000-4000-8000-000000000002', 'Unidad B');
insert into public.business_unit_coordinators (business_unit_id, company_id, profile_id) values
  (tests.val('bu_a'), 'c7700000-0000-4000-8000-000000000002', 'a7700000-0000-4000-8000-000000000004'),
  ('b7700000-0000-4000-8000-00000000000b', 'c7700000-0000-4000-8000-000000000002', 'a7700000-0000-4000-8000-000000000005');

insert into public.operators (id, company_id, business_unit_id, profile_id, full_name, license_type, license_expires_on) values
  ('d7700000-0000-4000-8000-000000000006', 'c7700000-0000-4000-8000-000000000002', tests.val('bu_a'),
   'a7700000-0000-4000-8000-000000000006', 'Óscar Cobranza', 'E', current_date + 365);
insert into public.vehicles (id, company_id, business_unit_id, kind, plate, unit_type, capacity_kg) values
  ('e7700000-0000-4000-8000-00000000000a', 'c7700000-0000-4000-8000-000000000002', tests.val('bu_a'),
   'rigid', 'HCO7701', 'dry_van', 30000);
insert into public.documents (company_id, requirement_id, owner_type, owner_id, storage_path, status, expires_at)
select v.company_id, r.id, 'vehicle', v.id, v.company_id || '/vehicle/' || v.id || '/' || gen_random_uuid() || '.pdf',
       'approved', case when r.requires_expiry then now() + interval '1 year' end
from public.vehicles v
cross join public.document_requirements r
where v.company_id = 'c7700000-0000-4000-8000-000000000002'
  and r.owner_type = 'vehicle' and r.is_required and r.archived_at is null;

-- Two trips of $10,000 (3 %: $9,700 net) in unit A, both negotiated by the
-- Coordinador A. Trip 1 is delivered and has the carrier's CFDI (validated,
-- as the Edge Function leaves it with Fulmis' RFC set) and its XML.
insert into tests.vals select 'trip' || i, tests.trip('a7700000-0000-4000-8000-000000000001',
  'a7700000-0000-4000-8000-000000000004', 'e7700000-0000-4000-8000-00000000000a', 1000000)
from generate_series(1, 2) as i;
update public.trips
set status = 'delivered', vehicle_id = 'e7700000-0000-4000-8000-00000000000a',
    operator_id = 'd7700000-0000-4000-8000-000000000006', assigned_at = now(), started_at = now(), delivered_at = now()
where id = tests.val('trip1');
insert into public.freight_invoices (
  trip_id, direction, cfdi_uuid, issuer_rfc, receiver_rfc, total_cents, currency, issued_at, validation, xml_path
)
select tests.val('trip1'), 'carrier_to_fulmis', gen_random_uuid(), 'FCO040404CD4', 'FUL201015AB1',
       f.carrier_net_cents, 'MXN', now(), 'validated', tests.val('trip1') || '/carrier_to_fulmis/f7700000-0000-4000-8000-000000000001.xml'
from public.freight_ledgers f where f.trip_id = tests.val('trip1');
insert into storage.objects (bucket_id, name, metadata)
values ('invoices', tests.val('trip1') || '/carrier_to_fulmis/f7700000-0000-4000-8000-000000000001.xml', '{"mimetype": "application/xml", "size": 2048}');

-- ---------------------------------------------------------------------------
-- D19 does not change: the Coordinador still runs the trips of their unit
-- ---------------------------------------------------------------------------
select is(tests.as_user('a7700000-0000-4000-8000-000000000004', 'select count(*) from public.trips'), '2',
  'the Coordinador A still sees the two trips of unit A');
select is(tests.as_user('a7700000-0000-4000-8000-000000000005', 'select count(*) from public.trips'), '0',
  'and the Coordinador B none of them');

-- ---------------------------------------------------------------------------
-- 1. and 2. Invoices and their files
-- ---------------------------------------------------------------------------
select is(tests.as_user('a7700000-0000-4000-8000-000000000003', 'select count(*) from public.freight_invoices'), '1',
  '1. the Gerente reads the carrier''s invoice');
select is(tests.as_user('a7700000-0000-4000-8000-000000000004', 'select count(*) from public.freight_invoices'), '0',
  '1. the Coordinador of the trip''s unit reads no invoice');
select is(
  tests.as_user('a7700000-0000-4000-8000-000000000003',
    $$ select count(*) from storage.objects where bucket_id = 'invoices' $$), '1',
  '2. the Gerente reads its XML in the bucket');
select is(
  tests.as_user('a7700000-0000-4000-8000-000000000004',
    $$ select count(*) from storage.objects where bucket_id = 'invoices' $$), '0',
  '2. the Coordinador reads no file of the bucket');

-- ---------------------------------------------------------------------------
-- 3. Uploading the carrier's CFDI (trip 2 has none yet)
-- ---------------------------------------------------------------------------
select is(tests.upload('check', 'a7700000-0000-4000-8000-000000000004', tests.val('trip2')), '42501',
  '3. the Coordinador cannot have a CFDI checked for the trip');
select is(tests.upload('record', 'a7700000-0000-4000-8000-000000000004', tests.val('trip2')), '42501',
  '3. nor registered');
select is(
  (select count(*)::int from public.freight_invoices where trip_id = tests.val('trip2')), 0,
  '3. and nothing was registered');
select is(tests.upload('check', 'a7700000-0000-4000-8000-000000000003', tests.val('trip2')), 'ok',
  '3. the Gerente can');

-- ---------------------------------------------------------------------------
-- 4. and 5. The ledger
-- ---------------------------------------------------------------------------
select is(
  tests.as_user('a7700000-0000-4000-8000-000000000003', 'select count(*) from public.carrier_freight_ledger()'), '2',
  '4. the Gerente reads Cobranza: the two trips');
select is(
  tests.as_user('a7700000-0000-4000-8000-000000000004', 'select count(*) from public.carrier_freight_ledger()'), '0',
  '4. the Coordinador A reads nothing of it, not even the trips they negotiated');
select is(
  tests.as_user('a7700000-0000-4000-8000-000000000005', 'select count(*) from public.carrier_freight_ledger()'), '0',
  '4. nor the Coordinador B');
select is(tests.as_user('a7700000-0000-4000-8000-000000000004', 'select count(*) from public.freight_ledgers'), '0',
  '5. the table of ledgers gives the Coordinador no row');
select is(tests.as_user('a7700000-0000-4000-8000-000000000004', 'select count(*) from public.freight_payments'), '0',
  '5. nor the table of payments');
select is(
  tests.as_user('a7700000-0000-4000-8000-000000000004',
    $$ select count(*) from public.platform_settings where key like 'freight.%' $$), '0',
  '5. nor the freight settings (commission, quick pay fee)');

-- ---------------------------------------------------------------------------
-- 6. and 7. Quick pay
-- ---------------------------------------------------------------------------
select is(tests.as_user('a7700000-0000-4000-8000-000000000004', 'select public.carrier_quick_pay_fee_bps()'), '42501',
  '7. the Coordinador does not read the quick pay fee');
select is(tests.as_user('a7700000-0000-4000-8000-000000000003', 'select public.carrier_quick_pay_fee_bps()'), '250',
  '7. the Gerente does');
select is(
  tests.as_user('a7700000-0000-4000-8000-000000000004',
    format('select public.request_quick_pay(%L, 250)', tests.val('trip1'))), '42501',
  '6. the Coordinador of the trip''s unit cannot ask for the quick pay');
select is(
  (select carrier_status::text from public.freight_ledgers where trip_id = tests.val('trip1')), 'pending',
  '6. and the ledger did not change');
select is(
  tests.as_user('a7700000-0000-4000-8000-000000000005',
    format('select public.request_quick_pay(%L, 250)', tests.val('trip1'))), '42501',
  '6. nor a Coordinador of another unit');
select is(
  tests.as_user('a7700000-0000-4000-8000-000000000003',
    format($$ select public.request_quick_pay(%L, 250) ->> 'quickNetCents' $$, tests.val('trip1'))), '945750',
  '6. the Gerente asks for it');

-- ---------------------------------------------------------------------------
-- 8. Who is told from now on (notify_carrier_staff, with the unit of the trip)
-- ---------------------------------------------------------------------------
select set_config('request.jwt.claims', '', true);
select public.notify_carrier_staff('c7700000-0000-4000-8000-000000000002', tests.val('bu_a'), t::public.notification_type,
                                   '{"probe": "t1"}')
from unnest(array['freight_payment_received', 'freight_on_hold', 'freight_overdue', 'quick_pay_requested',
                  'quick_pay_approved', 'quick_pay_rejected', 'offer_accepted', 'trip_document_added']) t;
select is(tests.told('freight_payment_received'), 'M', '8. a payment received is told to the Gerente only');
select is(tests.told('freight_on_hold'), 'M', '8. a held payment, to the Gerente only');
select is(tests.told('quick_pay_approved'), 'M', '8. an approved quick pay, to the Gerente only');
select is(tests.told('quick_pay_rejected'), 'M', '8. a rejected quick pay, to the Gerente only');
select is(tests.told('freight_overdue') || tests.told('quick_pay_requested'), 'MM',
  '8. and so would the other collection types, if they were ever sent to a carrier');
select is(tests.told('offer_accepted'), 'AM',
  '8. an accepted offer still reaches the Gerente and the Coordinador of the unit, never the other unit');
select is(tests.told('trip_document_added'), 'AM', '8. and so does a trip document');
select results_eq(
  $$ select t::text from unnest(enum_range(null::public.notification_type)) t
     where public.is_collection_notification(t) order by 1 $$,
  $$ values ('freight_on_hold'), ('freight_overdue'), ('freight_payment_received'), ('freight_payment_reversed'),
            ('quick_pay_approved'), ('quick_pay_rejected'), ('quick_pay_requested') $$,
  '8. the collection types are the freight and quick pay ones, and nothing else');

-- ---------------------------------------------------------------------------
-- 9. The ones a Coordinador had already received
-- ---------------------------------------------------------------------------
insert into public.notifications (user_id, type, data) values
  ('a7700000-0000-4000-8000-000000000004', 'freight_payment_received', '{"probe": "old", "amountCents": 970000}'),
  ('a7700000-0000-4000-8000-000000000004', 'quick_pay_approved', '{"probe": "old", "amountCents": 945750}'),
  ('a7700000-0000-4000-8000-000000000004', 'freight_on_hold', '{"probe": "old", "amountCents": 970000}');
select is(
  tests.as_user('a7700000-0000-4000-8000-000000000004',
    $$ select count(*) from public.notifications where data ->> 'probe' = 'old' $$), '0',
  '9. the collection notifications a Coordinador already had are no longer readable');
select is(
  tests.as_user('a7700000-0000-4000-8000-000000000004',
    $$ select count(*) from public.notifications where public.is_collection_notification(type) $$), '0',
  '9. none of any collection type');
select is(
  tests.as_user('a7700000-0000-4000-8000-000000000004',
    $$ select string_agg(distinct type::text, ',' order by type::text) from public.notifications
       where data ->> 'probe' = 't1' $$), 'offer_accepted,trip_document_added',
  '9. their other notifications are');
select is(
  tests.as_user('a7700000-0000-4000-8000-000000000003',
    $$ select count(*) from public.notifications where public.is_collection_notification(type) and data ->> 'probe' = 't1' $$),
  '6', '9. the Gerente reads their collection notifications');
select is(
  (select count(*)::int from public.notifications
   where user_id = 'a7700000-0000-4000-8000-000000000004' and data ->> 'probe' = 'old'),
  3, '9. the rows stay: nothing is deleted');
select ok(
  (select bool_and(not c.polpermissive) from pg_policy c
   where c.polrelid = 'public.notifications'::regclass and c.polname = 'notifications_collection_not_for_coordinators'),
  '9. the policy is restrictive: it only narrows what each user reads of their own');

select * from finish();
rollback;
