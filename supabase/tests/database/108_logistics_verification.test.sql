-- L9 · Verificación manual en Directorio (L-D1, L-D4, L-D5):
--   * who reviews: the principal (aal2) and an active employee with
--     `directory.verify` (aal2); not one with only `directory.view` or
--     `directory.invite`, a deactivated one, one without the second factor, a
--     client, a carrier, the admin or anon (the queue, the file, every decision
--     and the viewer of a file);
--   * the decisions go through RPCs: approve, reject and request a correction
--     (each from "pending" only, a reason for the last two), a company is
--     approved or rejected (never suspended here, never without its data and
--     documents);
--   * the new state `correction_requested`: the company is told, a new
--     submission supersedes the document, and a company never takes the state;
--   * the history of reviews is immutable and records who decided, also for the
--     admin's review_document;
--   * the notices: verification_pending to who reviews (one unread per company)
--     and correction_requested to the company;
--   * the invitations of clients and carriers (D43): who creates, lists and
--     revokes them, the token is stored as a hash and never listed, a link is
--     used once, by a company of its kind, and dies with its sender's permission;
--   * every consult is a row of audit_log, a refused one is none.
-- The same roles against every table and RPC: supabase/seed-tests/security_matrix.
begin;
create extension if not exists pgtap with schema extensions;

select plan(148);

-- ---------------------------------------------------------------------------
-- Helpers (rolled back with the transaction)
-- ---------------------------------------------------------------------------
create schema tests;
grant usage on schema tests to authenticated, anon;

create function tests.id(p_n integer)
returns uuid
language sql
immutable
as $$ select ('a9900000-0000-4000-8000-' || lpad(p_n::text, 12, '0'))::uuid $$;

create function tests.cid(p_n integer)
returns uuid
language sql
immutable
as $$ select ('c9900000-0000-4000-8000-' || lpad(p_n::text, 12, '0'))::uuid $$;

