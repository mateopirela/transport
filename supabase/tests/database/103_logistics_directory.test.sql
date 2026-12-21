-- L8 · Directorio de Logística (L-D1, L-D4):
--   * who reads it: the principal (aal2) and an active employee with
--     `directory.view` (aal2); not an employee without the key, a deactivated
--     one, one without the second factor, a client, a carrier, the admin or
--     anon; the internal stats function answers to nobody;
--   * what it returns: the columns of the confidentiality matrix (§1.2): no
--     commission, margin, payment terms or files of documents; money (billed,
--     pending) only for the principal, null for an employee;
--   * no table opens: an employee still reads no company, document, trip,
--     vehicle or ledger row;
--   * the numbers (trips, routes, incidents, fleet, availability, compliance,
--     expired documents, billed and pending) of a client and a carrier;
--   * the filters (kind, verification, search with wildcards, expired);
--   * every successful consult is a row of audit_log, a refused one is none,
--     and the history of an employee (L3) lists it under "directory".
-- The same roles against every table and RPC: supabase/seed-tests/security_matrix.
begin;
create extension if not exists pgtap with schema extensions;

select plan(97);

-- ---------------------------------------------------------------------------
-- Helpers (rolled back with the transaction)
-- ---------------------------------------------------------------------------
create schema tests;
grant usage on schema tests to authenticated, anon;

create function tests.id(p_n integer)
returns uuid
language sql
immutable
as $$ select ('a9800000-0000-4000-8000-' || lpad(p_n::text, 12, '0'))::uuid $$;

create function tests.cid(p_n integer)
returns uuid
language sql
immutable
as $$ select ('c9800000-0000-4000-8000-' || lpad(p_n::text, 12, '0'))::uuid $$;

create function tests.new_user(p_n integer, p_role text)
returns void
language sql
as $$
  insert into auth.users (id, aud, role, email, email_confirmed_at, raw_user_meta_data, created_at, updated_at)
  values (tests.id(p_n), 'authenticated', 'authenticated', 'l8-' || p_n || '@l8.test', now(),
          jsonb_build_object('role', p_role, 'phone', '+525500000000', 'full_name', 'Prueba ' || p_n), now(), now());
$$;

-- Runs p_sql as user p_n (role authenticated) and returns its first value.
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

-- How many rows of p_sql user p_n sees.
create function tests.sees(p_n integer, p_sql text, p_aal text default 'aal2')
returns integer
language sql
as $$ select tests.run(p_n, format('select count(*) from (%s) x', p_sql), p_aal)::integer; $$;

-- The directory as user p_n: the rows of the test's own companies (their name
-- carries "L8TEST"), with the filters of p_args (the text of the arguments).
create function tests.dir(p_n integer, p_args text default '', p_aal text default 'aal2')
returns integer
language sql
as $$
  select tests.sees(p_n, format('select * from public.logistics_directory_list(%s) where legal_name like %L',
                                coalesce(nullif(p_args, ''), 'p_search => ''L8TEST'''), '%L8TEST%'), p_aal);
$$;

-- One number of one company in the list, as user p_n.
create function tests.stat(p_n integer, p_company integer, p_column text)
returns text
language sql
as $$
  select tests.run(p_n, format('select %I::text from public.logistics_directory_list(p_search => ''L8TEST'') where id = %L',
                               p_column, tests.cid(p_company)));
$$;

create function tests.audit_rows(p_actor integer)
returns integer
language sql
as $$ select count(*)::integer from public.audit_log where table_name = 'directory_views' and actor_id = tests.id(p_actor) $$;

grant execute on all functions in schema tests to authenticated, anon;

-- ---------------------------------------------------------------------------
-- Fixtures: 1 P principal · 2 A employee with directory.view · 3 B employee
-- with only loads.view · 4 D employee with directory.view, deactivated ·
-- 5 S client · 6 M Gerente of the carrier · 7 Z admin · 8 V employee with
-- directory.view and without the second factor in the tests that say so
-- Companies: 1 client S · 2 carrier C · 3 client in review R
-- ---------------------------------------------------------------------------
select tests.new_user(n, r) from (values
  (1, 'shipper'), (2, 'logistics_employee'), (3, 'logistics_employee'), (4, 'logistics_employee'),
  (5, 'shipper'), (6, 'manager'), (7, 'shipper'), (8, 'logistics_employee')) u (n, r);
