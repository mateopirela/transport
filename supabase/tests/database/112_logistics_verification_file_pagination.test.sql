-- M2b · The file of the reviewer without a cap (L-D1, L-D4, L-D5):
--   * who calls logistics_verification_company_documents: the principal and an employee
--     with `directory.verify`, with the second factor. Not an employee with only
--     `directory.view` or without the key, a deactivated one, one without the second
--     factor, a client, a carrier, the admin or anon;
--   * a company with 320 documents (310 pending): the pages cover all of them, in the
--     order of the file (pending first), none repeated or skipped, and document 305
--     (the old function cut at 300) is reachable;
--   * the target document lands on the page that holds it (one call), whatever p_offset
--     says; a document of another company or one that does not exist is never revealed
--     (target_found is false, p_offset is used as given);
--   * the bounds of p_limit (1 to 100) and p_offset (0 or more) are refused with 22023,
--     not clamped; an unknown company is P0002;
--   * the columns are those of the old function (the same items, no new data) and the
--     documents of another company are never returned;
--   * audit (L-D4): the file read in several pages, and a target call, are one row per
--     person, company and 10 minutes; a refused call writes none.
-- The same roles against every table and RPC: supabase/seed-tests/security_matrix.
begin;
create extension if not exists pgtap with schema extensions;

select plan(56);

-- ---------------------------------------------------------------------------
-- Helpers (rolled back with the transaction)
-- ---------------------------------------------------------------------------
create schema tests;
grant usage on schema tests to authenticated, anon;

create function tests.id(p_n integer)
returns uuid
language sql
immutable
as $$ select ('a9d00000-0000-4000-8000-' || lpad(p_n::text, 12, '0'))::uuid $$;

create function tests.cid(p_n integer)
returns uuid
language sql
immutable
as $$ select ('c9d00000-0000-4000-8000-' || lpad(p_n::text, 12, '0'))::uuid $$;