create function tests.new_user(p_n integer, p_role text)
returns void
language sql
as $$
  insert into auth.users (id, aud, role, email, email_confirmed_at, raw_user_meta_data, created_at, updated_at)
  values (tests.id(p_n), 'authenticated', 'authenticated', 'l9-' || p_n || '@l9.test', now(),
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

-- The five reading RPCs and the four deciding ones, as a statement for user p_n.
create function tests.queue(p_n integer, p_aal text default 'aal2')
returns text
language sql
as $$ select tests.run(p_n, 'select public.logistics_verification_queue()::text', p_aal) $$;

create function tests.file(p_n integer, p_company integer, p_aal text default 'aal2')
returns text
language sql
as $$ select tests.run(p_n, format('select public.logistics_verification_company(%L)::text', tests.cid(p_company)), p_aal) $$;

create function tests.review(p_n integer, p_doc uuid, p_decision text, p_notes text default null,
                             p_expires text default 'null', p_aal text default 'aal2')
returns text
language sql
as $$
  select tests.run(p_n, format('select public.logistics_review_document(%L, %L, %L, %s)::text',
                               p_doc, p_decision, p_notes, p_expires), p_aal)
$$;

create function tests.review_company(p_n integer, p_company integer, p_decision text, p_notes text default null,
                                     p_aal text default 'aal2')
returns text
language sql
as $$
  select tests.run(p_n, format('select public.logistics_review_company(%L, %L, %L)::text',
                               tests.cid(p_company), p_decision, p_notes), p_aal)
$$;

create function tests.file_path(p_n integer, p_doc uuid, p_aal text default 'aal2')
returns text
language sql
as $$ select tests.run(p_n, format('select public.logistics_document_file(%L)', p_doc), p_aal) $$;

create function tests.audit_rows(p_actor integer, p_view text)
returns integer
language sql
as $$
  select count(*)::integer from public.audit_log
  where table_name = 'directory_views' and actor_id = tests.id(p_actor) and new_data ->> 'view' = p_view
$$;

create function tests.notices(p_n integer, p_type text)
returns integer
language sql
as $$
  select count(*)::integer from public.notifications where user_id = tests.id(p_n) and type = p_type::public.notification_type
$$;

create function tests.requirement(p_code text)
returns uuid
language sql
stable
as $$ select id from public.document_requirements where code = p_code $$;

create function tests.path(p_company uuid, p_file uuid)
returns text
language sql
immutable
as $$ select p_company || '/company/' || p_company || '/' || p_file || '.pdf' $$;

-- Uploads (as the owner) and submits a company document as user p_n (a client of that company).
create function tests.submit(p_n integer, p_code text, p_file uuid)
returns uuid
language plpgsql
as $$
declare
  v_company uuid := (select company_id from public.profiles where id = tests.id(p_n));
  v_doc uuid;
begin
  insert into storage.objects (bucket_id, name, owner_id, metadata)
  values ('documents', tests.path(v_company, p_file), tests.id(p_n)::text,
          '{"mimetype":"application/pdf","size":1234}'::jsonb);
  perform set_config('request.jwt.claims',
    jsonb_build_object('sub', tests.id(p_n), 'role', 'authenticated', 'aal', 'aal2')::text, true);
  execute 'set local role authenticated';
  v_doc := public.submit_document(tests.requirement(p_code), 'company', v_company, tests.path(v_company, p_file), 'archivo.pdf', null);
  execute 'reset role';
  return v_doc;
exception
  when others then
    execute 'reset role';
    raise;
end;
$$;

create function tests.admin_review(p_doc uuid, p_decision text, p_notes text)
returns text
language plpgsql
as $$
declare
  v text;
begin
  perform set_config('request.jwt.claims',
    jsonb_build_object('sub', tests.id(8), 'role', 'authenticated', 'aal', 'aal2')::text, true);
  execute 'set local role authenticated';
  v := public.review_document(p_doc, p_decision, p_notes)::text;
  execute 'reset role';
  return v;
exception
  when others then
    execute 'reset role';
    raise;
end;
$$;

-- Links created by the tests: the plain token (only the test sees it), the id.
create table tests.links (name text primary key, token text, id uuid);

-- Creates a link as user p_n and keeps it under p_name.
create function tests.invite(p_n integer, p_name text, p_kind text, p_hours integer default 24)
returns void
language plpgsql
as $$
declare
  r record;
begin
  perform set_config('request.jwt.claims',
    jsonb_build_object('sub', tests.id(p_n), 'role', 'authenticated', 'aal', 'aal2')::text, true);
  execute 'set local role authenticated';
  select * into r from public.create_logistics_company_invitation(p_kind::public.invitation_kind, 'Ana ' || p_name, p_hours);
  execute 'reset role';
  insert into tests.links values (p_name, r.token, r.invitation_id);
exception
  when others then
    execute 'reset role';
    raise;
end;
$$;

grant execute on all functions in schema tests to authenticated, anon;

-- ---------------------------------------------------------------------------
-- Fixtures: 1 P principal · 2 V employee with directory.verify · 3 I employee
-- with only directory.invite · 4 W employee with only directory.view · 5 D
-- employee with directory.verify, deactivated · 6 S client (company 1) · 7 M
-- Gerente (company 2) · 8 Z admin · 9 Q second client (company 3)
-- Companies: 1 client in review · 2 carrier in review · 3 client in review
-- ---------------------------------------------------------------------------
select tests.new_user(n, r) from (values
  (1, 'shipper'), (2, 'logistics_employee'), (3, 'logistics_employee'), (4, 'logistics_employee'),
  (5, 'logistics_employee'), (6, 'shipper'), (7, 'manager'), (8, 'shipper'), (9, 'shipper')) u (n, r);
update public.profiles set role = 'logistics', role_before_logistics = 'shipper' where id = tests.id(1);
update public.profiles set role = 'admin' where id = tests.id(8);

insert into public.logistics_staff (user_id, active, deactivated_at)
values (tests.id(2), true, null), (tests.id(3), true, null), (tests.id(4), true, null), (tests.id(5), false, now());
insert into public.logistics_permissions (user_id, perm) values
  (tests.id(2), 'directory.verify'), (tests.id(3), 'directory.invite'), (tests.id(4), 'directory.view');
-- The deactivated one kept its row of staff and, as the RPC would, lost the keys.

insert into public.companies (id, type, legal_name, rfc, status, taxpayer_type, contact_name, contact_email) values
  (tests.cid(1), 'shipper', 'Cliente L9TEST SA de CV', 'EWD050505GH5', 'pending_review', 'moral', 'Cliente', 'c@l9.test'),
  (tests.cid(2), 'carrier', 'Fletes L9TEST SA de CV', 'FWD040404CD4', 'pending_review', 'moral', 'Gerente', 'g@l9.test'),
  (tests.cid(3), 'shipper', 'Otra L9TEST SA de CV', 'QWD030303AB3', 'pending_review', 'fisica', 'Otra', 'o@l9.test');
update public.profiles set company_id = tests.cid(1) where id = tests.id(6);
update public.profiles set company_id = tests.cid(2) where id = tests.id(7);
update public.profiles set company_id = tests.cid(3) where id = tests.id(9);
-- The seed has a pending carrier document and loaded lists of the SAT: the queue counts only the fixtures.
update public.documents set status = 'approved' where status = 'pending_review';
delete from public.sat_list_imports;
-- The notices of the fixtures themselves (a company in review notified the principal and V): start clean.
delete from public.notifications where user_id in (tests.id(1), tests.id(2), tests.id(3), tests.id(4), tests.id(5));

-- Two pending documents of the client, one of them an INE-like requirement that asks for an expiry.
insert into public.documents (id, company_id, requirement_id, owner_type, owner_id, storage_path, file_name, status, created_at)
values
  ('d9900000-0000-4000-8000-000000000001', tests.cid(1), tests.requirement('tax_status_certificate'), 'company', tests.cid(1),
   tests.cid(1) || '/company/' || tests.cid(1) || '/0a000000-0000-4000-8000-000000000001.pdf', 'csf.pdf', 'pending_review',
   now() - interval '2 hours'),
  ('d9900000-0000-4000-8000-000000000002', tests.cid(1), tests.requirement('legal_representative_id'), 'company', tests.cid(1),
   tests.cid(1) || '/company/' || tests.cid(1) || '/0a000000-0000-4000-8000-000000000002.pdf', 'ine.pdf', 'pending_review',
   now() - interval '1 hour'),
  ('d9900000-0000-4000-8000-000000000003', tests.cid(1), tests.requirement('power_of_attorney'), 'company', tests.cid(1),
   tests.cid(1) || '/company/' || tests.cid(1) || '/0a000000-0000-4000-8000-000000000003.pdf', 'domicilio.pdf', 'pending_review',
   now()),
  ('d9900000-0000-4000-8000-000000000004', tests.cid(2), tests.requirement('tax_status_certificate'), 'company', tests.cid(2),
   tests.cid(2) || '/company/' || tests.cid(2) || '/0a000000-0000-4000-8000-000000000004.pdf', 'csf2.pdf', 'pending_review',
   now());
-- The documents are inserted by the owner (the trigger of the notice fires on them too).
delete from public.notifications where user_id in (tests.id(1), tests.id(2), tests.id(3), tests.id(4), tests.id(5));

-- ---------------------------------------------------------------------------
-- Schema and privileges
-- ---------------------------------------------------------------------------
select enum_has_labels('public', 'invitation_kind',
  array['coordinator', 'operator', 'operator_access_reset', 'logistics_employee', 'client_company', 'carrier_company',
        'client_employee'],
  'invitation_kind labels');
select ok('correction_requested' = any (enum_range(null::public.verification_status)::text[]),
  'a document can be asked for a correction');
select ok(not has_table_privilege('authenticated', 'public.verification_reviews', 'insert, update, delete')
          and not has_table_privilege('anon', 'public.verification_reviews', 'select, insert, update, delete'),
  'verification_reviews: clients read at most, nobody writes, anon sees nothing');
select ok((select relrowsecurity from pg_class where oid = 'public.verification_reviews'::regclass),
  'verification_reviews has RLS');
select throws_ok(
  $$ update public.companies set status = 'correction_requested' where id = tests.cid(3) $$,
  '23514', null, 'a company never takes the state of a correction');
select throws_ok(
  $$ update public.documents set status = 'correction_requested' where id = 'd9900000-0000-4000-8000-000000000003' $$,
  '23514', null, 'a correction without its reason is not stored');
select ok(not has_function_privilege('authenticated', 'public.logistics_can_verify()', 'execute')
          and not has_function_privilege('authenticated', 'public.logistics_may_invite(uuid)', 'execute')
          and not has_function_privilege('authenticated', 'public.logistics_sat_state(text)', 'execute')
          and not has_function_privilege('authenticated', 'public.notify_verification_pending()', 'execute'),
  'the internal helpers answer to nobody');
select ok(not has_function_privilege('anon', 'public.logistics_verification_queue()', 'execute')
          and not has_function_privilege('anon', 'public.logistics_review_document(uuid, text, text, timestamptz)', 'execute')
          and not has_function_privilege('anon', 'public.create_logistics_company_invitation(public.invitation_kind, text, integer)', 'execute')
          and has_function_privilege('anon', 'public.invitation_preview(text)', 'execute'),
  'anon runs none of the RPCs (but the preview of a link, public by design)');

-- ---------------------------------------------------------------------------
-- Who reads the queue and the file
-- ---------------------------------------------------------------------------
select ok(tests.queue(1) is not null, 'the principal reads the queue');
select ok(tests.queue(2) is not null, 'an employee with directory.verify reads the queue');
select throws_ok($$ select tests.queue(3) $$, '42501', null, 'directory.invite alone does not read the queue');
select throws_ok($$ select tests.queue(4) $$, '42501', null, 'directory.view alone does not read the queue');
select throws_ok($$ select tests.queue(5) $$, '42501', null, 'a deactivated employee does not read the queue');
select throws_ok($$ select tests.queue(2, 'aal1') $$, '42501', null, 'not without the second factor (L-D7)');
select throws_ok($$ select tests.queue(6) $$, '42501', null, 'a client does not read the queue');
select throws_ok($$ select tests.queue(7) $$, '42501', null, 'a carrier does not read the queue');
select throws_ok($$ select tests.queue(8) $$, '42501', null, 'the admin has his own panel: not this queue');
select throws_ok($$ select tests.run_anon('select public.logistics_verification_queue()::text') $$, '42501', null,
  'anon does not run the queue (no grant)');

select throws_ok($$ select tests.file(3, 1) $$, '42501', null, 'directory.invite alone does not read a file');
select throws_ok($$ select tests.file(6, 1) $$, '42501', null, 'a client does not read the file of a company');
select throws_ok($$ select tests.file(5, 1) $$, '42501', null, 'a deactivated employee does not read a file');
select throws_ok(
  $$ select tests.run(2, 'select public.logistics_verification_company(''c9900000-0000-4000-8000-0000000009ff'')::text') $$,
  'P0002', null, 'an unknown company is not found');

-- What the queue returns.
select is((tests.queue(2)::jsonb ->> 'documents_total')::integer, 4, 'the queue counts the four pending documents');
select is(jsonb_array_length(tests.queue(2)::jsonb -> 'companies'), 3, 'and the three companies in review');
select is(
  (select array_agg(d ->> 'id' order by d ->> 'submitted_at') from jsonb_array_elements(tests.queue(2)::jsonb -> 'documents') d),
  array['d9900000-0000-4000-8000-000000000001', 'd9900000-0000-4000-8000-000000000002',
        'd9900000-0000-4000-8000-000000000003', 'd9900000-0000-4000-8000-000000000004'],
  'the documents come with the oldest first (the app orders them by the signals)');
select ok(
  (select bool_and(d ? 'sat_state' and d ? 'company_rfc' and not d ? 'storage_path' and not d ? 'file_name')
   from jsonb_array_elements(tests.queue(2)::jsonb -> 'documents') d),
  'the queue carries the facts of the signals and no storage path');
select is((select d ->> 'sat_state' from jsonb_array_elements(tests.queue(2)::jsonb -> 'documents') d limit 1), 'unknown',
  'the lists of the SAT were never loaded: unknown, not clear');
-- With only one list loaded, a known match still fails (the other list does not hide it).
insert into public.sat_list_imports (id, list, status, list_date, row_count, started_at, finished_at)
values ('d9900058-0000-4000-8000-000000000001', '69b', 'completed', current_date, 1, now(), now());
insert into public.sat_listed_taxpayers (import_id, rfc, list, status, published_on)
values ('d9900058-0000-4000-8000-000000000001', 'EWD050505GH5', '69b', 'definitive', current_date);
select is(
  (select d ->> 'sat_state' from jsonb_array_elements(tests.queue(2)::jsonb -> 'documents') d
   where d ->> 'company_rfc' = 'EWD050505GH5' limit 1), 'listed',
  'one list loaded and the company on it: listed, not unknown');
delete from public.sat_list_imports where id = 'd9900058-0000-4000-8000-000000000001';

-- The file of a company: its documents, its SAT lists and its history, without storage paths.
select is(jsonb_array_length(tests.file(2, 1)::jsonb -> 'documents'), 3, 'the file lists the three documents');
select ok(
  (select bool_and(not d ? 'storage_path') from jsonb_array_elements(tests.file(2, 1)::jsonb -> 'documents') d),
  'and never their storage path');
select is(jsonb_array_length(tests.file(2, 1)::jsonb -> 'sat_listings'), 2, 'the two lists of the SAT');
select ok(jsonb_typeof(tests.file(2, 1)::jsonb -> 'company' -> 'missing_fields') = 'array', 'the fiscal data still missing');
select ok(not (tests.file(2, 1)::jsonb -> 'company') ? 'contact_email', 'no contact data, only what the review needs');

-- ---------------------------------------------------------------------------
-- The viewer of a file: the path, audited
-- ---------------------------------------------------------------------------
select is(tests.file_path(1, 'd9900000-0000-4000-8000-000000000001'),
          tests.cid(1) || '/company/' || tests.cid(1) || '/0a000000-0000-4000-8000-000000000001.pdf',
          'the principal gets the path of a file');
select is(tests.audit_rows(1, 'document_file'), 1, 'and the consult is in audit_log');
select throws_ok($$ select tests.file_path(4, 'd9900000-0000-4000-8000-000000000001') $$, '42501', null,
  'directory.view alone does not open a file');
select is(tests.audit_rows(4, 'document_file'), 0, 'a refused consult writes nothing');
select throws_ok($$ select tests.file_path(6, 'd9900000-0000-4000-8000-000000000001') $$, '42501', null,
  'not even the company that owns it, through this viewer');
-- The bucket policy: a reviewer reads an object only after the audited consult of its file.
insert into storage.objects (bucket_id, name, owner_id, metadata)
select 'documents', d.storage_path, tests.id(6)::text, '{"mimetype":"application/pdf","size":1234}'::jsonb
from public.documents d where d.id in ('d9900000-0000-4000-8000-000000000001', 'd9900000-0000-4000-8000-000000000002');
select is(tests.sees(1, $$ select 1 from storage.objects where bucket_id = 'documents' $$), 1,
  'the principal reads the one file whose consult is in audit_log, not the others');
select is(tests.sees(2, $$ select 1 from storage.objects where bucket_id = 'documents' $$), 0,
  'a reviewer who did not consult it reads none');
select is(tests.sees(4, $$ select 1 from storage.objects where bucket_id = 'documents' $$), 0,
  'directory.view alone reads none');
select is(tests.sees(1, $$ select 1 from storage.objects where bucket_id = 'documents' $$, 'aal1'), 0,
  'and not without the second factor');

-- ---------------------------------------------------------------------------
-- Deciding on a document
-- ---------------------------------------------------------------------------
select throws_ok($$ select tests.review(3, 'd9900000-0000-4000-8000-000000000001', 'approve') $$, '42501', null,
  'directory.invite alone does not decide');
select throws_ok($$ select tests.review(4, 'd9900000-0000-4000-8000-000000000001', 'approve') $$, '42501', null,
  'directory.view alone does not decide');
select throws_ok($$ select tests.review(5, 'd9900000-0000-4000-8000-000000000001', 'approve') $$, '42501', null,
  'a deactivated employee does not decide');
select throws_ok($$ select tests.review(2, 'd9900000-0000-4000-8000-000000000001', 'approve', null, 'null', 'aal1') $$,
  '42501', null, 'not without the second factor');
select throws_ok($$ select tests.review(6, 'd9900000-0000-4000-8000-000000000001', 'approve') $$, '42501', null,
  'a client does not approve its own document');
select throws_ok($$ select tests.review(7, 'd9900000-0000-4000-8000-000000000004', 'approve') $$, '42501', null,
  'a carrier does not approve its own document');
select throws_ok($$ select tests.review(8, 'd9900000-0000-4000-8000-000000000001', 'approve') $$, '42501', null,
  'the admin decides with review_document, not through Logística');
select is((select status::text from public.documents where id = 'd9900000-0000-4000-8000-000000000001'), 'pending_review',
  'none of those changed the document');
select throws_ok($$ select tests.review(2, 'd9900000-0000-4000-8000-000000000001', 'approve_all') $$, '22023', null,
  'an unknown decision is refused');
select throws_ok($$ select tests.review(2, 'd9900000-0000-4000-8000-000000000001', 'reject') $$, '22023', null,
  'a rejection needs its reason');
select throws_ok($$ select tests.review(2, 'd9900000-0000-4000-8000-000000000001', 'request_correction', '  ') $$, '22023', null,
  'a correction needs its reason');
select throws_ok($$ select tests.review(2, 'd9900000-0000-4000-8000-000000000002', 'approve') $$, '22023', null,
  'a document that asks for an expiry date is not approved without one');
select throws_ok(
  $$ select tests.review(2, 'd9900000-0000-4000-8000-000000000002', 'approve', null, $q$now() - interval '1 day'$q$) $$,
  '22023', null, 'nor with a date already past');
select throws_ok($$ select tests.review(2, 'd9900000-0000-4000-8000-0000000009ff', 'approve') $$, '22023', null,
  'an unknown document is refused');

-- Approve (employee V).
select is(tests.review(2, 'd9900000-0000-4000-8000-000000000001', 'approve'), 'approved', 'V approves a pending document');
select is(
  (select reviewed_by::text || ' ' || review_source::text from public.documents where id = 'd9900000-0000-4000-8000-000000000001'),
  tests.id(2)::text || ' manual', 'who reviewed it and that it was by hand (D10-E1)');
select throws_ok($$ select tests.review(2, 'd9900000-0000-4000-8000-000000000001', 'reject', 'No') $$, '55000', null,
  'an approved document is not pending: no second decision');

-- Ask for a correction (principal), with the notice to the client.
select is(tests.review(1, 'd9900000-0000-4000-8000-000000000003', 'request_correction', 'La foto está cortada'),
          'correction_requested', 'the principal asks for a correction');
select is((select review_notes from public.documents where id = 'd9900000-0000-4000-8000-000000000003'), 'La foto está cortada',
  'with the reason the company reads');
select is(tests.notices(6, 'correction_requested'), 1, 'the client is told');
select is((select data ->> 'reviewNotes' from public.notifications
           where user_id = tests.id(6) and type = 'correction_requested'), 'La foto está cortada',
  'with the reason');
select is(tests.notices(9, 'correction_requested'), 0, 'another company is not');

-- Reject (employee V).
select is(tests.review(2, 'd9900000-0000-4000-8000-000000000004', 'reject', 'Documento ilegible'), 'rejected',
  'V rejects with a reason');
select is(tests.notices(7, 'document_rejected'), 1, 'the carrier gets the usual notice of a rejection');

-- ---------------------------------------------------------------------------
-- The history
-- ---------------------------------------------------------------------------
select is((select count(*)::integer from public.verification_reviews where company_id = tests.cid(1)), 2,
  'two reviews of the client are in the history');
select is(
  (select string_agg(status::text || ':' || coalesce(reviewer_id::text, '-') || ':' || coalesce(reviewer_role::text, '-'), ',' order by created_at, status::text)
   from public.verification_reviews where company_id = tests.cid(1)),
  'approved:' || tests.id(2) || ':logistics_employee,correction_requested:' || tests.id(1) || ':logistics',
  'with who decided and in which role');
select is(jsonb_array_length(tests.file(2, 1)::jsonb -> 'history'), 2, 'the file shows the history');
select ok((select bool_and(h ->> 'reviewer_name' is not null) from jsonb_array_elements(tests.file(2, 1)::jsonb -> 'history') h),
  'with the names');
select throws_ok($$ update public.verification_reviews set notes = 'x' $$, '42501', null, 'the history cannot be edited');
select throws_ok($$ delete from public.verification_reviews $$, '42501', null, 'nor deleted');
select throws_ok($$ truncate public.verification_reviews $$, '42501', null, 'nor truncated');
select is(tests.sees(6, 'select * from public.verification_reviews'), 0, 'a client reads no history');
select is(tests.sees(2, 'select * from public.verification_reviews where company_id::text like ''c9900000-%'''), 3, 'a reviewer reads it');
select is(tests.sees(4, 'select * from public.verification_reviews'), 0, 'an employee without directory.verify does not');

-- The admin's own review leaves its trace too (the trigger, not the RPC).
select is(tests.admin_review('d9900000-0000-4000-8000-000000000002', 'reject', 'Fuera de tiempo'), 'rejected',
  'the admin rejects with review_document');
select is(
  (select reviewer_role::text from public.verification_reviews where document_id = 'd9900000-0000-4000-8000-000000000002'),
  'admin', 'and the history knows it was the admin');

-- ---------------------------------------------------------------------------
-- A new submission answers the correction: it supersedes the document
-- ---------------------------------------------------------------------------
select ok(
  tests.submit(6, 'power_of_attorney', '0b000000-0000-4000-8000-000000000003') is not null,
  'the client sends a new version of the document');
select is(
  (select archived_at is not null from public.documents where id = 'd9900000-0000-4000-8000-000000000003'), true,
  'the one sent back is superseded');
select is(
  (select count(*)::integer from public.documents
   where company_id = tests.cid(1) and requirement_id = tests.requirement('power_of_attorney')
     and status = 'pending_review' and archived_at is null), 1,
  'and the new one waits for review');

-- ---------------------------------------------------------------------------
-- Notices of "verification pending": one unread per company and person
-- ---------------------------------------------------------------------------
select is(tests.notices(1, 'verification_pending'), 1, 'the principal is told that the client has something to review');
select is(tests.notices(2, 'verification_pending'), 1, 'so is the employee with directory.verify');
select is(tests.notices(3, 'verification_pending') + tests.notices(4, 'verification_pending') + tests.notices(5, 'verification_pending'),
  0, 'not an employee without the key, nor a deactivated one');
select is(tests.notices(6, 'verification_pending') + tests.notices(7, 'verification_pending'), 0, 'nor the companies');
update public.companies set status = 'rejected' where id = tests.cid(3);
update public.companies set status = 'pending_review' where id = tests.cid(3);
select is(tests.notices(1, 'verification_pending'), 2, 'a company that goes back to review is told once more');

-- ---------------------------------------------------------------------------
-- Deciding on a company
-- ---------------------------------------------------------------------------
select throws_ok($$ select tests.review_company(3, 1, 'approve') $$, '42501', null, 'directory.invite alone does not decide on a company');
select throws_ok($$ select tests.review_company(6, 1, 'approve') $$, '42501', null, 'a client does not approve itself');
select throws_ok($$ select tests.review_company(2, 1, 'suspend', 'x') $$, '22023', null, 'Logística does not suspend (the admin does)');
select throws_ok($$ select tests.review_company(2, 1, 'reject') $$, '22023', null, 'a rejection needs its reason');
select throws_ok($$ select tests.review_company(2, 1, 'approve') $$, '55000', null,
  'a company with fiscal data or documents missing is not approved');
select is(tests.review_company(2, 1, 'reject', 'Faltan datos'), 'rejected', 'V rejects a company with a reason');
select is((select status_reason from public.companies where id = tests.cid(1)), 'Faltan datos', 'which the company reads');
select is(tests.notices(6, 'company_rejected'), 1, 'and the staff is told (D51)');
select throws_ok($$ select tests.review_company(2, 1, 'reject', 'Otra vez') $$, '55000', null, 'a rejected company is not rejected twice');

-- A complete company is approved: its fiscal data, and every required document approved.
update public.companies
set fiscal_street = 'Calle', fiscal_exterior_number = '1', fiscal_neighborhood = 'Centro', fiscal_postal_code = '64000',
    fiscal_municipality = 'Monterrey', fiscal_state = 'Nuevo León', legal_representative_name = 'Rep'
where id = tests.cid(3);
insert into public.documents (company_id, requirement_id, owner_type, owner_id, storage_path, file_name, status, expires_at)
select tests.cid(3), m.id, 'company', tests.cid(3), tests.cid(3) || '/company/' || tests.cid(3) || '/' || gen_random_uuid() || '.pdf',
       'ok.pdf', 'approved', case when m.requires_expiry then now() + interval '1 year' end
from public.company_missing_requirements(tests.cid(3)) m;
select is(tests.review_company(2, 3, 'approve'), 'approved', 'a complete company is approved');
select is(tests.notices(9, 'company_approved'), 1, 'and told so');
select is((select count(*)::integer from public.verification_reviews where company_id = tests.cid(3) and subject = 'company'
            and status = 'approved'), 1, 'it is in the history');
select throws_ok($$ select tests.review_company(2, 3, 'approve') $$, '55000', null, 'approved twice: refused');

-- ---------------------------------------------------------------------------
-- Invitations of a client and a carrier
-- ---------------------------------------------------------------------------
select throws_ok($$ select tests.run(2, $q$ select token from public.create_logistics_company_invitation('client_company', 'Ana', 24) $q$) $$,
  '42501', null, 'directory.verify alone does not invite');
select throws_ok($$ select tests.run(4, $q$ select token from public.create_logistics_company_invitation('client_company', 'Ana', 24) $q$) $$,
  '42501', null, 'nor directory.view');
select throws_ok($$ select tests.run(5, $q$ select token from public.create_logistics_company_invitation('client_company', 'Ana', 24) $q$) $$,
  '42501', null, 'nor a deactivated employee');
select throws_ok($$ select tests.run(6, $q$ select token from public.create_logistics_company_invitation('client_company', 'Ana', 24) $q$) $$,
  '42501', null, 'nor a client');
select throws_ok($$ select tests.run(7, $q$ select token from public.create_logistics_company_invitation('carrier_company', 'Ana', 24) $q$) $$,
  '42501', null, 'nor a carrier');
select throws_ok($$ select tests.run(8, $q$ select token from public.create_logistics_company_invitation('client_company', 'Ana', 24) $q$) $$,
  '42501', null, 'nor the admin');
select throws_ok($$ select tests.run(3, $q$ select token from public.create_logistics_company_invitation('client_company', 'Ana', 24) $q$, 'aal1') $$,
  '42501', null, 'not without the second factor');
select throws_ok($$ select tests.run(3, $q$ select token from public.create_logistics_company_invitation('coordinator', 'Ana', 24) $q$) $$,
  '22023', null, 'only the two kinds of company');
select throws_ok($$ select tests.run(3, $q$ select token from public.create_logistics_company_invitation('client_company', 'Ana', 0) $q$) $$,
  '22023', null, 'with a lifetime from 1 to 720 hours');
select throws_ok($$ select tests.run_anon($q$ select token from public.create_logistics_company_invitation('client_company', 'Ana', 24) $q$) $$,
  '42501', null, 'anon has no grant');

select lives_ok($$ select tests.invite(3, 'client', 'client_company') $$, 'an employee with directory.invite creates the link of a client');
select lives_ok($$ select tests.invite(1, 'carrier', 'carrier_company') $$, 'the principal, the link of a carrier');
select lives_ok($$ select tests.invite(3, 'second', 'client_company') $$, 'and another one');
select is((select length(token) from tests.links where name = 'client'), 43, 'the token has 43 characters');
select ok(
  (select i.token_hash = sha256(convert_to(l.token, 'UTF8')) and i.company_id is null and i.business_unit_ids = '{}'
          and i.kind = 'client_company' and i.created_by = tests.id(3)
   from tests.links l join public.invitations i on i.id = l.id where l.name = 'client'),
  'only its hash is stored, and the link belongs to no company');
select is((select count(*)::integer from public.audit_log
           where table_name = 'invitations' and actor_id = tests.id(3) and new_data ->> 'kind' = 'client_company'), 2,
  'creating each one is in audit_log');

-- What a client and a carrier read of invitations: nothing of these links.
select is(tests.sees(6, 'select id from public.invitations'), 0, 'a client reads no invitation');
select is(tests.sees(7, 'select id from public.invitations'), 0, 'a Gerente does not read them either (empty units are contained in everyone''s)');
select is(tests.sees(2, 'select id from public.invitations'), 0, 'nor does an employee, by table');
select ok(tests.sees(8, 'select id from public.invitations where kind in (''client_company'', ''carrier_company'')') = 3,
  'the admin does');

-- The list, through the RPC.
select is(tests.sees(3, 'select * from public.logistics_company_invitations()'), 3, 'who invites lists the links');
select is(tests.sees(1, 'select * from public.logistics_company_invitations()'), 3, 'the principal too');
select throws_ok($$ select tests.sees(2, 'select * from public.logistics_company_invitations()') $$, '42501', null,
  'directory.verify alone does not list them');
select throws_ok($$ select tests.sees(6, 'select * from public.logistics_company_invitations()') $$, '42501', null,
  'a client does not');
select ok(
  (select not (to_jsonb(r) ? 'token') and not (to_jsonb(r) ? 'token_hash')
   from (select * from public.logistics_company_invitations() limit 1) r),
  'and the list never has the token');

-- The preview of a link (public: the token is the credential).
select is((select kind::text from public.invitation_preview((select token from tests.links where name = 'client'))), 'client_company',
  'the preview tells the kind');
select is((select company_legal_name from public.invitation_preview((select token from tests.links where name = 'client'))), null,
  'and no company');
select throws_ok($$ select * from public.invitation_preview(repeat('x', 43)) $$, '22023', null, 'an unknown link is refused');

-- Taking a link.
select throws_ok(
  $$ select tests.run(9, format('select public.accept_company_invitation(%L)', (select token from tests.links where name = 'carrier'))) $$,
  '42501', null, 'a client does not take the link of a carrier');
select throws_ok(
  $$ select tests.run(7, format('select public.accept_company_invitation(%L)', (select token from tests.links where name = 'client'))) $$,
  '42501', null, 'a carrier does not take the link of a client');
select throws_ok(
  $$ select tests.run(2, format('select public.accept_company_invitation(%L)', (select token from tests.links where name = 'client'))) $$,
  '42501', null, 'an employee has no company to link');
select throws_ok($$ select tests.run(9, $q$ select public.accept_company_invitation(repeat('z', 43)) $q$) $$, '22023', null,
  'a wrong token is refused');
select is(tests.run(9, format('select public.accept_company_invitation(%L)', (select token from tests.links where name = 'client')))::uuid,
  tests.cid(3), 'a client that registered its company takes the link of a client');
select throws_ok(
  $$ select tests.run(6, format('select public.accept_company_invitation(%L)', (select token from tests.links where name = 'client'))) $$,
  '22023', null, 'and the link serves once');
select is((select accepted_by from public.invitations where id = (select id from tests.links where name = 'client')), tests.id(9),
  'it says who took it');
select throws_ok($$ select * from public.invitation_preview((select token from tests.links where name = 'client')) $$, '22023', null,
  'a used link has no preview');

-- Revoking.
select throws_ok(
  $$ select tests.run(2, format('select public.revoke_logistics_company_invitation(%L)', (select id from tests.links where name = 'carrier'))) $$,
  '42501', null, 'directory.verify alone does not revoke');
select lives_ok(
  $$ select tests.run(3, format('select public.revoke_logistics_company_invitation(%L)', (select id from tests.links where name = 'carrier'))) $$,
  'directory.invite revokes a pending link');
select throws_ok(
  $$ select tests.run(3, format('select public.revoke_logistics_company_invitation(%L)', (select id from tests.links where name = 'carrier'))) $$,
  '22023', null, 'once');
select throws_ok(
  $$ select tests.run(3, format('select public.revoke_logistics_company_invitation(%L)', (select id from tests.links where name = 'client'))) $$,
  '22023', null, 'a used link is not revoked');
select throws_ok($$ select * from public.invitation_preview((select token from tests.links where name = 'carrier')) $$, '22023', null,
  'a revoked link has no preview');
select throws_ok(
  $$ select tests.run(3, format('select public.revoke_logistics_company_invitation(%L)', gen_random_uuid())) $$,
  '42501', null, 'an unknown one is refused');
select throws_ok(
  $$ select tests.run(7, format('select public.revoke_invitation(%L)', (select id from tests.links where name = 'second'))) $$,
  '42501', null, 'the Gerente''s own revoke_invitation does not reach them');

-- A link dies with the permission of the one who sent it.
select is((select kind::text from public.invitation_preview((select token from tests.links where name = 'second'))), 'client_company',
  'the link of an employee with directory.invite is alive');
delete from public.logistics_permissions where user_id = tests.id(3);
select throws_ok($$ select * from public.invitation_preview((select token from tests.links where name = 'second')) $$, '22023', null,
  'but not once he lost the permission');
select throws_ok(
  $$ select tests.run(6, format('select public.accept_company_invitation(%L)', (select token from tests.links where name = 'second'))) $$,
  '22023', null, 'nor can it be taken');

-- The consults of the queue are in audit_log; the refused ones are not.
select ok(tests.audit_rows(2, 'verification_queue') >= 1, 'the queue consults of V are in audit_log');
select is(tests.audit_rows(3, 'verification_queue') + tests.audit_rows(4, 'verification_queue') + tests.audit_rows(5, 'verification_queue')
          + tests.audit_rows(6, 'verification_queue'), 0, 'the refused ones are not');
select ok(tests.audit_rows(2, 'verification_company') >= 1, 'so are the files');

select * from finish();
rollback;