update public.profiles set role = 'logistics', role_before_logistics = 'shipper' where id = tests.id(1);
update public.profiles set role = 'admin' where id = tests.id(7);

insert into public.logistics_staff (user_id, active, deactivated_at)
values (tests.id(2), true, null), (tests.id(3), true, null), (tests.id(4), false, now()), (tests.id(8), true, null);
insert into public.logistics_permissions (user_id, perm) values
  (tests.id(2), 'directory.view'), (tests.id(3), 'loads.view'), (tests.id(8), 'directory.view');
-- The deactivated one kept its row of staff, and (as the RPC would) lost the keys.

insert into public.companies (id, type, legal_name, rfc, status, taxpayer_type) values
  (tests.cid(1), 'shipper', 'Envíos L8TEST SA de CV', 'EWD050505GH5', 'approved', 'moral'),
  (tests.cid(2), 'carrier', 'Fletes L8TEST SA de CV', 'FWD040404CD4', 'approved', 'moral'),
  (tests.cid(3), 'shipper', 'Revisión L8TEST SA de CV', 'RWD060606EF6', 'pending_review', 'moral');
update public.profiles set company_id = tests.cid(1) where id = tests.id(5);
update public.profiles set company_id = tests.cid(2) where id = tests.id(6);

-- Fixture rows that point at each other are written with the foreign keys off
-- (the test is about what the Directorio reads, not about how a trip is made).
set local session_replication_role = replica;

insert into public.loads (id, shipper_company_id, status, origin_address, origin_city, origin_state, origin_lat, origin_lng,
                          destination_address, destination_city, destination_state, destination_lat, destination_lng,
                          pickup_window_start, pickup_window_end, delivery_window_start, delivery_window_end,
                          cargo_type, description, weight_kg, unit_type, proposed_price_cents)
