-- L7 · Viajes de Logística (L-D1, L-D3, L-D8):
--   * what W2 closed is open again, only for Logística and only for the trips
--     of a brokered load: the principal and an employee with `trips.view` read
--     the trip, its events, evidence, incidents, positions, documents and
--     files; the client and the carrier of the trip read what they read, and
--     nobody else (another client, another carrier, an employee without the
--     key, a deactivated one, an employee without the second factor) reads
--     anything new;
--   * a trip of a direct load is not Logística's;
--   * the lists, the map, the detail and the incidents answer only to
--     `trips.view`, with the filters;
--   * cancelling: the principal or `trips.cancel`, only before "en tránsito",
--     with the effects of cancel_trip, audited;
--   * the chat: Logística reads the chat of the trip with `trips.chats` (the
--     principal always), never a negotiation nor the carrier's internal chat;
--     it writes only on an open incident; the participants know it is
--     supervised;
--   * the notices of the trip confirmed and of an incident reach the principal
--     and the employees with `trips.view`, not who did it.
begin;
create extension if not exists pgtap with schema extensions;

select plan(111);

create schema tests;
grant usage on schema tests to authenticated, anon;

create function tests.id(p_n integer)
returns uuid
language sql
immutable
as $$ select ('a9100000-0000-4000-8000-' || lpad(p_n::text, 12, '0'))::uuid $$;

