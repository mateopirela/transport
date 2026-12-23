-- M2 · Directorio y cola de verificación sin topes (L-D1, L-D4, L-D5):
--   * who calls each paged RPC: the file (summary, vehicles, documents) answers
--     the principal and an employee with `directory.view`; the queue (documents,
--     companies) answers the principal and an employee with `directory.verify`.
--     Not an employee with only the other key, with neither, a deactivated one,
--     one without the second factor, a client, a carrier, the admin or anon;
--     the two internal helpers answer to nobody;
--   * page 2 and the next ones return what the old functions cut (230 vehicles,
--     320 documents, 300+ documents and companies in the queue): no row repeats,
--     none is skipped, and the first pages agree with the old functions;
--   * the bounds of p_limit (1 to 100) and p_offset (0 or more) are refused, not
--     clamped; an unknown company is P0002;
--   * the columns are those of the old functions (no new data) and an employee
--     still gets no money (billed and pending are null for them);
--   * the queue pages by the group of the old cap (what fails first);
--   * audit (L-D4): a view of a file or of the queue is one row, not one per page,
--     a refused call writes none, and the old function still writes its own.
-- The same roles against every table and RPC: supabase/seed-tests/security_matrix.
begin;
create extension if not exists pgtap with schema extensions;

select plan(149);

-- ---------------------------------------------------------------------------
-- Helpers (rolled back with the transaction)
-- ---------------------------------------------------------------------------
create schema tests;
grant usage on schema tests to authenticated, anon;

create function tests.id(p_n integer)
returns uuid
language sql
immutable
as $$ select ('a9c00000-0000-4000-8000-' || lpad(p_n::text, 12, '0'))::uuid $$;

create function tests.cid(p_n integer)
returns uuid
language sql
immutable
as $$ select ('c9c00000-0000-4000-8000-' || lpad(p_n::text, 12, '0'))::uuid $$;