create function tests.new_user(p_n integer, p_role text)
returns void
language sql
as $$
  insert into auth.users (id, aud, role, email, email_confirmed_at, raw_user_meta_data, created_at, updated_at)
  values (tests.id(p_n), 'authenticated', 'authenticated', 'm2b-' || p_n || '@m2b.test', now(),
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


-- The page as user p_n: the json of one page of the documents of company p_company.
create function tests.page(p_n integer, p_company integer, p_limit integer, p_offset integer,
                           p_doc uuid default null, p_aal text default 'aal2')
returns jsonb
language sql
as $$
  select tests.run(p_n, format('select public.logistics_verification_company_documents(%L, %s, %s, %L)::text',
                               tests.cid(p_company), p_limit, p_offset, p_doc), p_aal)::jsonb
$$;

-- The ids of the items of one page, in order.
create function tests.ids(p_page jsonb)
returns text[]
language sql
immutable
as $$ select coalesce(array(select e ->> 'id' from jsonb_array_elements(p_page -> 'items') e), '{}') $$;

-- The order the file must show, computed apart from the function under test.
create function tests.expected(p_company integer)
returns text[]
language sql
as $$
  select array(
    select d.id::text from public.documents d
    join public.document_requirements r on r.id = d.requirement_id
    where d.company_id = tests.cid(p_company) and d.archived_at is null
    order by (d.status = 'pending_review') desc, d.owner_type, r.sort_order, d.created_at desc, d.id)
$$;

create function tests.audit_rows(p_actor integer)
returns integer
language sql
as $$
  select count(*)::integer from public.audit_log
  where table_name = 'directory_views' and actor_id = tests.id(p_actor) and new_data ->> 'view' = 'verification_company'
$$;

grant execute on all functions in schema tests to authenticated, anon;

-- ---------------------------------------------------------------------------
-- Fixtures: 1 P principal · 2 V employee with directory.verify · 3 A employee with
-- only directory.view · 4 D employee with directory.verify, deactivated · 5 S client ·
-- 6 M manager of the carrier · 7 Z admin · 8 U employee with directory.verify (audit only)
-- Companies: 1 client · 2 carrier with 320 documents (310 pending, 10 approved) ·
-- 3 company with 3 documents of its own
-- ---------------------------------------------------------------------------
select tests.new_user(n, r) from (values
  (1, 'shipper'), (2, 'logistics_employee'), (3, 'logistics_employee'), (4, 'logistics_employee'),
  (5, 'shipper'), (6, 'manager'), (7, 'shipper'), (8, 'logistics_employee')) u (n, r);
update public.profiles set role = 'logistics', role_before_logistics = 'shipper' where id = tests.id(1);
update public.profiles set role = 'admin' where id = tests.id(7);

insert into public.logistics_staff (user_id, active, deactivated_at)
values (tests.id(2), true, null), (tests.id(3), true, null), (tests.id(4), false, now()), (tests.id(8), true, null);
insert into public.logistics_permissions (user_id, perm) values
  (tests.id(2), 'directory.verify'), (tests.id(3), 'directory.view'), (tests.id(4), 'directory.verify'),
  (tests.id(8), 'directory.verify');

insert into public.companies (id, type, legal_name, rfc, status, taxpayer_type) values
  (tests.cid(1), 'shipper', 'Envíos M2BTEST SA de CV', 'EWD050505GH5', 'approved', 'moral'),
  (tests.cid(2), 'carrier', 'Fletes M2BTEST SA de CV', 'FWD040404CD4', 'approved', 'moral'),
  (tests.cid(3), 'shipper', 'Otra M2BTEST SA de CV', 'OTR060606AB1', 'pending_review', 'moral');
update public.profiles set company_id = tests.cid(1) where id = tests.id(5);
update public.profiles set company_id = tests.cid(2) where id = tests.id(6);

set local session_replication_role = replica;

insert into public.vehicles (id, company_id, kind, plate, unit_type, capacity_kg, business_unit_id)
select ('d9d00000-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid, tests.cid(2), 'rigid', 'M2B' || lpad(n::text, 4, '0'),
       'dry_van', 10000 + n, gen_random_uuid()
from generate_series(1, 230) n;

-- 320 documents of the carrier: 310 pending, 10 approved. The same created_at on
-- purpose (one transaction): the order must not depend on it.
insert into public.documents (company_id, requirement_id, owner_type, owner_id, storage_path, file_name, status, expires_at)
select tests.cid(2), r.id, 'vehicle', ('d9d00000-0000-4000-8000-' || lpad(((n - 1) % 230 + 1)::text, 12, '0'))::uuid,
       'secret/m2b/' || n || '-' || gen_random_uuid() || '.pdf', 'privado.pdf',
       case when n <= 310 then 'pending_review' else 'approved' end::public.verification_status,
       case when n > 310 then now() + interval '1 year' end
from generate_series(1, 320) n
join public.document_requirements r on r.code = case when n <= 230 then 'vehicle_registration_card' else 'vehicle_insurance_policy' end;
-- Another company, with documents of its own (one of them pending, newer than all).
insert into public.documents (company_id, requirement_id, owner_type, owner_id, storage_path, file_name, status, created_at)
select tests.cid(3), r.id, 'company', tests.cid(3), 'secret/m2b/other-' || gen_random_uuid() || '.pdf', 'privado.pdf',
       'pending_review', now() + interval '1 day'
from public.document_requirements r where r.code = 'tax_status_certificate';
insert into public.documents (company_id, requirement_id, owner_type, owner_id, storage_path, file_name, status)
select tests.cid(3), r.id, 'company', tests.cid(3), 'secret/m2b/other2-' || gen_random_uuid() || '.pdf', 'privado.pdf', 'approved'
from public.document_requirements r where r.code = 'legal_representative_id';

set local session_replication_role = origin;

-- ---------------------------------------------------------------------------
-- Who calls it
-- ---------------------------------------------------------------------------
select is(jsonb_array_length(tests.page(1, 2, 10, 0) -> 'items'), 10, 'the principal reads a page');
select is(jsonb_array_length(tests.page(2, 2, 10, 0) -> 'items'), 10, 'an employee with directory.verify reads a page');

select throws_ok(
  format($q$ select tests.run(%s, %L, %L) $q$, n,
         format('select public.logistics_verification_company_documents(%L, 10, 0)::text', tests.cid(2)), aal),
  '42501', null, label || ' cannot call it'
)
from (values
  (3, 'aal2', 'an employee with only directory.view'), (4, 'aal2', 'a deactivated employee with directory.verify'),
  (2, 'aal1', 'an employee without the second factor'), (1, 'aal1', 'the principal without the second factor'),
  (5, 'aal2', 'a client'), (6, 'aal2', 'a carrier'), (7, 'aal2', 'the admin')) x (n, aal, label);
select throws_ok(
  format($q$ select tests.run_anon(%L) $q$,
         format('select public.logistics_verification_company_documents(%L, 10, 0)::text', tests.cid(2))),
  '42501', null, 'anon cannot call it'
);
select throws_ok(
  $$ select tests.run(2, 'select public.logistics_verification_company_documents(null, 10, 0)::text') $$,
  'P0002', null, 'a null company does not exist (P0002)'
);

-- ---------------------------------------------------------------------------
-- The pages cover every document, in the order of the file
-- ---------------------------------------------------------------------------
select is((tests.page(2, 2, 100, 0) ->> 'total')::integer, 320, 'the total is every document of the company');
select is(jsonb_array_length(tests.page(2, 2, 100, 300) -> 'items'), 20, 'the fourth page holds the 20 the file used to cut');
select is(
  tests.ids(tests.page(2, 2, 100, 0)) || tests.ids(tests.page(2, 2, 100, 100)) || tests.ids(tests.page(2, 2, 100, 200))
    || tests.ids(tests.page(2, 2, 100, 300)),
  tests.expected(2),
  'the four pages are the 320 documents, in the order of the file, none repeated or skipped'
);
select is(tests.ids(tests.page(2, 2, 7, 301)), (tests.expected(2))[302:308], 'an offset that is not a multiple of the limit works');
select is(
  (select count(*)::integer from jsonb_array_elements(tests.page(2, 2, 100, 0) -> 'items') e where e ->> 'status' = 'pending_review'),
  100, 'pending documents come first'
);
select is(jsonb_array_length(tests.page(2, 2, 100, 320) -> 'items'), 0, 'past the end is an empty page');
select is((tests.page(2, 2, 100, 320) ->> 'total')::integer, 320, 'the total stays past the end');
select is((tests.page(2, 2, 100, 320) ->> 'target_found')::boolean, false, 'without a target, target_found is false');

-- ---------------------------------------------------------------------------
-- The target document lands on its page
-- ---------------------------------------------------------------------------
select is((tests.page(2, 2, 100, 0, ((tests.expected(2))[306])::uuid) ->> 'offset')::integer, 300,
  'document 306 (position 305) with pages of 100: the page starts at 300');
select ok(
  (tests.expected(2))[306] = any (tests.ids(tests.page(2, 2, 100, 0, ((tests.expected(2))[306])::uuid))),
  'and that page holds the document'
);
select is((tests.page(2, 2, 100, 0, ((tests.expected(2))[306])::uuid) ->> 'target_found')::boolean, true, 'target_found is true');
select is((tests.page(2, 2, 25, 0, ((tests.expected(2))[306])::uuid) ->> 'offset')::integer, 300, 'with pages of 25, position 305 is on the page that starts at 300');
select is((tests.page(2, 2, 100, 0, ((tests.expected(2))[100])::uuid) ->> 'offset')::integer, 0, 'position 99 is on the first page');
select is((tests.page(2, 2, 100, 0, ((tests.expected(2))[101])::uuid) ->> 'offset')::integer, 100, 'position 100 is on the second page');
select is((tests.page(2, 2, 100, 0, ((tests.expected(2))[1])::uuid) ->> 'offset')::integer, 0, 'position 0 is on the first page');
select is((tests.page(2, 2, 100, 0, ((tests.expected(2))[320])::uuid) ->> 'offset')::integer, 300, 'the last position is on the last page');
select is((tests.page(2, 2, 100, 200, ((tests.expected(2))[5])::uuid) ->> 'offset')::integer, 0, 'the target wins over p_offset');
select is((tests.page(1, 2, 100, 0, ((tests.expected(2))[306])::uuid) ->> 'offset')::integer, 300, 'the principal lands on the page too');

-- A document of another company, or one that does not exist, is not revealed.
select is((tests.page(2, 2, 100, 100, (tests.expected(3))[1]::uuid) ->> 'target_found')::boolean, false,
  'a document of another company is not found');
select is((tests.page(2, 2, 100, 100, (tests.expected(3))[1]::uuid) ->> 'offset')::integer, 100,
  'and p_offset is used as given');
select is(tests.ids(tests.page(2, 2, 100, 100, (tests.expected(3))[1]::uuid)), (tests.expected(2))[101:200],
  'and the page is the one of this company');
select is((tests.page(2, 2, 100, 0, gen_random_uuid()) ->> 'target_found')::boolean, false, 'a document that does not exist is not found');
select is((tests.page(2, 2, 100, 0, gen_random_uuid()) ->> 'offset')::integer, 0, 'and the page is the one asked for');

-- ---------------------------------------------------------------------------
-- Bounds
-- ---------------------------------------------------------------------------
select throws_ok(
  format($q$ select tests.run(2, format(%L, tests.cid(2))) $q$,
         'select public.logistics_verification_company_documents(%L, ' || arg || ')::text'),
  '22023', null, 'it refuses ' || arg
)
from (values ('0, 0'), ('101, 0'), ('-5, 0'), ('null, 0'), ('10, -1'), ('10, null')) a (arg);
select is((tests.page(2, 2, 100, 0) ->> 'limit')::integer, 100, 'the largest page, 100, is accepted');
select is((tests.page(2, 2, 1, 0) ->> 'limit')::integer, 1, 'the smallest page, 1, is accepted');
select throws_ok(
  $$ select tests.run(2, format('select public.logistics_verification_company_documents(%L, 10, 0)::text', gen_random_uuid())) $$,
  'P0002', null, 'a company that does not exist is P0002'
);

-- ---------------------------------------------------------------------------
-- No new data, no other company
-- ---------------------------------------------------------------------------
select ok(
  tests.run(2, format('select (public.logistics_verification_company(%L) -> ''documents'')::text', tests.cid(2)))::jsonb
    <@ (tests.page(2, 2, 100, 0) -> 'items' || (tests.page(2, 2, 100, 100) -> 'items')
        || (tests.page(2, 2, 100, 200) -> 'items') || (tests.page(2, 2, 100, 300) -> 'items')),
  'every document the old function returns is in the pages, with the same keys and values'
);
select is(
  (select array_agg(k order by k) from jsonb_object_keys((tests.page(2, 2, 1, 0) -> 'items' -> 0) - 'source_check') k),
  (select array_agg(k order by k) from jsonb_object_keys(
     tests.run(2, format('select (public.logistics_verification_company(%L) -> ''documents'' -> 0)::text', tests.cid(2)))::jsonb) k),
  'an item has exactly the keys the old function returns, and the check of M3'
);
select is(
  (select count(*)::integer from (
     select e ->> 'id' as id from jsonb_array_elements(tests.page(2, 2, 100, 0) -> 'items') e
     union all select e ->> 'id' from jsonb_array_elements(tests.page(2, 2, 100, 100) -> 'items') e
     union all select e ->> 'id' from jsonb_array_elements(tests.page(2, 2, 100, 200) -> 'items') e
     union all select e ->> 'id' from jsonb_array_elements(tests.page(2, 2, 100, 300) -> 'items') e) p
   join public.documents d on d.id = p.id::uuid where d.company_id <> tests.cid(2)),
  0, 'no page of the carrier holds a document of another company'
);
select is(tests.ids(tests.page(2, 3, 100, 0)), tests.expected(3), 'the other company reads only its own documents');
select is((tests.page(2, 3, 100, 0) ->> 'total')::integer, 2, 'and its total is its own');

-- ---------------------------------------------------------------------------
-- Audit: a file read in pages is one row
-- ---------------------------------------------------------------------------
-- User 8 has made no call above.
select lives_ok(
  $$ select tests.page(8, 2, 100, 0), tests.page(8, 2, 100, 100), tests.page(8, 2, 100, 200),
            tests.page(8, 2, 100, 0, ((tests.expected(2))[306])::uuid) $$,
  'a file read in three pages and a target call'
);
select is(tests.audit_rows(8), 1, 'is one row, not four');
select is(
  (select count(*)::integer from public.audit_log where table_name = 'directory_views' and actor_id = tests.id(8)
     and new_data ->> 'view' = 'verification_company' and company_id = tests.cid(2) and record_id = tests.cid(2)
     and new_data ->> 'kind' = 'carrier'),
  1, 'that row names the company and its kind, as the old function writes it'
);
select lives_ok($$ select tests.page(8, 3, 100, 0) $$, 'another company');
select is(tests.audit_rows(8), 2, 'is another view, so another row');
select throws_ok($$ select tests.page(3, 2, 10, 0) $$, '42501', null, 'a refused call');
select is(tests.audit_rows(3), 0, 'writes no row');
select throws_ok($$ select tests.page(2, 2, 0, 0) $$, '22023', null, 'a call out of bounds');

select * from finish();
rollback;
