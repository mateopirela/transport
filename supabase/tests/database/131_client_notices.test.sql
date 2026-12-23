-- N6 · The client's notices at the minimum (N-D6): client_notice_allowed says
-- which ones, the trigger of public.notifications enforces it for the clients
-- only, and the flow of a load tells the client of its quote, its carrier, the
-- four steps of the trip, the incidents and what Logística writes about one.
begin;
create extension if not exists pgtap with schema extensions;
select plan(31);

-- ---------------------------------------------------------------------------
-- Helpers (rolled back with the transaction)
-- ---------------------------------------------------------------------------
create schema tests;
grant usage on schema tests to authenticated, anon;

create function tests.id(p_n integer)
returns uuid
language sql
immutable
as $$ select ('a1310000-0000-4000-8000-' || lpad(p_n::text, 12, '0'))::uuid $$;

create function tests.new_user(p_n integer, p_role text)
returns void
language sql
as $$
  insert into auth.users (id, aud, role, email, email_confirmed_at, raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
  values (tests.id(p_n), 'authenticated', 'authenticated', 'n6-' || p_n || '@n6.test', now(),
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

create table tests.vals (name text primary key, id uuid);
grant select, insert on tests.vals to authenticated;

create function tests.val(p_name text)
returns uuid
language sql
stable
as $$ select id from tests.vals where name = p_name $$;

create function tests.keep(p_name text, p_n integer, p_sql text)
returns void
language sql
as $$ insert into tests.vals values (p_name, tests.run(p_n, p_sql)::uuid); $$;

create function tests.payload()
returns jsonb
language sql
stable
as $$
  select jsonb_build_object(
    'origin', jsonb_build_object('address', 'Av. Constitución 100', 'city', 'Monterrey', 'state', 'Nuevo León',
                                 'lat', 25.6866, 'lng', -100.3161),
    'destination', jsonb_build_object('address', 'Blvd. Venustiano Carranza 200', 'city', 'Saltillo',
                                      'state', 'Coahuila', 'lat', 25.4383, 'lng', -100.9737),
    'pickupWindow', jsonb_build_object('start', now() + interval '1 day', 'end', now() + interval '1 day 4 hours'),
    'deliveryWindow', jsonb_build_object('start', now() + interval '2 days', 'end', now() + interval '2 days 6 hours'),
    'cargoType', 'palletized', 'description', 'Tarimas L7', 'weightKg', 8000, 'unitType', 'dry_van',
    'specialRequirements', jsonb_build_array(), 'proposedPriceCents', 1150000
  );
$$;

-- The notices user p_n has, oldest first: the type, or the step of a trip.
create function tests.told(p_n integer)
returns text
language sql
as $$
  select coalesce(string_agg(
    case when type = 'trip_status_changed' then data ->> 'eventType' else type::text end, ',' order by created_at, id), '')
  from public.notifications where user_id = tests.id(p_n);
$$;

-- A step of the trip, as record_trip_event leaves it.
create function tests.step(p_event public.trip_event_type, p_to public.trip_status)
returns void
language sql
as $$
  insert into public.trip_events (trip_id, event_type, from_status, to_status, occurred_at, actor_id, actor_role)
  values (tests.val('trip'), p_event, (select status from public.trips where id = tests.val('trip')), p_to, now(),
          tests.id(3), 'manager');
$$;

grant execute on all functions in schema tests to authenticated, anon;

-- ---------------------------------------------------------------------------
-- Fixtures: 1 S client · 2 T its colleague · 3 M Gerente of the carrier ·
-- 4 L principal of Logística · 5 Z admin · 6 R another client · 7 O operator
-- ---------------------------------------------------------------------------
select tests.new_user(n, r) from (values
  (1, 'shipper'), (2, 'shipper'), (3, 'manager'), (4, 'shipper'), (5, 'shipper'), (6, 'shipper'),
  (7, 'operator')) u (n, r);
update public.profiles set role = 'logistics', role_before_logistics = 'shipper' where id = tests.id(4);
update public.profiles set role = 'admin' where id = tests.id(5);
insert into public.companies (id, type, legal_name, rfc, status) values
  ('c1310000-0000-4000-8000-000000000001', 'shipper', 'Envíos N6 SA de CV', 'ENS050505GH5', 'approved'),
  ('c1310000-0000-4000-8000-000000000003', 'carrier', 'Fletes N6 SA de CV', 'FNS040404CD4', 'approved'),
  ('c1310000-0000-4000-8000-000000000006', 'shipper', 'Otros Envíos N6 SA de CV', 'OEN050505GH9', 'approved');
-- One at a time: the first of a client company is its main administrator (N8).
update public.profiles set company_id = 'c1310000-0000-4000-8000-000000000001' where id = tests.id(1);
update public.profiles set company_id = 'c1310000-0000-4000-8000-000000000001' where id = tests.id(2);
update public.profiles set company_id = 'c1310000-0000-4000-8000-000000000003' where id in (tests.id(3), tests.id(7));
update public.profiles set company_id = 'c1310000-0000-4000-8000-000000000006' where id = tests.id(6);
-- N8: the colleague, with every permission.
insert into public.client_permissions (user_id, perm)
select m.user_id, k.perm from public.client_members m cross join public.client_permission_keys k
where not m.is_principal and m.user_id in (tests.id(1), tests.id(2));
insert into public.vehicles (id, company_id, kind, plate, unit_type, capacity_kg) values
  ('e1310000-0000-4000-8000-000000000001', 'c1310000-0000-4000-8000-000000000003', 'rigid', 'HN61301', 'dry_van', 30000);
insert into public.documents (company_id, requirement_id, owner_type, owner_id, storage_path, status, expires_at)
select v.company_id, r.id, 'vehicle', v.id, v.company_id || '/vehicle/' || v.id || '/' || gen_random_uuid() || '.pdf',
       'approved', now() + interval '1 year'
from public.vehicles v cross join public.document_requirements r
where v.id = 'e1310000-0000-4000-8000-000000000001'
  and r.owner_type = 'vehicle' and r.is_required and r.archived_at is null;

-- ---------------------------------------------------------------------------
-- The rule
-- ---------------------------------------------------------------------------
select set_eq(
  $$ select t::text from unnest(enum_range(null::public.notification_type)) t
     where public.client_notice_allowed(t, '{}'::jsonb) $$,
  $$ values ('brokered_load_quoted'), ('offer_received'), ('counter_offer_received'), ('brokered_load_contracted'),
            ('offer_accepted'), ('incident_reported'), ('document_rejected'), ('correction_requested'),
            ('document_expiring'), ('cargo_insurance_missing'), ('company_approved'), ('company_rejected'),
            ('client_admin_transferred') $$,
  'of every type there is, only the ones of N-D6 and the decision on the account');
select set_eq(
  $$ select e::text from unnest(enum_range(null::public.trip_event_type)) e
     where public.client_notice_allowed('trip_status_changed', jsonb_build_object('eventType', e)) $$,
  $$ values ('assigned'), ('departed'), ('unloading_finished'), ('cancelled') $$,
  'of the steps of a trip, the ones that change what the client sees');
select ok(not public.client_notice_allowed('trip_status_changed', null), 'a notice without data is not told');
select ok(public.client_notice_allowed('chat_message', '{"fromLogistics": true}'), 'a message of Logística is told');
select ok(not public.client_notice_allowed('chat_message', '{"fromLogistics": false}'), 'any other message is not');
select ok(
  not has_function_privilege(r, 'public.client_notice_allowed(public.notification_type, jsonb)', 'execute')
  and not has_function_privilege(r, 'public.notifications_keep_client_minimum()', 'execute')
  and not has_function_privilege(r, 'public.notify_client_incident()', 'execute'),
  r || ' calls none of the functions')
from unnest(array['anon', 'authenticated']) r;

-- ---------------------------------------------------------------------------
-- The trigger: the clients only, whoever writes the notice
-- ---------------------------------------------------------------------------
create function tests.all_types(p_n integer)
returns integer
language plpgsql
as $$
declare
  v integer;
begin
  insert into public.notifications (user_id, type, data)
  select tests.id(p_n), t, '{"probe": true}' from unnest(enum_range(null::public.notification_type)) t;
  select count(*) into v from public.notifications where user_id = tests.id(p_n);
  delete from public.notifications where user_id = tests.id(p_n);
  return v;
end;
$$;
select is(tests.all_types(1), 13, 'a client keeps the thirteen allowed types');
select is(tests.all_types(n), array_length(enum_range(null::public.notification_type), 1), who || ' is told of every type, as before')
from (values (3, 'a Gerente'), (4, 'Logística'), (5, 'an admin'), (7, 'an operator')) x (n, who);
delete from public.notifications where user_id::text like 'a1310000-%';

-- ---------------------------------------------------------------------------
-- The flow of a load
-- ---------------------------------------------------------------------------
select tests.keep('load', 1, 'select public.request_brokered_load(tests.payload(), null)');
select tests.run(4, 'select public.admin_quote_brokered_load(tests.val(''load''), 1200000, 1080000)');
select is(tests.told(1), 'brokered_load_quoted', 'the client is told of its quote');
select tests.run(4, 'select public.admin_quote_brokered_load(tests.val(''load''), 1250000, 1080000)');
select is(tests.told(1), 'brokered_load_quoted,brokered_load_quoted', 'and of the modified one');
select tests.run(1, 'select public.approve_brokered_quote(tests.val(''load''), 1250000)');
select tests.keep('offer', 3,
  'select public.make_offer(tests.val(''load''), 1080000, null, ''e1310000-0000-4000-8000-000000000001'')');
delete from public.notifications where user_id::text like 'a1310000-%';
select tests.keep('trip', 4, 'select public.accept_offer(tests.val(''offer''))');
select set_eq(
  $$ select type::text from public.notifications where user_id = tests.id(1) $$,
  $$ values ('brokered_load_contracted'), ('cargo_insurance_missing') $$,
  'a carrier is assigned: that, and the insurance the trip lacks');

-- What is not told any more: shared documents, trip documents, payments.
delete from public.notifications where user_id::text like 'a1310000-%';
select public.notify_documents_shared(t, 3) from public.trips t where t.id = tests.val('trip');
insert into public.trip_documents (trip_id, kind, storage_path, file_name, uploaded_by)
values (tests.val('trip'), 'carta_porte', tests.val('trip') || '/a1310000-0000-4000-8000-0000000000f2.pdf', 'cp.pdf', tests.id(3));
select public.notify_company('c1310000-0000-4000-8000-000000000001', 'shipper', t, '{}')
from unnest(array['freight_overdue', 'freight_payment_received', 'document_approved']::public.notification_type[]) t;
select is(tests.told(1), '', 'nothing of documents of the trip, payments or approvals');

-- The steps.
select tests.step('assigned', 'assigned');
select tests.step('departed', 'en_route_to_pickup');
select tests.step('arrived_at_pickup', 'at_pickup');
select tests.step('loading_started', 'loading');
select tests.step('loading_finished', 'in_transit');
select tests.step('arrived_at_delivery', 'at_delivery');
select tests.step('unloading_started', 'unloading');
select tests.step('unloading_finished', 'delivered');
select tests.step('delivery_confirmed', 'closed');
select set_eq(
  $$ select data ->> 'eventType' from public.notifications
     where user_id = tests.id(1) and type = 'trip_status_changed' and data ->> 'audience' = 'shipper' $$,
  $$ values ('assigned'), ('departed'), ('unloading_finished') $$,
  'the client is told of three of the nine steps, marked as its own');
select is(
  (select count(*)::int from public.notifications where user_id = tests.id(3) and type = 'trip_status_changed'), 9,
  'the Gerente, of the nine, as before');
select ok(
  not exists (select 1 from public.notifications where user_id = tests.id(3) and data ? 'audience'),
  'without the mark of the client');

-- Incidents.
delete from public.notifications where user_id::text like 'a1310000-%';
select tests.keep('incident', 3,
  'select public.report_incident(tests.val(''trip''), ''delay'', ''Fila larga en la caseta'')');
select is(tests.told(1), 'incident_reported', 'the client is told of a delay the carrier reports');
select is(
  (select data - 'audience' from public.notifications where user_id = tests.id(1)),
  jsonb_build_object('tripId', tests.val('trip'), 'incidentId', tests.val('incident'), 'kind', 'delay',
                     'loadId', tests.val('load'), 'originCity', 'Monterrey', 'destinationCity', 'Saltillo'),
  'with its kind and its trip, never the description');
select is(tests.told(2), 'incident_reported', 'so is its colleague');
select is(tests.told(6), '', 'and never another client');
select is(tests.told(3), '', 'nor who reported it');
delete from public.notifications where user_id::text like 'a1310000-%';
select tests.run(1, 'select public.report_incident(tests.val(''trip''), ''cargo_damage'', ''Caja golpeada'')');
select is(tests.told(1), '', 'the client who reports one is not told of it');
select is(tests.told(2), 'incident_reported', 'its colleague is');

-- The chat.
delete from public.notifications where user_id::text like 'a1310000-%';
insert into tests.vals select 'chat', id from public.conversations where trip_id = tests.val('trip') and kind = 'trip';
select tests.run(3, 'select public.send_message(tests.val(''chat''), ''Ya vamos'')');
select is(tests.told(1), '', 'a message of the carrier is no notice for the client');
select tests.run(4, 'select public.logistics_post_trip_message(tests.val(''trip''), ''Estamos al tanto'')');
select is(tests.told(1), 'chat_message', 'one of Logística about the incident is');
select ok(
  exists (select 1 from public.notifications where user_id = tests.id(3) and type = 'chat_message')
  and not exists (select 1 from public.notifications where user_id = tests.id(3) and data ? 'fromLogistics'),
  'and the Gerente is told as before');

-- ---------------------------------------------------------------------------
-- The company's documents
-- ---------------------------------------------------------------------------
delete from public.notifications where user_id::text like 'a1310000-%';
insert into public.documents (id, company_id, requirement_id, owner_type, owner_id, storage_path)
select ('b1310000-0000-4000-8000-00000000000' || n)::uuid, 'c1310000-0000-4000-8000-000000000001', r.id, 'company',
       'c1310000-0000-4000-8000-000000000001', 'c1310000-0000-4000-8000-000000000001/' || n || '.pdf'
from public.document_requirements r cross join generate_series(1, 2) n where r.code = 'tax_status_certificate';
select tests.run(5, 'select public.review_document(''b1310000-0000-4000-8000-000000000001'', ''approve'')');
select is(tests.told(1), '', 'an approved document is no notice');
select tests.run(5, 'select public.review_document(''b1310000-0000-4000-8000-000000000002'', ''reject'', ''Ilegible'')');
select is(tests.told(1), 'document_rejected', 'one to correct is');

select * from finish();
rollback;