create function tests.new_user(p_n integer, p_role text)
returns void
language sql
as $$
  insert into auth.users (id, aud, role, email, email_confirmed_at, raw_user_meta_data, created_at, updated_at)
  values (tests.id(p_n), 'authenticated', 'authenticated', 'l7-' || p_n || '@l7.test', now(),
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

create function tests.run_anon(p_sql text)
returns text
language plpgsql
as $$
declare
  v text;
begin
  perform set_config('request.jwt.claims', jsonb_build_object('role', 'anon')::text, true);
  execute 'set local role anon';
  execute p_sql into v;
  execute 'reset role';
  return v;
exception
  when others then
    execute 'reset role';
    raise;
end;
$$;

create function tests.sees(p_n integer, p_sql text, p_aal text default 'aal2')
returns integer
language sql
as $$ select tests.run(p_n, format('select count(*) from (%s) x', p_sql), p_aal)::integer; $$;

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

grant execute on all functions in schema tests to authenticated, anon;

-- ---------------------------------------------------------------------------
-- Fixtures: 1 P principal · 2 A employee with trips.view, trips.cancel and
-- trips.chats · 3 B employee with trips.view only · 4 C employee with
-- loads.view only · 5 D employee with trips.chats only · 6 S client · 7 M
-- Gerente of the carrier · 8 Z admin · 9 R another client · 10 K another
-- carrier · 11 X deactivated employee that still holds every key
-- ---------------------------------------------------------------------------
select tests.new_user(n, r) from (values
  (1, 'shipper'), (2, 'logistics_employee'), (3, 'logistics_employee'), (4, 'logistics_employee'),
  (5, 'logistics_employee'), (6, 'shipper'), (7, 'manager'), (8, 'shipper'), (9, 'shipper'),
  (10, 'manager'), (11, 'logistics_employee')) u (n, r);
update public.profiles set role = 'logistics', role_before_logistics = 'shipper' where id = tests.id(1);
update public.profiles set role = 'admin' where id = tests.id(8);

insert into public.companies (id, type, legal_name, rfc, status) values
  ('c9100000-0000-4000-8000-000000000006', 'shipper', 'Envíos L7 SA de CV', 'EWD050505GH5', 'approved'),
  ('c9100000-0000-4000-8000-000000000007', 'carrier', 'Fletes L7 SA de CV', 'FWD040404CD4', 'approved'),
  ('c9100000-0000-4000-8000-000000000009', 'shipper', 'Otros Envíos L7 SA de CV', 'OEN050505GH9', 'approved'),
  ('c9100000-0000-4000-8000-000000000010', 'carrier', 'Otros Fletes L7 SA de CV', 'OFL040404CD1', 'approved');
update public.profiles p set company_id = ('c9100000-0000-4000-8000-' || right(p.id::text, 12))::uuid
where p.id in (tests.id(6), tests.id(7), tests.id(9), tests.id(10));

-- The team: who holds which key. X is deactivated but its rows stay, to prove
-- that the flag alone closes the door.
insert into public.logistics_staff (user_id, invited_by, active, deactivated_at) values
  (tests.id(2), tests.id(1), true, null), (tests.id(3), tests.id(1), true, null),
  (tests.id(4), tests.id(1), true, null), (tests.id(5), tests.id(1), true, null),
  (tests.id(11), tests.id(1), false, now());
insert into public.logistics_permissions (user_id, perm, granted_by) values
  (tests.id(2), 'trips.view', tests.id(1)), (tests.id(2), 'trips.cancel', tests.id(1)),
  (tests.id(2), 'trips.chats', tests.id(1)),
  (tests.id(3), 'trips.view', tests.id(1)),
  (tests.id(4), 'loads.view', tests.id(1)),
  (tests.id(5), 'trips.chats', tests.id(1)),
  (tests.id(11), 'trips.view', tests.id(1)), (tests.id(11), 'trips.cancel', tests.id(1)),
  (tests.id(11), 'trips.chats', tests.id(1));

insert into public.vehicles (id, company_id, kind, plate, unit_type, capacity_kg) values
  ('e9100000-0000-4000-8000-000000000001', 'c9100000-0000-4000-8000-000000000007', 'rigid', 'HL78301', 'dry_van', 30000);
insert into public.documents (company_id, requirement_id, owner_type, owner_id, storage_path, status, expires_at)
select v.company_id, r.id, 'vehicle', v.id, v.company_id || '/vehicle/' || v.id || '/' || gen_random_uuid() || '.pdf',
       'approved', case when r.requires_expiry then now() + interval '1 year' end
from public.vehicles v cross join public.document_requirements r
where v.id = 'e9100000-0000-4000-8000-000000000001'
  and r.owner_type = 'vehicle' and r.is_required and r.archived_at is null;
insert into public.operators (id, company_id, profile_id, full_name)
values ('d9100000-0000-4000-8000-000000000001', 'c9100000-0000-4000-8000-000000000007', null, 'Óscar Operador');

-- A brokered load: the client asks, the principal quotes, the client agrees, the carrier offers, the
-- principal accepts: the trip (and the notices of it) are born with the team above.
select tests.keep('bl', 6, 'select public.request_brokered_load(tests.payload(), null)');
select tests.run(1, 'select public.admin_quote_brokered_load(tests.val(''bl''), 1200000, 1080000)');
select tests.run(6, 'select public.approve_brokered_quote(tests.val(''bl''), 1200000)');
select tests.keep('offer', 7,
  'select public.make_offer(tests.val(''bl''), 1080000, null, ''e9100000-0000-4000-8000-000000000001'')');
select tests.keep('trip', 1, 'select public.accept_offer(tests.val(''offer''))');

-- A direct load and its trip: the admin opens direct publishing for a moment.
update public.platform_settings set value = 'true'::jsonb where key = 'loads.direct_publishing';
select tests.keep('dl', 6, 'select public.create_load(tests.payload())');
select tests.run(6, 'select public.publish_load(tests.val(''dl''))');
update public.platform_settings set value = 'false'::jsonb where key = 'loads.direct_publishing';
select tests.keep('doffer', 7,
  'select public.make_offer(tests.val(''dl''), 1140000, null, ''e9100000-0000-4000-8000-000000000001'')');
select tests.keep('dtrip', 6, 'select public.accept_offer(tests.val(''doffer''))');

-- What the trips hold: a photo, a document, an open incident, a position and the files.
insert into public.trip_evidence (trip_id, stage, storage_path, sha256, captured_at, uploaded_by)
values (tests.val('trip'), 'pickup', tests.val('trip') || '/pickup/a9100000-0000-4000-8000-0000000000f1.jpg',
        repeat('ab', 32), now(), tests.id(7));
insert into public.trip_documents (trip_id, kind, storage_path, file_name, uploaded_by)
values (tests.val('trip'), 'carta_porte', tests.val('trip') || '/a9100000-0000-4000-8000-0000000000f2.pdf', 'cp.pdf', tests.id(7));
insert into storage.objects (bucket_id, name, owner_id, metadata) values
  ('evidence', tests.val('trip') || '/pickup/a9100000-0000-4000-8000-0000000000f1.jpg', tests.id(7), '{"size": 1}'),
  ('trip-documents', tests.val('trip') || '/a9100000-0000-4000-8000-0000000000f2.pdf', tests.id(7), '{"size": 1}'),
  ('evidence', tests.val('dtrip') || '/pickup/a9100000-0000-4000-8000-0000000000f3.jpg', tests.id(7), '{"size": 1}');
insert into public.trip_evidence (trip_id, stage, storage_path, sha256, captured_at, uploaded_by)
values (tests.val('dtrip'), 'pickup', tests.val('dtrip') || '/pickup/a9100000-0000-4000-8000-0000000000f3.jpg',
        repeat('cd', 32), now(), tests.id(7));
insert into public.trip_locations (trip_id, recorded_at, latitude, longitude)
values (tests.val('trip'), now() - interval '2 minutes', 25.60, -100.40),
       (tests.val('dtrip'), now() - interval '2 minutes', 25.61, -100.41);

-- ---------------------------------------------------------------------------
-- The notice of the trip confirmed (before any incident)
-- ---------------------------------------------------------------------------
select is(
  (select array_agg(user_id order by user_id) from public.notifications
   where type = 'trip_confirmed_logistics' and data ->> 'tripId' = tests.val('trip')::text
     and user_id::text like 'a9100000%'),
  array[tests.id(2), tests.id(3)],
  'the confirmed trip is told to the employees with trips.view, not to who accepted it, nor to who lacks the key'
);
select is(
  (select count(*)::int from public.notifications where type = 'trip_confirmed_logistics'
   and data ->> 'tripId' = tests.val('dtrip')::text),
  0, 'the trip of a direct load is told to nobody in Logística'
);
select ok(
  (select (data ->> 'brokered')::boolean and data ->> 'originCity' = 'Monterrey'
   from public.notifications where type = 'trip_confirmed_logistics' and user_id = tests.id(2)),
  'it carries the route and is marked brokered'
);

-- ---------------------------------------------------------------------------
-- Reading: who sees the trip and what it holds
-- ---------------------------------------------------------------------------
create table tests.trip_tables (tbl text, key text);
insert into tests.trip_tables values
  ('trips', 'id'), ('trip_events', 'trip_id'), ('trip_evidence', 'trip_id'), ('incidents', 'trip_id'),
  ('trip_locations', 'trip_id'), ('trip_documents', 'trip_id');

-- Rows of the brokered trip and of the direct one, per table, as user p_n.
create function tests.trip_rows(p_n integer, p_trip text, p_aal text default 'aal2')
returns integer
language plpgsql
as $$
declare
  v integer := 0;
  t record;
begin
  for t in select * from tests.trip_tables loop
    v := v + tests.sees(p_n, format('select 1 from public.%I where %I = %L', t.tbl, t.key, tests.val(p_trip)), p_aal);
  end loop;
  return v;
end;
$$;
grant execute on function tests.trip_rows(integer, text, text) to authenticated;

select is(tests.run(1, $$ select count(*) from public.trips where id = tests.val('trip') $$)::int, 1,
  'the principal reads the brokered trip');
select cmp_ok(tests.trip_rows(1, 'trip'), '>=', 5,
  'and what it holds: events, photos, positions and documents (incident rows come later)');
select is(tests.trip_rows(1, 'dtrip'), 0, 'the trip of a direct load is not Logística''s');
select is(tests.sees(1, $$ select 1 from storage.objects where bucket_id in ('evidence', 'trip-documents') $$), 2,
  'the principal opens the files of the brokered trip, not the direct one''s');
select is(tests.trip_rows(2, 'trip'), tests.trip_rows(1, 'trip'), 'an employee with trips.view reads the same');
select is(tests.trip_rows(3, 'trip'), tests.trip_rows(1, 'trip'), 'one with only trips.view too');
select is(tests.trip_rows(2, 'dtrip'), 0, 'but not the direct trip');
select is(tests.sees(2, $$ select 1 from storage.objects where bucket_id in ('evidence', 'trip-documents') $$), 2,
  'the employee opens the same two files');
select is(tests.run(2, $$ select count(*) from public.trip_checklist(tests.val('trip')) $$)::int,
  (select count(*)::int from public.trip_checklist(tests.val('trip'))),
  'and the checklist of the trip');
select is(tests.trip_rows(4, 'trip'), 0, 'an employee with other keys reads nothing of the trip');
select is(tests.sees(4, $$ select 1 from storage.objects $$), 0, 'nor its files');
select is(tests.run(4, $$ select count(*) from public.trip_checklist(tests.val('trip')) $$)::int, 0, 'nor its checklist');
select is(tests.trip_rows(5, 'trip'), 0, 'trips.chats alone opens no trip');
select is(tests.trip_rows(11, 'trip'), 0, 'a deactivated employee reads nothing, whatever rows it kept');
select is(tests.trip_rows(2, 'trip', 'aal1'), 0, 'an employee without the second factor reads nothing');
select is(tests.trip_rows(1, 'trip', 'aal1'), 0, 'nor does the principal');
select is(tests.trip_rows(9, 'trip') + tests.trip_rows(10, 'trip'), 0, 'another client and another carrier read nothing');
select cmp_ok(tests.trip_rows(6, 'trip'), '>=', 3, 'the client still reads its trip');
select cmp_ok(tests.trip_rows(7, 'trip'), '>=', 5, 'and the carrier its own');
select cmp_ok(tests.trip_rows(8, 'trip'), '>=', 5, 'and the admin');
select is(tests.sees(6, $$ select 1 from public.trip_locations where trip_id = tests.val('trip') $$), 0,
  'the client still does not read the position of a trip that has not started (D31-E1)');

-- ---------------------------------------------------------------------------
-- The RPCs: lists, map, detail, incidents
-- ---------------------------------------------------------------------------
select throws_ok(format($q$ select tests.run(%s, 'select count(*) from public.logistics_trips()') $q$, n),
  '42501', null, label || ' cannot list the trips')
from (values (4, 'an employee without trips.view'), (5, 'one with trips.chats only'), (6, 'a client'), (7, 'a Gerente'),
             (8, 'an admin'), (9, 'another client'), (11, 'a deactivated employee')) x (n, label);
select throws_ok($$ select tests.run(2, 'select count(*) from public.logistics_trips()', 'aal1') $$, '42501', null,
  'nor without the second factor');
select throws_ok($$ select tests.run_anon('select count(*) from public.logistics_trips()') $$, '42501', null,
  'nor anon');
select is(tests.run(1, 'select count(*) from public.logistics_trips()')::int, 1,
  'the principal lists the brokered trip and not the direct one');
select is(tests.run(2, 'select count(*) from public.logistics_trips()')::int, 1, 'the employee too');
select is(
  tests.run(2, 'select shipper_name || ''|'' || carrier_name || ''|'' || status::text || ''|'' || total_count from public.logistics_trips()'),
  'Envíos L7 SA de CV|Fletes L7 SA de CV|pending_assignment|1',
  'each trip comes with the names of both companies, its status and the total'
);
select is(tests.run(1, $$ select count(*) from public.logistics_trips(array['closed']::public.trip_status[]) $$)::int, 0,
  'the status filter');
select is(tests.run(1, $$ select count(*) from public.logistics_trips(null, false, false, 'saltillo') $$)::int, 1,
  'the search finds a city, whatever its case');
select is(tests.run(1, $$ select count(*) from public.logistics_trips(null, false, false, 'Fletes L7') $$)::int, 1, 'and a company');
select is(tests.run(1, $$ select count(*) from public.logistics_trips(null, false, false, '100%') $$)::int, 0,
  'a wildcard in the search is text, not a pattern');
select is(tests.run(1, $$ select count(*) from public.logistics_trips(null, true) $$)::int, 0, 'no open incidents yet');
select is(tests.run(1, $$ select count(*) from public.logistics_trips(null, false, true) $$)::int, 0, 'and it is not late');
select throws_ok($$ select tests.run(1, 'select count(*) from public.logistics_trips(null, false, false, null, 500)') $$,
  '22023', null, 'a page of 500 is refused');
select throws_ok($$ select tests.run(1, 'select count(*) from public.logistics_trips(null, false, false, null, 20, -1)') $$,
  '22023', null, 'and a negative offset');
select is(tests.run(2, 'select count(*) from public.logistics_trip_map()')::int, 0, 'no trip is on the road yet');
select is(tests.run(1, 'select count(*) from public.logistics_trip_detail(tests.val(''trip''))')::int, 1,
  'the principal reads the detail of the trip');
select is(tests.run(1, 'select count(*) from public.logistics_trip_detail(tests.val(''dtrip''))')::int, 0,
  'and nothing of the direct trip');
select is(tests.run(3, 'select costs_registered::text from public.logistics_trip_detail(tests.val(''trip''))'), 'true',
  'whether the freight is registered, with no figure (the ledger exists with the accepted offer)');
select throws_ok($$ select tests.run(4, 'select count(*) from public.logistics_trip_detail(tests.val(''trip''))') $$,
  '42501', null, 'the detail answers to trips.view only');

-- ---------------------------------------------------------------------------
-- Incidents: the notice, the list and the chat on them
-- ---------------------------------------------------------------------------
-- Something is on the road: one trip moves, the incident is reported by the carrier's side.
update public.trips set status = 'in_transit', vehicle_id = 'e9100000-0000-4000-8000-000000000001',
  operator_id = 'd9100000-0000-4000-8000-000000000001', assigned_at = now(), started_at = now() - interval '1 hour'
where id = tests.val('trip');
select is(tests.run(2, 'select count(*) from public.logistics_trip_map()')::int, 1, 'the map lists the trip on the road');
select is(tests.run(2, 'select (last_latitude is not null)::text from public.logistics_trip_map()'), 'true',
  'with its last position');
select throws_ok($$ select tests.run(4, 'select count(*) from public.logistics_trip_map()') $$, '42501', null,
  'the map answers to trips.view only');

-- Written as the database owner: no session, so the notice leaves nobody out.
select set_config('request.jwt.claims', '', true);
insert into public.incidents (id, trip_id, kind, description, occurred_at, reported_by, reporter_role)
values ('a9100000-0000-4000-8000-0000000000a1', tests.val('trip'), 'delay', 'Tráfico en la caseta', now(),
        tests.id(7), 'manager');
select is(
  (select array_agg(user_id order by user_id) from public.notifications
   where type = 'incident_reported' and data ->> 'tripId' = tests.val('trip')::text
     and user_id::text like 'a9100000%'),
  array[tests.id(1), tests.id(2), tests.id(3)],
  'the incident is told to the principal and to the employees with trips.view'
);
select is((select data ->> 'kind' from public.notifications where type = 'incident_reported' and user_id = tests.id(1)),
  'delay', 'with its kind');
select is(tests.trip_rows(2, 'trip'), tests.trip_rows(1, 'trip'), 'the incident is read by whoever reads the trip');
select is(tests.sees(2, 'select 1 from public.incidents'), 1, 'the employee reads the incident');
select is(tests.sees(4, 'select 1 from public.incidents'), 0, 'the one without trips.view does not');
select is(tests.sees(6, 'select 1 from public.incidents'), 1, 'the client still reads it');
select is(tests.run(1, $$ select count(*) from public.logistics_trips(null, true) $$)::int, 1,
  'the open-incident filter finds the trip');
select is(tests.run(1, $$ select open_incidents::text from public.logistics_trips() $$), '1', 'and counts it');
select is(tests.run(2, $$ select kind::text from public.logistics_incidents('open') $$), 'delay', 'the follow-up list');
select is(tests.run(2, $$ select count(*) from public.logistics_incidents('resolved') $$)::int, 0, 'filtered by status');
select throws_ok($$ select tests.run(4, 'select count(*) from public.logistics_incidents()') $$, '42501', null,
  'it answers to trips.view only');

-- ---------------------------------------------------------------------------
-- The chat
-- ---------------------------------------------------------------------------
select is(tests.sees(1, $$ select 1 from public.conversations $$), 1, 'the principal reads one chat: the trip''s');
select is(tests.run(1, $$ select string_agg(distinct kind::text, ',') from public.conversations $$), 'trip',
  'never a negotiation nor the carrier''s internal chat');
select is(tests.sees(2, $$ select 1 from public.conversations $$), 1, 'the employee with trips.chats reads it');
select is(tests.sees(5, $$ select 1 from public.conversations $$), 1, 'trips.chats works without trips.view');
select is(tests.sees(3, $$ select 1 from public.conversations $$), 0, 'trips.view alone does not read the chat');
select is(tests.sees(4, $$ select 1 from public.conversations $$) + tests.sees(11, $$ select 1 from public.conversations $$), 0,
  'nor an employee without keys, nor a deactivated one');
select is(tests.sees(2, $$ select 1 from public.conversations where trip_id = tests.val('dtrip') $$), 0,
  'the chat of a direct trip is not theirs');
select is(tests.run(6, $$ select public.trip_chat_supervised(c.id)::text from public.conversations c
                          where c.trip_id = tests.val('trip') and c.kind = 'trip' $$), 'true',
  'the client is told the chat is supervised');
select is(tests.run(7, $$ select public.trip_chat_supervised(c.id)::text from public.conversations c
                          where c.trip_id = tests.val('trip') and c.kind = 'trip' $$), 'true', 'and the carrier');
select is(tests.run(7, $$ select public.trip_chat_supervised(c.id)::text from public.conversations c
                          where c.trip_id = tests.val('trip') and c.kind = 'trip_internal' $$), 'false',
  'but not the internal chat of the carrier');
select is(tests.run(6, $$ select public.trip_chat_supervised(c.id)::text from public.conversations c
                          where c.trip_id = tests.val('dtrip') and c.kind = 'trip' $$), 'false',
  'nor the chat of a direct trip');
select is(tests.run(9, $$ select public.trip_chat_supervised((select id from public.conversations where trip_id = tests.val('trip') limit 1))::text $$),
  'false', 'who takes no part in it learns nothing');

select throws_ok($$ select tests.run(3, 'select public.logistics_post_trip_message(tests.val(''trip''), ''Hola'')') $$,
  '42501', null, 'trips.view alone does not write');
select throws_ok($$ select tests.run(11, 'select public.logistics_post_trip_message(tests.val(''trip''), ''Hola'')') $$,
  '42501', null, 'nor a deactivated employee');
select throws_ok($$ select tests.run(6, 'select public.logistics_post_trip_message(tests.val(''trip''), ''Hola'')') $$,
  '42501', null, 'nor the client');
select throws_ok($$ select tests.run(2, 'select public.logistics_post_trip_message(tests.val(''dtrip''), ''Hola'')') $$,
  '42501', null, 'nor on a direct trip');
select throws_ok($$ select tests.run(2, 'select public.logistics_post_trip_message(tests.val(''trip''), ''   '')') $$,
  '22023', null, 'an empty message is refused');
select tests.keep('msg', 2, 'select public.logistics_post_trip_message(tests.val(''trip''), ''Estamos al tanto de la incidencia'')');
select is((select sender_role::text from public.messages where id = tests.val('msg')), 'logistics_employee',
  'the employee writes as itself, with its role');
select is(tests.sees(6, $$ select 1 from public.messages where id = tests.val('msg') $$), 1, 'the client reads it');
select is(tests.sees(7, $$ select 1 from public.messages where id = tests.val('msg') $$), 1, 'and the carrier');
select is(tests.sees(1, $$ select 1 from public.messages where id = tests.val('msg') $$), 1, 'and the principal');
select is(tests.sees(3, $$ select 1 from public.messages where id = tests.val('msg') $$), 0, 'trips.view alone does not read it');
select is(tests.sees(9, $$ select 1 from public.messages where id = tests.val('msg') $$), 0, 'another client does not');
select ok(
  exists (select 1 from public.notifications where type = 'chat_message' and user_id = tests.id(6)
          and data ->> 'tripId' = tests.val('trip')::text),
  'the participants are notified as with any message'
);
select ok(
  exists (select 1 from public.audit_log where actor_id = tests.id(2) and table_name = 'messages'
          and record_id = tests.val('msg')),
  'what Logística writes is audited'
);
select lives_ok($$ select tests.run(1, 'select public.logistics_post_trip_message(tests.val(''trip''), ''Seguimos'')') $$,
  'the principal writes too');
-- Once the incident is resolved the chat is read-only again.
update public.incidents set status = 'resolved', resolution = 'Se liberó el tráfico', resolved_at = now(), resolved_by = tests.id(7)
where id = 'a9100000-0000-4000-8000-0000000000a1';
select throws_ok($$ select tests.run(2, 'select public.logistics_post_trip_message(tests.val(''trip''), ''Otra vez'')') $$,
  '55000', null, 'without an open incident nobody of Logística writes');
select is(tests.sees(2, $$ select 1 from public.messages $$), 2, 'but it still reads what was said');

-- ---------------------------------------------------------------------------
-- Cancelling
-- ---------------------------------------------------------------------------
select throws_ok($$ select tests.run(1, 'select public.logistics_cancel_trip(tests.val(''trip''), ''carrier_request'', null)') $$,
  '55000', null, 'a trip in transit is not cancelled, not even by the principal (L-D3)');
update public.trips set status = 'loading' where id = tests.val('trip');
select throws_ok($$ select tests.run(3, 'select public.logistics_cancel_trip(tests.val(''trip''), ''carrier_request'', null)') $$,
  '42501', null, 'trips.view alone does not cancel');
select throws_ok($$ select tests.run(11, 'select public.logistics_cancel_trip(tests.val(''trip''), ''carrier_request'', null)') $$,
  '42501', null, 'nor a deactivated employee');
select throws_ok($$ select tests.run(7, 'select public.logistics_cancel_trip(tests.val(''trip''), ''carrier_request'', null)') $$,
  '42501', null, 'nor the carrier through this door');
select throws_ok($$ select tests.run(8, 'select public.logistics_cancel_trip(tests.val(''trip''), ''carrier_request'', null)') $$,
  '42501', null, 'nor an admin');
select throws_ok($$ select tests.run(2, 'select public.logistics_cancel_trip(tests.val(''dtrip''), ''carrier_request'', null)') $$,
  '42501', null, 'nobody of Logística cancels the trip of a direct load');
select throws_ok($$ select tests.run(2, 'select public.logistics_cancel_trip(tests.val(''trip''), ''other'', null)') $$,
  '22023', null, '"Otro" needs its notes');
select lives_ok($$ select tests.run(2, 'select public.logistics_cancel_trip(tests.val(''trip''), ''carrier_request'', ''El transportista no puede'')') $$,
  'the employee with trips.cancel cancels a trip that is still loading');
select results_eq(
  $$ select t.status::text, t.cancelled_by_side::text, t.cancellation_reason_code::text, t.cancellation_reason, l.status::text
     from public.trips t join public.loads l on l.id = t.load_id where t.id = tests.val('trip') $$,
  $$ values ('cancelled', 'admin', 'carrier_request', 'El transportista no puede', 'cancelled') $$,
  'the trip and its load are cancelled with the reason and the platform as the side'
);
select is((select actor_id from public.trip_events where trip_id = tests.val('trip') and event_type = 'cancelled'),
  tests.id(2), 'the timeline says who did it');
select ok(
  exists (select 1 from public.audit_log where actor_id = tests.id(2) and table_name = 'trips' and record_id = tests.val('trip')
          and action = 'update'),
  'and the audit log too'
);
select ok(
  exists (select 1 from public.vehicle_release_tasks where trip_id = tests.val('trip')),
  'the unit that had set off waits for its release, as with any cancellation'
);
select throws_ok($$ select tests.run(1, 'select public.logistics_cancel_trip(tests.val(''trip''), ''carrier_request'', null)') $$,
  '55000', null, 'a cancelled trip is not cancelled twice');

-- ---------------------------------------------------------------------------
-- Nothing changes for the other profiles
-- ---------------------------------------------------------------------------
select ok(
  not has_function_privilege('anon', 'public.logistics_trips(public.trip_status[], boolean, boolean, text, integer, integer)', 'execute')
  and not has_function_privilege('anon', 'public.logistics_trip_map()', 'execute')
  and not has_function_privilege('anon', 'public.logistics_trip_detail(uuid)', 'execute')
  and not has_function_privilege('anon', 'public.logistics_incidents(public.incident_status, integer, integer)', 'execute')
  and not has_function_privilege('anon', 'public.logistics_cancel_trip(uuid, public.trip_cancellation_reason, text)', 'execute')
  and not has_function_privilege('anon', 'public.logistics_post_trip_message(uuid, text)', 'execute')
  and not has_function_privilege('anon', 'public.trip_chat_supervised(uuid)', 'execute')
  and not has_function_privilege('authenticated', 'public.notify_logistics_trip_confirmed()', 'execute')
  and not has_function_privilege('authenticated', 'public.notify_logistics_incident()', 'execute'),
  'anon runs nothing of L7 and the triggers are internal'
);
select is(tests.sees(6, $$ select 1 from public.trip_events where trip_id = tests.val('trip') $$) > 0, true,
  'the client reads the timeline of its trip as before');
select is(tests.sees(9, $$ select 1 from public.trip_events $$), 0, 'another client reads no timeline');

-- ---------------------------------------------------------------------------
-- The dispatcher never delivers to an employee who lost access (review)
-- ---------------------------------------------------------------------------
insert into public.notifications (user_id, type, data)
values (tests.id(11), 'incident_reported', jsonb_build_object('tripId', tests.val('trip'), 'kind', 'delay'));
select set_config('request.jwt.claims', jsonb_build_object('role', 'service_role')::text, true);
set local role service_role;
create temp table claimed_for_l7 as select * from public.claim_notifications(500, 60);
reset role;
select is((select count(*)::int from claimed_for_l7 where user_id = tests.id(11)), 0,
  'the dispatcher does not claim the alert of a deactivated employee');
select is((select dispatch_error from public.notifications where user_id = tests.id(11) and type = 'incident_reported'),
  'recipient_inactive', 'it closes it instead of sending it');

-- An active employee whose trips.view was taken away gets no trip alert either.
insert into public.notifications (user_id, type, data)
values (tests.id(3), 'incident_reported', jsonb_build_object('tripId', tests.val('trip'), 'kind', 'delay'));
delete from public.logistics_permissions where user_id = tests.id(3) and perm = 'trips.view';
select set_config('request.jwt.claims', jsonb_build_object('role', 'service_role')::text, true);
set local role service_role;
create temp table claimed_for_l7b as select * from public.claim_notifications(500, 60);
reset role;
select is((select count(*)::int from claimed_for_l7b where user_id = tests.id(3)), 0,
  'the dispatcher does not claim the trip alert of an employee who lost trips.view');
select ok(
  exists (select 1 from public.notifications where user_id = tests.id(3) and type = 'incident_reported'
          and dispatch_error = 'recipient_inactive')
  and not exists (select 1 from public.notifications where user_id = tests.id(3) and type = 'incident_reported'
                  and dispatched_at is null),
  'and closes them');

select * from finish();
rollback;