select ('e9800000-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid, tests.cid(1), 'published',
       'Calle 1', o, 'Nuevo León', 25.6, -100.3, 'Calle 2', d, 'Jalisco', 20.6, -103.3,
       now(), now() + interval '4 hours', now() + interval '1 day', now() + interval '1 day 6 hours',
       'palletized', 'Tarimas', 8000, 'dry_van', 1000000
from (values (1, 'Monterrey', 'Guadalajara'), (2, 'Monterrey', 'Guadalajara'), (3, 'Saltillo', 'Guadalajara')) x (n, o, d);

insert into public.trips (id, load_id, offer_id, shipper_company_id, carrier_company_id, status, business_unit_id,
                          vehicle_id, operator_id, assigned_at, cancelled_at, cancellation_reason_code, cancelled_by_side)
values
  ('f9800000-0000-4000-8000-000000000001', 'e9800000-0000-4000-8000-000000000001', gen_random_uuid(), tests.cid(1), tests.cid(2),
   'pending_assignment', gen_random_uuid(), null, null, null, null, null, null),
  ('f9800000-0000-4000-8000-000000000002', 'e9800000-0000-4000-8000-000000000002', gen_random_uuid(), tests.cid(1), tests.cid(2),
   'delivered', gen_random_uuid(), gen_random_uuid(), gen_random_uuid(), now(), null, null, null),
  ('f9800000-0000-4000-8000-000000000003', 'e9800000-0000-4000-8000-000000000003', gen_random_uuid(), tests.cid(1), tests.cid(2),
   'cancelled', gen_random_uuid(), null, null, null, now(), 'shipper_request', 'shipper');

-- The delivered trip: the client owes 1,000,000 (invoiced), the carrier is owed 880,000 net;
-- the margin (120,000) is the platform's.
insert into public.freight_ledgers (trip_id, client_amount_cents, commission_bps, commission_cents, carrier_net_cents,
                                    margin_cents, client_status, client_terms_days, carrier_status)
values ('f9800000-0000-4000-8000-000000000002', 1000000, 0, 0, 880000, 120000, 'invoiced', 30, 'pending');

-- An approved quick payment: its fee reduces what the carrier is still owed.
update public.freight_ledgers set quick_pay_requested_at = now(), quick_pay_approved_at = now(),
       quick_pay_fee_bps = 250, quick_pay_fee_cents = 22000
where trip_id = 'f9800000-0000-4000-8000-000000000002';

insert into public.incidents (trip_id, kind, description, status, occurred_at, reporter_role, resolution, resolved_at) values
  ('f9800000-0000-4000-8000-000000000002', 'delay', 'Retraso en carretera', 'open', now(), 'manager', null, null),
  ('f9800000-0000-4000-8000-000000000002', 'other', 'Resuelta', 'resolved', now(), 'manager', 'Listo', now());

insert into public.vehicles (id, company_id, kind, plate, unit_type, capacity_kg, business_unit_id) values
  ('d9800000-0000-4000-8000-000000000001', tests.cid(2), 'rigid', 'L8T0001', 'dry_van', 30000, gen_random_uuid()),
  ('d9800000-0000-4000-8000-000000000002', tests.cid(2), 'rigid', 'L8T0002', 'dry_van', 20000, gen_random_uuid());
insert into public.operators (company_id, full_name, business_unit_id) values (tests.cid(2), 'Operador L8', gen_random_uuid());
insert into public.vehicle_availability (company_id, vehicle_id, available_from, location, city, state)
values (tests.cid(2), 'd9800000-0000-4000-8000-000000000001', now() - interval '1 hour',
        'SRID=4326;POINT(-100.3 25.6)'::geography, 'Monterrey', 'Nuevo León');
-- An approved vehicle document past its date, and a pending one.
insert into public.documents (company_id, requirement_id, owner_type, owner_id, storage_path, file_name, status, expires_at)
select tests.cid(2), r.id, 'vehicle', 'd9800000-0000-4000-8000-000000000001', 'secret/path/' || gen_random_uuid() || '.pdf',
       'poliza-privada.pdf', 'approved', now() - interval '2 days'
from public.document_requirements r where r.code = 'vehicle_insurance_policy';
insert into public.documents (company_id, requirement_id, owner_type, owner_id, storage_path, file_name, status)
select tests.cid(1), r.id, 'company', tests.cid(1), 'secret/path/' || gen_random_uuid() || '.pdf', 'constancia-privada.pdf', 'pending_review'
from public.document_requirements r where r.code = 'tax_status_certificate';

set local session_replication_role = origin;

-- ---------------------------------------------------------------------------
-- Who reads it
-- ---------------------------------------------------------------------------
select is(tests.dir(1), 3, 'the principal reads the three companies');
select is(tests.dir(2), 3, 'an employee with directory.view reads them too');
select throws_ok(
  format($q$ select tests.run(%s, 'select * from public.logistics_directory_list()', %L) $q$, n, aal),
  '42501', null, label || ' does not read the list'
)
from (values (3, 'aal2', 'an employee without directory.view'), (4, 'aal2', 'a deactivated employee'),
             (8, 'aal1', 'an employee without the second factor'), (1, 'aal1', 'the principal without the second factor'),
             (5, 'aal2', 'a client'), (6, 'aal2', 'a carrier'), (7, 'aal2', 'the admin')) x (n, aal, label);
select throws_ok(
  $$ select tests.run_anon('select * from public.logistics_directory_list()') $$,
  '42501', null, 'anon does not read the list'
);
select throws_ok(
  format($q$ select tests.run(%s, format('select public.logistics_directory_company(%%L)', tests.cid(1)), %L) $q$, n, aal),
  '42501', null, label || ' does not open a file'
)
from (values (3, 'aal2', 'an employee without directory.view'), (4, 'aal2', 'a deactivated employee'),
             (8, 'aal1', 'an employee without the second factor'), (1, 'aal1', 'the principal without the second factor'),
             (5, 'aal2', 'a client'), (6, 'aal2', 'a carrier'), (7, 'aal2', 'the admin')) x (n, aal, label);
select throws_ok(
  $$ select tests.run_anon(format('select public.logistics_directory_company(%L)', tests.cid(1))) $$,
  '42501', null, 'anon does not open a file'
);
select throws_ok(
  format($q$ select tests.run(%s, format('select * from public.logistics_directory_stats(%%L, true)', tests.cid(1))) $q$, n),
  '42501', null, label || ' cannot call the internal stats function'
)
from (values (1, 'the principal'), (2, 'an employee')) x (n, label);

-- ---------------------------------------------------------------------------
-- No table opens
-- ---------------------------------------------------------------------------
select is(tests.sees(2, format('select 1 from public.%I', t)), 0, 'an employee with directory.view still reads no row of ' || t)
from unnest(array['companies', 'documents', 'trips', 'vehicles', 'operators', 'freight_ledgers', 'freight_payments',
                  'incidents', 'vehicle_availability']) t;

-- ---------------------------------------------------------------------------
-- What comes back
-- ---------------------------------------------------------------------------
select ok(
  not exists (
    select 1 from pg_proc p, unnest(p.proargnames) a
    where p.proname in ('logistics_directory_list', 'logistics_directory_stats')
      and a in ('commission_bps', 'commission_cents', 'margin_cents', 'carrier_net_cents', 'client_amount_cents',
                'payment_terms_days', 'storage_path', 'file_name', 'contact_email', 'contact_phone')
  ),
  'the list returns no commission, margin, payment terms, file or contact column'
);
select is(
  array(select k from jsonb_object_keys(
     tests.run(2, format('select public.logistics_directory_company(%L)', tests.cid(2)))::jsonb -> 'company') k order by k),
  array['address', 'contact_email', 'contact_name', 'contact_phone', 'created_at', 'id', 'is_owner_operator',
        'legal_name', 'legal_representative_name', 'rfc', 'status', 'taxpayer_type', 'type'],
  'the file of a company has only the data of the matrix'
);
select ok(
  tests.run(2, format('select public.logistics_directory_company(%L)', tests.cid(2))) !~ '(secret/path|poliza-privada|storage_path|file_name|commission|margin|payment_terms|carrier_net|client_amount)',
  'the file shows no path, name of file, commission, margin, payment terms or amount of the ledger'
);
select ok(
  tests.run(1, format('select public.logistics_directory_company(%L)', tests.cid(2))) !~ '(secret/path|poliza-privada|storage_path|file_name|commission|margin|payment_terms|carrier_net|client_amount)',
  'not even to the principal'
);

-- Money: only the principal
select is(tests.stat(1, 1, 'billed_cents'), '1000000', 'the principal reads what the client has been billed');
select is(tests.stat(1, 1, 'pending_cents'), '1000000', 'and what it still owes');
select is(tests.stat(1, 2, 'billed_cents'), '858000', 'and what the carrier is owed net of the approved quick-pay fee (not the commission nor the margin)');
select is(tests.stat(1, 2, 'pending_cents'), '858000', 'and what is pending for it');
select is(tests.stat(2, 1, 'billed_cents'), null, 'an employee reads no billed amount');
select is(tests.stat(2, 1, 'pending_cents'), null, 'nor pending amount');
select is(tests.stat(2, 2, 'billed_cents'), null, 'of a carrier either');
select is(
  (tests.run(2, format('select public.logistics_directory_company(%L)', tests.cid(1)))::jsonb -> 'stats' -> 'billed_cents'),
  'null'::jsonb, 'nor in the file'
);
select is(
  (tests.run(1, format('select public.logistics_directory_company(%L)', tests.cid(1)))::jsonb -> 'stats' ->> 'billed_cents'),
  '1000000', 'which the principal does read'
);

-- ---------------------------------------------------------------------------
-- The numbers
-- ---------------------------------------------------------------------------
select is(tests.stat(2, 1, 'trips_total'), '3', 'client: trips');
select is(tests.stat(2, 1, 'trips_active'), '1', 'client: active trips');
select is(tests.stat(2, 1, 'trips_completed'), '1', 'client: completed trips');
select is(tests.stat(2, 1, 'trips_cancelled'), '1', 'client: cancelled trips');
select is(tests.stat(2, 1, 'routes_count'), '2', 'client: distinct routes');
select is(tests.stat(2, 1, 'incidents_total'), '2', 'client: incidents');
select is(tests.stat(2, 1, 'incidents_open'), '1', 'client: open incidents');
select is(tests.stat(2, 1, 'documents_required'), '2', 'client: required documents');
select is(tests.stat(2, 1, 'documents_missing'), '2', 'client: required documents it lacks (a pending one is not approved)');
select is(tests.stat(2, 2, 'trips_total'), '3', 'carrier: trips');
select is(tests.stat(2, 2, 'incidents_open'), '1', 'carrier: open incidents');
select is(tests.stat(2, 2, 'fleet_count'), '2', 'carrier: fleet');
select is(tests.stat(2, 2, 'available_count'), '1', 'carrier: units available now');
select is(tests.stat(2, 2, 'operators_count'), '1', 'carrier: operators');
select is(tests.stat(2, 2, 'documents_expired'), '1', 'carrier: documents past their date');
select is(tests.stat(2, 3, 'trips_total'), '0', 'a company without trips has zeros, not null');
select is(tests.stat(2, 3, 'billed_cents'), null, 'and no money for an employee');
select is(tests.stat(1, 3, 'billed_cents'), '0', 'but zero, not null, for the principal');
select is(tests.stat(2, 3, 'last_trip_at'), null, 'no last trip');

-- ---------------------------------------------------------------------------
-- The filters
-- ---------------------------------------------------------------------------
select is(tests.dir(1, 'p_kind => ''shipper'', p_search => ''L8TEST'''), 2, 'filter: clients');
select is(tests.dir(1, 'p_kind => ''carrier'', p_search => ''L8TEST'''), 1, 'filter: carriers');
select is(tests.dir(1, 'p_status => ''pending_review'', p_search => ''L8TEST'''), 1, 'filter: in review');
select is(tests.dir(1, 'p_search => ''EWD0505'''), 1, 'search by RFC (the name carries L8TEST: so only one row has it)');
select is(tests.dir(1, 'p_search => ''%'''), 0, 'a percent sign is not a wildcard');
select is(tests.dir(1, 'p_search => ''_'''), 0, 'nor an underscore');
select is(tests.dir(1, 'p_expired_only => true, p_search => ''L8TEST'''), 1, 'filter: with expired documents');
select throws_ok(
  $$ select tests.run(1, format('select * from public.logistics_directory_list(p_search => %L)', repeat('x', 101))) $$,
  '22023', null, 'an over-long search is refused'
);
select is(
  tests.run(1, 'select count(*) from public.logistics_directory_list(p_limit => 1000)')::integer <= 100, true,
  'a page never has more than 100 rows'
);

-- ---------------------------------------------------------------------------
-- The file
-- ---------------------------------------------------------------------------
select is(
  jsonb_array_length(tests.run(2, format('select public.logistics_directory_company(%L)', tests.cid(1)))::jsonb -> 'routes'), 2,
  'the file lists the usual routes'
);
select is(
  (tests.run(2, format('select public.logistics_directory_company(%L)', tests.cid(1)))::jsonb -> 'routes' -> 0 ->> 'trips'), '2',
  'most used first'
);
select is(
  jsonb_array_length(tests.run(2, format('select public.logistics_directory_company(%L)', tests.cid(2)))::jsonb -> 'fleet'), 2,
  'the file of a carrier lists its fleet'
);
select is(
  (tests.run(2, format('select public.logistics_directory_company(%L)', tests.cid(2)))::jsonb -> 'fleet' -> 0 ->> 'available_city'),
  'Monterrey', 'with where each unit is available'
);
select is(
  jsonb_array_length(tests.run(2, format('select public.logistics_directory_company(%L)', tests.cid(1)))::jsonb -> 'missing_documents'), 2,
  'and the documents it lacks'
);
select is(
  (tests.run(2, format('select public.logistics_directory_company(%L)', tests.cid(2)))::jsonb -> 'documents' -> 0 ->> 'expired'),
  'true', 'a document past its date says so'
);
select is(
  (tests.run(2, format('select public.logistics_directory_company(%L)', tests.cid(2)))::jsonb ->> 'fleet_total'), '2',
  'the file says how many units there are in all'
);
select is(
  tests.run(1, 'select count(*) from public.logistics_directory_list(p_search => ''L8TEST'', p_limit => 1)')::integer, 1,
  'a page of one row has one row'
);
select is(
  tests.run(1, 'select total_count from public.logistics_directory_list(p_search => ''L8TEST'', p_limit => 1)')::integer, 3,
  'and still knows the total'
);
select throws_ok(
  $$ select tests.run(1, format('select public.logistics_directory_company(%L)', gen_random_uuid())) $$,
  'P0002', 'company not found', 'an unknown company is not found'
);

-- A renewal clears the warning: an approved, in-date document of the same
-- requirement and owner replaces the one that expired.
select is(tests.stat(2, 2, 'documents_expired'), '1', 'before the renewal the carrier has one expired document');
insert into public.documents (company_id, requirement_id, owner_type, owner_id, storage_path, status, expires_at)
select company_id, requirement_id, owner_type, owner_id, 'secret/path/renewed.pdf', 'approved', now() + interval '1 year'
from public.documents where company_id = tests.cid(2) and owner_type = 'vehicle' and status = 'approved' limit 1;
select is(tests.stat(2, 2, 'documents_expired'), '0', 'a renewed document no longer counts as expired');
select is(tests.dir(1, 'p_expired_only => true, p_search => ''L8TEST'''), 0, 'nor does it keep the company in the expired-only filter');
select is(
  (tests.run(2, format('select public.logistics_directory_company(%L)', tests.cid(2)))::jsonb -> 'documents' @? '$[*] ? (@.expired == true)')::text,
  'false', 'nor is it flagged in the file'
);

-- ---------------------------------------------------------------------------
-- The bitácora (L-D4)
-- ---------------------------------------------------------------------------
create table tests.n (name text primary key, v integer);

insert into tests.n select 'file_before', tests.audit_rows(2);
select tests.run(2, format('select public.logistics_directory_company(%L)', tests.cid(3)));
select is(tests.audit_rows(2) - (select v from tests.n where name = 'file_before'), 1, 'opening a file is one row of audit_log');
select results_eq(
  $$ select actor_id, action, record_id, company_id, new_data ->> 'view'
     from public.audit_log where table_name = 'directory_views' and actor_id = tests.id(2) and record_id = tests.cid(3) $$,
  $$ values (tests.id(2), 'insert', tests.cid(3), tests.cid(3), 'profile') $$,
  'with who, which company and that it was a file'
);

insert into tests.n select 'list_before', tests.audit_rows(1);
select tests.run(1, 'select count(*) from public.logistics_directory_list(p_search => ''zzz-no-match'', p_kind => ''carrier'')');
select is(tests.audit_rows(1) - (select v from tests.n where name = 'list_before'), 1, 'a list consult is one row, even without results');
select results_eq(
  $$ select action, record_id, new_data ->> 'view', new_data ->> 'kind', new_data ->> 'search'
     from public.audit_log where table_name = 'directory_views' and actor_id = tests.id(1)
       and new_data ->> 'search' = 'zzz-no-match' $$,
  $$ values ('insert', null::uuid, 'list', 'carrier', 'zzz-no-match') $$,
  'with the filters it used'
);
select is(tests.audit_rows(n), 0, label || ' left no row: a refused call is not a consult')
from (values (3, 'an employee without the key'), (4, 'a deactivated employee'), (5, 'a client'), (6, 'a carrier'),
             (7, 'the admin'), (8, 'an employee without the second factor')) x (n, label);
select ok(
  not exists (select 1 from public.audit_log where table_name = 'directory_views' and actor_id is null),
  'every row has its author'
);

-- The principal reads it in the history of the employee (L3), as "directory",
-- without the text that was searched.
select cmp_ok(
  tests.run(1, format('select count(*) from public.logistics_employee_activity(%L, ''directory'')', tests.id(2)))::integer,
  '>', 0, 'the history of an employee lists the consults under "directory"'
);
select ok(
  tests.run(1, format($q$ select bool_and(not (coalesce(after_data, '{}'::jsonb) ? 'search')
                                   and coalesce(after_data ->> 'view', '') in ('list', 'profile'))::text
                          from public.logistics_employee_activity(%L, 'directory') where table_name = 'directory_views' $q$, tests.id(2)))::boolean,
  'whose detail keeps the kind of consult and nothing else'
);

select * from finish();
rollback;