create function tests.new_user(p_n integer, p_role text)
returns void
language sql
as $$
  insert into auth.users (id, aud, role, email, email_confirmed_at, raw_user_meta_data, created_at, updated_at)
  values (tests.id(p_n), 'authenticated', 'authenticated', 'm2-' || p_n || '@m2.test', now(),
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

-- The paged calls as user p_n: the json of one page.
create function tests.vehicles(p_n integer, p_company integer, p_limit integer, p_offset integer, p_aal text default 'aal2')
returns jsonb
language sql
as $$
  select tests.run(p_n, format('select public.logistics_directory_company_vehicles(%L, %s, %s)::text',
                               tests.cid(p_company), p_limit, p_offset), p_aal)::jsonb
$$;

create function tests.documents(p_n integer, p_company integer, p_limit integer, p_offset integer, p_aal text default 'aal2')
returns jsonb
language sql
as $$
  select tests.run(p_n, format('select public.logistics_directory_company_documents(%L, %s, %s)::text',
                               tests.cid(p_company), p_limit, p_offset), p_aal)::jsonb
$$;

create function tests.queue_documents(p_n integer, p_limit integer, p_offset integer, p_aal text default 'aal2')
returns jsonb
language sql
as $$
  select tests.run(p_n, format('select public.logistics_verification_queue_documents(%s, %s)::text', p_limit, p_offset), p_aal)::jsonb
$$;

create function tests.queue_companies(p_n integer, p_limit integer, p_offset integer, p_aal text default 'aal2')
returns jsonb
language sql
as $$
  select tests.run(p_n, format('select public.logistics_verification_queue_companies(%s, %s)::text', p_limit, p_offset), p_aal)::jsonb
$$;

create function tests.audit_rows(p_actor integer, p_view text)
returns integer
language sql
as $$
  select count(*)::integer from public.audit_log
  where table_name = 'directory_views' and actor_id = tests.id(p_actor) and new_data ->> 'view' = p_view
$$;

-- The ids of the items of one page, in order.
create function tests.ids(p_page jsonb)
returns text[]
language sql
immutable
as $$ select coalesce(array(select e ->> 'id' from jsonb_array_elements(p_page -> 'items') e), '{}') $$;

grant execute on all functions in schema tests to authenticated, anon;

-- ---------------------------------------------------------------------------
-- Fixtures: 1 P principal · 2 A employee with directory.view · 3 B employee
-- with only loads.view · 4 D employee with directory.view, deactivated ·
-- 5 S client · 6 M manager of the carrier · 7 Z admin · 9 V employee with
-- directory.verify · 8 U employee with both keys (only the audit tests use it) ·
-- 10 W employee with directory.verify, deactivated
-- Companies: 1 client · 2 carrier with 230 vehicles and 320 documents (310 of
-- them pending) · 3 company with a malformed RFC, in review
-- plus 305 more companies in review.
-- ---------------------------------------------------------------------------
select tests.new_user(n, r) from (values
  (1, 'shipper'), (2, 'logistics_employee'), (3, 'logistics_employee'), (4, 'logistics_employee'),
  (5, 'shipper'), (6, 'manager'), (7, 'shipper'), (8, 'logistics_employee'), (9, 'logistics_employee'),
  (10, 'logistics_employee')) u (n, r);
update public.profiles set role = 'logistics', role_before_logistics = 'shipper' where id = tests.id(1);
update public.profiles set role = 'admin' where id = tests.id(7);

insert into public.logistics_staff (user_id, active, deactivated_at)
values (tests.id(2), true, null), (tests.id(3), true, null), (tests.id(4), false, now()),
       (tests.id(8), true, null), (tests.id(9), true, null), (tests.id(10), false, now());
insert into public.logistics_permissions (user_id, perm) values
  (tests.id(2), 'directory.view'), (tests.id(3), 'loads.view'), (tests.id(8), 'directory.view'),
  (tests.id(8), 'directory.verify'), (tests.id(9), 'directory.verify');

insert into public.companies (id, type, legal_name, rfc, status, taxpayer_type) values
  (tests.cid(1), 'shipper', 'Envíos M2TEST SA de CV', 'EWD050505GH5', 'approved', 'moral'),
  (tests.cid(2), 'carrier', 'Fletes M2TEST SA de CV', 'FWD040404CD4', 'approved', 'moral'),
  (tests.cid(3), 'carrier', 'Mal RFC M2TEST SA de CV', 'MALO', 'pending_review', 'moral');
update public.profiles set company_id = tests.cid(1) where id = tests.id(5);
update public.profiles set company_id = tests.cid(2) where id = tests.id(6);

-- 305 more companies in review, with RFCs of the right shape.
insert into public.companies (id, type, legal_name, rfc, status, taxpayer_type)
select ('c9c10000-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid, 'shipper', 'Cola M2TEST ' || n,
       'MTT' || lpad(n::text, 6, '0') || 'AB1', 'pending_review', 'moral'
from generate_series(1, 305) n;

set local session_replication_role = replica;

insert into public.vehicles (id, company_id, kind, plate, unit_type, capacity_kg, business_unit_id)
select ('d9c00000-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid, tests.cid(2), 'rigid', 'M2P' || lpad(n::text, 4, '0'),
       'dry_van', 10000 + n, gen_random_uuid()
from generate_series(1, 230) n;
insert into public.vehicle_availability (company_id, vehicle_id, available_from, location, city, state)
values (tests.cid(2), 'd9c00000-0000-4000-8000-000000000001', now() - interval '1 hour',
        'SRID=4326;POINT(-100.3 25.6)'::geography, 'Monterrey', 'Nuevo León');

-- 320 documents of the carrier: 310 pending, 10 approved. The same created_at on
-- purpose (one transaction): the order must not depend on it.
insert into public.documents (company_id, requirement_id, owner_type, owner_id, storage_path, file_name, status, expires_at)
select tests.cid(2), r.id, 'vehicle', ('d9c00000-0000-4000-8000-' || lpad(((n - 1) % 230 + 1)::text, 12, '0'))::uuid,
       'secret/m2/' || n || '-' || gen_random_uuid() || '.pdf', 'privado.pdf',
       case when n <= 310 then 'pending_review' else 'approved' end::public.verification_status,
       case when n > 310 then now() + interval '1 year' end
from generate_series(1, 320) n
join public.document_requirements r on r.code = case when n <= 230 then 'vehicle_registration_card' else 'vehicle_insurance_policy' end;
-- The company with the malformed RFC has a pending document, the newest of all.
insert into public.documents (company_id, requirement_id, owner_type, owner_id, storage_path, file_name, status, created_at)
select tests.cid(3), r.id, 'company', tests.cid(3), 'secret/m2/bad-' || gen_random_uuid() || '.pdf', 'privado.pdf',
       'pending_review', now() + interval '1 day'
from public.document_requirements r where r.code = 'tax_status_certificate';

set local session_replication_role = origin;

-- ---------------------------------------------------------------------------
-- Who calls each RPC
-- ---------------------------------------------------------------------------
select is(jsonb_array_length(tests.vehicles(1, 2, 10, 0) -> 'items'), 10, 'vehicles: the principal reads a page');
select is(jsonb_array_length(tests.vehicles(2, 2, 10, 0) -> 'items'), 10, 'vehicles: an employee with directory.view reads a page');
select is(jsonb_array_length(tests.documents(1, 2, 10, 0) -> 'items'), 10, 'documents: the principal reads a page');
select is(jsonb_array_length(tests.documents(2, 2, 10, 0) -> 'items'), 10, 'documents: an employee with directory.view reads a page');
select is(tests.run(1, format('select public.logistics_directory_company_summary(%L) is not null', tests.cid(2)))::boolean, true,
          'summary: the principal reads it');
select is(tests.run(2, format('select public.logistics_directory_company_summary(%L) is not null', tests.cid(2)))::boolean, true,
          'summary: an employee with directory.view reads it');
select is(jsonb_array_length(tests.queue_documents(1, 10, 0) -> 'items'), 10, 'queue documents: the principal reads a page');
select is(jsonb_array_length(tests.queue_documents(9, 10, 0) -> 'items'), 10, 'queue documents: an employee with directory.verify reads a page');
select is(jsonb_array_length(tests.queue_companies(1, 10, 0) -> 'items'), 10, 'queue companies: the principal reads a page');
select is(jsonb_array_length(tests.queue_companies(9, 10, 0) -> 'items'), 10, 'queue companies: an employee with directory.verify reads a page');

-- The directory functions: refused to everyone who is not the principal or directory.view.
select throws_ok(
  format($q$ select tests.run(%s, format(%L, tests.cid(2)), %L) $q$, n, sql, aal),
  '42501', null, label || ' cannot call ' || fn
)
from (values
  ('logistics_directory_company_summary', 'select public.logistics_directory_company_summary(%L)::text'),
  ('logistics_directory_company_vehicles', 'select public.logistics_directory_company_vehicles(%L, 10, 0)::text'),
  ('logistics_directory_company_documents', 'select public.logistics_directory_company_documents(%L, 10, 0)::text')
) f (fn, sql)
cross join (values
  (3, 'aal2', 'an employee without directory.view'), (4, 'aal2', 'a deactivated employee'),
  (9, 'aal2', 'an employee with only directory.verify'),
  (2, 'aal1', 'an employee without the second factor'), (1, 'aal1', 'the principal without the second factor'),
  (5, 'aal2', 'a client'), (6, 'aal2', 'a carrier'), (7, 'aal2', 'the admin')) x (n, aal, label);
select throws_ok(
  format($q$ select tests.run_anon(format(%L, tests.cid(2))) $q$, sql),
  '42501', null, 'anon cannot call ' || fn
)
from (values
  ('logistics_directory_company_summary', 'select public.logistics_directory_company_summary(%L)::text'),
  ('logistics_directory_company_vehicles', 'select public.logistics_directory_company_vehicles(%L, 10, 0)::text'),
  ('logistics_directory_company_documents', 'select public.logistics_directory_company_documents(%L, 10, 0)::text')
) f (fn, sql);

-- The queue functions: refused to everyone who is not the principal or directory.verify.
select throws_ok(
  format($q$ select tests.run(%s, %L, %L) $q$, n, sql, aal),
  '42501', null, label || ' cannot call ' || fn
)
from (values
  ('logistics_verification_queue_documents', 'select public.logistics_verification_queue_documents(10, 0)::text'),
  ('logistics_verification_queue_companies', 'select public.logistics_verification_queue_companies(10, 0)::text')
) f (fn, sql)
cross join (values
  (2, 'aal2', 'an employee with only directory.view'), (3, 'aal2', 'an employee without directory.verify'),
  (10, 'aal2', 'a deactivated employee'),
  (9, 'aal1', 'an employee without the second factor'), (1, 'aal1', 'the principal without the second factor'),
  (5, 'aal2', 'a client'), (6, 'aal2', 'a carrier'), (7, 'aal2', 'the admin')) x (n, aal, label);
select throws_ok(
  format($q$ select tests.run_anon(%L) $q$, sql),
  '42501', null, 'anon cannot call ' || fn
)
from (values
  ('logistics_verification_queue_documents', 'select public.logistics_verification_queue_documents(10, 0)::text'),
  ('logistics_verification_queue_companies', 'select public.logistics_verification_queue_companies(10, 0)::text')
) f (fn, sql);

-- The internal helpers answer to nobody.
select throws_ok(
  format($q$ select tests.run(1, format(%L, tests.cid(2))) $q$, sql),
  '42501', null, 'not even the principal can call ' || fn
)
from (values
  ('logistics_directory_record_view', 'select public.logistics_directory_record_view(null, ''profile'', %L)::text'),
  ('logistics_directory_company_summary_json', 'select public.logistics_directory_company_summary_json(%L, true)::text')
) f (fn, sql);

-- ---------------------------------------------------------------------------
-- Page 2 returns what was cut before
-- ---------------------------------------------------------------------------
select is((tests.vehicles(1, 2, 100, 0) ->> 'total')::integer, 230, 'vehicles: the total is the whole fleet');
select is(jsonb_array_length(tests.vehicles(1, 2, 100, 200) -> 'items'), 30, 'vehicles: the third page holds the 30 the file used to cut');
select is(
  (select count(distinct x) from unnest(
     tests.ids(tests.vehicles(1, 2, 100, 0)) || tests.ids(tests.vehicles(1, 2, 100, 100)) || tests.ids(tests.vehicles(1, 2, 100, 200))) x),
  230::bigint, 'vehicles: three pages cover the 230 units with no repeat'
);
select is(
  tests.ids(tests.vehicles(1, 2, 100, 0)) || tests.ids(tests.vehicles(1, 2, 100, 100)) || tests.ids(tests.vehicles(1, 2, 100, 200)),
  array(select id::text from public.vehicles where company_id = tests.cid(2) order by plate, id),
  'vehicles: the pages follow plate, then id'
);
select is(
  tests.ids(tests.vehicles(1, 2, 7, 13)),
  (array(select id::text from public.vehicles where company_id = tests.cid(2) order by plate, id))[14:20],
  'vehicles: an offset that is not a multiple of the limit lands on the right rows'
);
select is(jsonb_array_length(tests.vehicles(1, 2, 100, 230) -> 'items'), 0, 'vehicles: past the end is an empty page, with the total');
select is((tests.vehicles(1, 2, 100, 230) ->> 'total')::integer, 230, 'vehicles: the total stays past the end');
select is(
  array(select e ->> 'id' from jsonb_array_elements(
    tests.run(1, format('select public.logistics_directory_company(%L)::text', tests.cid(2)))::jsonb -> 'fleet') e),
  tests.ids(tests.vehicles(1, 2, 100, 0)) || tests.ids(tests.vehicles(1, 2, 100, 100)),
  'vehicles: the first 200 are what the old file returned'
);
select is(tests.vehicles(1, 2, 100, 0) -> 'items' -> 0 ->> 'available_city', 'Monterrey', 'vehicles: availability comes with the unit');

select is((tests.documents(1, 2, 100, 0) ->> 'total')::integer, 320, 'documents: the total is every document');
select is(jsonb_array_length(tests.documents(1, 2, 100, 300) -> 'items'), 20, 'documents: the fourth page holds the 20 the file used to cut');
select is(
  (select count(distinct x) from unnest(
     tests.ids(tests.documents(1, 2, 100, 0)) || tests.ids(tests.documents(1, 2, 100, 100)) ||
     tests.ids(tests.documents(1, 2, 100, 200)) || tests.ids(tests.documents(1, 2, 100, 300))) x),
  320::bigint, 'documents: four pages cover the 320 documents with no repeat, though they share a date'
);
select is(
  tests.ids(tests.documents(1, 2, 25, 0)) || tests.ids(tests.documents(1, 2, 25, 25)),
  (select array_agg(d.id::text order by d.owner_type, r.sort_order, d.created_at desc, d.id)
   from (select * from public.documents where company_id = tests.cid(2) and archived_at is null
         order by owner_type, (select sort_order from public.document_requirements x where x.id = requirement_id),
                  created_at desc, id limit 50) d
   join public.document_requirements r on r.id = d.requirement_id),
  'documents: the pages follow owner, requirement, newest first, then id'
);
select ok(
  tests.ids(tests.documents(1, 2, 100, 0)) <@ array(select id::text from public.documents where company_id = tests.cid(2)),
  'documents: every item is a document of the company'
);
select ok(
  (select bool_and(e ->> 'owner_label' like 'M2P%') from jsonb_array_elements(tests.documents(1, 2, 100, 0) -> 'items') e),
  'documents: the owner label is the plate of the unit'
);

-- The queue: its totals are the real ones and the pages cover them.
select is(
  (tests.queue_documents(9, 100, 0) ->> 'total')::integer,
  (select count(*)::integer from public.documents d join public.companies c on c.id = d.company_id and c.archived_at is null
   where d.status = 'pending_review' and d.archived_at is null),
  'queue documents: the total is every pending document'
);
select cmp_ok((tests.queue_documents(9, 100, 0) ->> 'total')::integer, '>', 300, 'queue documents: there are more than the 300 the queue used to cut');
select is(
  (select count(distinct x) from generate_series(0, 3) g,
     lateral unnest(tests.ids(tests.queue_documents(9, 100, g * 100))) x),
  (select least(400, (tests.queue_documents(9, 1, 0) ->> 'total')::integer)::bigint),
  'queue documents: pages of 100 repeat no row'
);
select ok(
  array(select e ->> 'id' from jsonb_array_elements(
    tests.run(9, 'select public.logistics_verification_queue()::text')::jsonb -> 'documents') e)
  <@ (select array_agg(x) from generate_series(0, 20) g,
        lateral unnest(tests.ids(tests.queue_documents(9, 100, g * 100))) x),
  'queue documents: the pages hold every document the old queue returned'
);
select is(
  (select count(distinct x) from generate_series(0, 20) g, lateral unnest(tests.ids(tests.queue_documents(9, 100, g * 100))) x)::integer,
  (tests.queue_documents(9, 1, 0) ->> 'total')::integer,
  'queue documents: the pages together hold every pending document'
);
select is(jsonb_array_length(tests.queue_documents(9, 100, 100000) -> 'items'), 0, 'queue documents: past the end is an empty page');
select ok(
  (select array_position(a, (select id::text from public.documents where company_id = tests.cid(3)))
        < array_position(a, (select id::text from public.documents where company_id = tests.cid(2) and status = 'pending_review' limit 1))
   from (select array_agg(x order by g, o) a from generate_series(0, 20) g,
           lateral unnest(tests.ids(tests.queue_documents(9, 100, g * 100))) with ordinality u (x, o)) q),
  'queue documents: what fails the shape of the RFC comes before what only could not be validated, though it is the newest'
);

select is(
  (tests.queue_companies(9, 100, 0) ->> 'total')::integer,
  (select count(*)::integer from public.companies c where c.status = 'pending_review' and c.archived_at is null),
  'queue companies: the total is every company in review'
);
select cmp_ok((tests.queue_companies(9, 100, 0) ->> 'total')::integer, '>', 300, 'queue companies: there are more than the 300 the queue used to cut');
select is(
  (select count(distinct x) from generate_series(0, 20) g, lateral unnest(tests.ids(tests.queue_companies(9, 100, g * 100))) x)::integer,
  (tests.queue_companies(9, 1, 0) ->> 'total')::integer,
  'queue companies: the pages together hold every company in review, with no repeat'
);
select ok(
  array(select e ->> 'id' from jsonb_array_elements(
    tests.run(9, 'select public.logistics_verification_queue()::text')::jsonb -> 'companies') e)
  <@ (select array_agg(x) from generate_series(0, 20) g, lateral unnest(tests.ids(tests.queue_companies(9, 100, g * 100))) x),
  'queue companies: the pages hold every company the old queue returned'
);
select ok(
  (select array_position(a, tests.cid(3)::text) < array_position(a, 'c9c10000-0000-4000-8000-000000000001')
   from (select array_agg(x order by g, o) a from generate_series(0, 20) g,
           lateral unnest(tests.ids(tests.queue_companies(9, 100, g * 100))) with ordinality u (x, o)) q),
  'queue companies: what fails the shape of the RFC goes before the rest'
);
select is(
  tests.ids(tests.queue_companies(9, 10, 0)) || tests.ids(tests.queue_companies(9, 10, 10)),
  tests.ids(tests.queue_companies(9, 20, 0)),
  'queue companies: two pages of 10 are the page of 20'
);

-- ---------------------------------------------------------------------------
-- Bounds
-- ---------------------------------------------------------------------------
select throws_ok(
  format($q$ select tests.run(1, format(%L, tests.cid(2))) $q$, replace(sql, '#', arg)),
  '22023', null, fn || ' refuses ' || arg
)
from (values
  ('logistics_directory_company_vehicles', 'select public.logistics_directory_company_vehicles(%L, #)::text'),
  ('logistics_directory_company_documents', 'select public.logistics_directory_company_documents(%L, #)::text')
) f (fn, sql)
cross join (values ('0, 0'), ('101, 0'), ('-5, 0'), ('null, 0'), ('10, -1'), ('10, null')) a (arg);
select throws_ok(
  format($q$ select tests.run(9, %L) $q$, replace(sql, '#', arg)),
  '22023', null, fn || ' refuses ' || arg
)
from (values
  ('logistics_verification_queue_documents', 'select public.logistics_verification_queue_documents(#)::text'),
  ('logistics_verification_queue_companies', 'select public.logistics_verification_queue_companies(#)::text')
) f (fn, sql)
cross join (values ('0, 0'), ('101, 0'), ('-5, 0'), ('null, 0'), ('10, -1'), ('10, null')) a (arg);
select is((tests.vehicles(1, 2, 100, 0) ->> 'limit')::integer, 100, 'the largest page, 100, is accepted');
select is((tests.vehicles(1, 2, 1, 0) ->> 'limit')::integer, 1, 'the smallest page, 1, is accepted');
select throws_ok(
  $$ select tests.run(1, format('select public.logistics_directory_company_vehicles(%L, 10, 0)::text', gen_random_uuid())) $$,
  'P0002', null, 'a company that does not exist is P0002 (vehicles)'
);
select throws_ok(
  $$ select tests.run(1, format('select public.logistics_directory_company_documents(%L, 10, 0)::text', gen_random_uuid())) $$,
  'P0002', null, 'a company that does not exist is P0002 (documents)'
);
select throws_ok(
  $$ select tests.run(1, format('select public.logistics_directory_company_summary(%L)::text', gen_random_uuid())) $$,
  'P0002', null, 'a company that does not exist is P0002 (summary)'
);

-- ---------------------------------------------------------------------------
-- No new data
-- ---------------------------------------------------------------------------
select is(
  array(select k from jsonb_object_keys(tests.vehicles(2, 2, 1, 0) -> 'items' -> 0) k order by k),
  array['available_city', 'available_from', 'available_state', 'capacity_kg', 'fleet_number', 'id', 'kind',
        'missing_documents', 'plate', 'unit_type'],
  'vehicles: the same keys as the fleet of the old file'
);
select is(
  array(select k from jsonb_object_keys(tests.documents(2, 2, 1, 0) -> 'items' -> 0) k order by k),
  array['expired', 'expires_at', 'id', 'owner_label', 'owner_type', 'requirement', 'status', 'submitted_at'],
  'documents: the same keys as the documents of the old file, and no file or path'
);
select is(
  array(select k from jsonb_object_keys((tests.queue_documents(9, 1, 0) -> 'items' -> 0) - 'source_check') k order by k),
  array(select k from jsonb_object_keys(
    tests.run(9, 'select public.logistics_verification_queue()::text')::jsonb -> 'documents' -> 0) k order by k),
  'queue documents: the same keys as the old queue, and the check of M3'
);
select is(
  array(select k from jsonb_object_keys(tests.queue_companies(9, 1, 0) -> 'items' -> 0) k order by k),
  array(select k from jsonb_object_keys(
    tests.run(9, 'select public.logistics_verification_queue()::text')::jsonb -> 'companies' -> 0) k order by k),
  'queue companies: the same keys as the old queue'
);
select is(
  array(select k from jsonb_object_keys(
    tests.run(2, format('select public.logistics_directory_company_summary(%L)::text', tests.cid(2)))::jsonb) k order by k),
  array['company', 'documents_total', 'fleet_total', 'missing_documents', 'routes', 'stats'],
  'summary: the old file without its two long lists'
);
select is(
  tests.run(1, format('select public.logistics_directory_company_summary(%L)::text', tests.cid(2)))::jsonb,
  tests.run(1, format('select public.logistics_directory_company(%L)::text', tests.cid(2)))::jsonb - 'fleet' - 'documents',
  'summary: the principal gets exactly the old file minus the fleet and the documents'
);
select is(
  tests.run(2, format('select public.logistics_directory_company_summary(%L)::text', tests.cid(2)))::jsonb,
  tests.run(2, format('select public.logistics_directory_company(%L)::text', tests.cid(2)))::jsonb - 'fleet' - 'documents',
  'summary: an employee gets exactly the old file minus the fleet and the documents'
);
select is(
  jsonb_typeof(tests.run(2, format('select public.logistics_directory_company_summary(%L)::text', tests.cid(2)))::jsonb -> 'stats' -> 'billed_cents'),
  'null', 'an employee still gets no money: billed is null'
);
select is(
  jsonb_typeof(tests.run(2, format('select public.logistics_directory_company_summary(%L)::text', tests.cid(2)))::jsonb -> 'stats' -> 'pending_cents'),
  'null', 'an employee still gets no money: pending is null'
);
select is(
  jsonb_typeof(tests.run(1, format('select public.logistics_directory_company_summary(%L)::text', tests.cid(2)))::jsonb -> 'stats' -> 'billed_cents'),
  'number', 'the principal does get the money'
);
select is(
  (select count(*)::integer from jsonb_object_keys(tests.run(2, format('select public.logistics_directory_company_summary(%L)::text', tests.cid(2)))::jsonb -> 'stats') k
   where k in ('commission_bps', 'commission_cents', 'margin_cents', 'carrier_net_cents', 'client_amount_cents', 'payment_terms_days')),
  0, 'summary: no commission, margin or payment terms'
);
select is(
  tests.run(2, 'select count(*) from public.vehicles'), '0', 'an employee with directory.view still reads no vehicle row'
);
select is(
  tests.run(9, 'select count(*) from public.documents'), '0', 'an employee with directory.verify still reads no document row'
);

-- ---------------------------------------------------------------------------
-- Audit: a view is one row, not one per page
-- ---------------------------------------------------------------------------
-- User 8 has made no call above: its rows are only these.
select lives_ok(
  $$ select tests.run(8, format('select public.logistics_directory_company_summary(%L)::text', tests.cid(2))),
            tests.vehicles(8, 2, 100, 0), tests.vehicles(8, 2, 100, 100), tests.vehicles(8, 2, 100, 200),
            tests.documents(8, 2, 100, 0), tests.documents(8, 2, 100, 300) $$,
  'a file read in six calls: summary, three pages of vehicles, two of documents'
);
select is(tests.audit_rows(8, 'profile'), 1, 'is one row, not six');
select is(
  (select count(*)::integer from public.audit_log where table_name = 'directory_views' and actor_id = tests.id(8)
     and new_data ->> 'view' = 'profile' and company_id = tests.cid(2) and record_id = tests.cid(2)
     and new_data ->> 'kind' = 'carrier'),
  1, 'that row names the company and its kind, as the old function writes it'
);
select lives_ok(
  $$ select tests.queue_documents(8, 100, 0), tests.queue_documents(8, 100, 100), tests.queue_documents(8, 100, 200),
            tests.queue_companies(8, 100, 0), tests.queue_companies(8, 100, 100) $$,
  'the queue read in five calls'
);
select is(tests.audit_rows(8, 'verification_queue'), 1, 'is one row, not five');
select is(
  (select count(*)::integer from public.audit_log where table_name = 'directory_views' and actor_id = tests.id(8)
     and new_data ->> 'view' = 'verification_queue' and company_id is null and record_id is null),
  1, 'the queue row names no company'
);
select lives_ok(
  $$ select tests.vehicles(8, 2, 10, 10), tests.documents(8, 2, 10, 10) $$,
  'more pages of the same file'
);
select is(tests.audit_rows(8, 'profile'), 1, 'still one row');
select lives_ok(
  $$ select tests.run(8, format('select public.logistics_directory_company_vehicles(%L, 10, 0)::text', tests.cid(1))) $$,
  'a page of another company'
);
select is(tests.audit_rows(8, 'profile'), 2, 'another company is another view, so another row');
select lives_ok(
  $$ select tests.run(8, format('select public.logistics_directory_company(%L)::text', tests.cid(2))),
            tests.run(8, format('select public.logistics_directory_company(%L)::text', tests.cid(2))) $$,
  'the old file, twice'
);
select is(tests.audit_rows(8, 'profile'), 4, 'the old function still writes a row on every call');
select lives_ok(
  $$ select tests.run(8, 'select public.logistics_verification_queue()::text') $$,
  'the old queue'
);
select is(tests.audit_rows(8, 'verification_queue'), 2, 'the old queue still writes its row on every call');
select is(
  (select count(*)::integer from public.audit_log where table_name = 'directory_views' and actor_id = tests.id(3)), 0,
  'a refused call writes nothing (employee without the key)'
);
select is(
  (select count(*)::integer from public.audit_log where table_name = 'directory_views' and actor_id = tests.id(5)), 0,
  'a refused call writes nothing (client)'
);
select is(
  (select count(*)::integer from public.audit_log where table_name = 'directory_views' and actor_id = tests.id(10)), 0,
  'a refused call writes nothing (deactivated employee)'
);
select is(
  (select count(*)::integer from public.audit_log where table_name = 'directory_views' and actor_id = tests.id(2)
     and new_data ->> 'view' = 'verification_queue'), 0,
  'the employee with directory.view alone left no queue row'
);
select ok(
  (tests.run(1, format('select count(*) > 0 from public.logistics_employee_activity(%L, %L) where table_name = ''directory_views''',
                       tests.id(8), 'directory'))::boolean),
  'the history of an employee (L3) lists the views under "directory"'
);

-- The window of 10 minutes: a view older than that does not count, a recent one does.
-- (The fixture rows are written as postgres; audit_log cannot be edited afterwards.)
insert into public.audit_log (occurred_at, actor_id, action, table_name, record_id, company_id, new_data) values
  (now() - interval '11 minutes', tests.id(1), 'insert', 'directory_views', tests.cid(1), tests.cid(1), '{"view":"profile","kind":"shipper"}'),
  (now() - interval '5 minutes', tests.id(1), 'insert', 'directory_views', tests.cid(3), tests.cid(3), '{"view":"profile","kind":"carrier"}');
select lives_ok(
  $$ select tests.run(1, format('select public.logistics_directory_company_summary(%L)::text', tests.cid(1))),
            tests.run(1, format('select public.logistics_directory_company_summary(%L)::text', tests.cid(3))) $$,
  'a file read after an old view and one read after a recent view'
);
select is(
  (select count(*)::integer from public.audit_log where table_name = 'directory_views' and actor_id = tests.id(1)
     and company_id = tests.cid(1)),
  2, 'a view 11 minutes after the last one is a new row'
);
select is(
  (select count(*)::integer from public.audit_log where table_name = 'directory_views' and actor_id = tests.id(1)
     and company_id = tests.cid(3)),
  1, 'a view 5 minutes after the last one is not'
);

select * from finish();
rollback;
