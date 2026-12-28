-- M3 · The Constancia de Situación Fiscal checked against the SAT (M-D3):
--   * the switch ships off: nothing is claimed; only an admin changes it;
--   * only the Edge Function (service_role) claims and finishes, with a token
--     of one use; nobody approves by calling them;
--   * each condition of an automatic approval on its own: any one that fails
--     leaves the document in the manual queue;
--   * an automatic approval leaves its row in verification_reviews and in
--     audit_log, and replaces the previous constancia;
--   * whoever verifies reverts it, with a reason, and it is never checked again;
--   * after a person turns one down, the next ones wait for a person;
--   * a company that changes its name loses its automatic approval;
--   * nothing else is approved: other documents, or the company.
-- The RFCs and names are invented. The same roles against every table and RPC:
-- supabase/seed-tests/security_matrix.
begin;
create extension if not exists pgtap with schema extensions;

select plan(90);

-- On a seeded database: the constancia of the demo that reads as approved on
-- its own (supabase/seed.sql) goes back to manual, inside this transaction.
delete from public.document_source_checks;
update public.documents set review_source = 'manual' where review_source = 'automatic';

create schema tests;
grant usage on schema tests to authenticated, anon, service_role;

create function tests.id(p_n integer) returns uuid language sql immutable
as $$ select ('a1390000-0000-4000-8000-' || lpad(p_n::text, 12, '0'))::uuid $$;
create function tests.cid(p_n integer) returns uuid language sql immutable
as $$ select ('c1390000-0000-4000-8000-' || lpad(p_n::text, 12, '0'))::uuid $$;
create function tests.did(p_n integer) returns uuid language sql immutable
as $$ select ('d1390000-0000-4000-8000-' || lpad(p_n::text, 12, '0'))::uuid $$;

create function tests.new_user(p_n integer, p_role text) returns void language sql as $$
  insert into auth.users (id, aud, role, email, email_confirmed_at, raw_user_meta_data, created_at, updated_at)
  values (tests.id(p_n), 'authenticated', 'authenticated', 'm3-' || p_n || '@m3.test', now(),
          jsonb_build_object('role', p_role, 'phone', '+525500000000', 'full_name', 'Prueba ' || p_n), now(), now());
$$;

-- Runs a statement as user p_n (0: the service role) and gives its first value.
create function tests.run(p_n integer, p_sql text, p_aal text default 'aal2') returns text language plpgsql as $$
declare
  v text;
  v_role text := case when p_n = 0 then 'service_role' else 'authenticated' end;
begin
  perform set_config('request.jwt.claims', case when p_n = 0 then jsonb_build_object('role', v_role)
    else jsonb_build_object('sub', tests.id(p_n), 'role', v_role, 'aal', p_aal) end::text, true);
  execute 'set local role ' || v_role;
  execute p_sql into v;
  execute 'reset role';
  perform set_config('request.jwt.claims', '', true);
  return v;
exception when others then
  execute 'reset role';
  raise;
end;
$$;

create function tests.mode(p_mode text) returns void language sql as $$
  update public.platform_settings set value = to_jsonb(p_mode) where key = 'verification.csf_check';
$$;
create function tests.claim() returns jsonb language sql as $$
  select tests.run(0, 'select public.claim_csf_check_service()::text')::jsonb;
$$;
create function tests.url(p_rfc text) returns text language sql immutable as $$
  select 'https://siat.sat.gob.mx/app/qr/faces/pages/mobile/validadorqr.jsf?D1=10&D2=1&D3=10000000001_' || p_rfc;
$$;
create function tests.finish(p_claim jsonb, p_state text, p_reasons text[] default '{}', p_url text default null)
returns text language sql as $$
  select tests.run(0, format('select public.finish_csf_check_service(%L, %L, %L, %L, %L)',
    p_claim ->> 'document_id', p_claim ->> 'token', p_state, p_reasons, coalesce(p_url, tests.url(p_claim ->> 'rfc'))));
$$;
-- A pending constancia of company p_c, alone in the queue of the checks.
create function tests.constancia(p_d integer, p_c integer, p_code text default 'tax_status_certificate')
returns void language sql as $$
  insert into public.documents (id, company_id, requirement_id, owner_type, owner_id, storage_path, created_at)
  select tests.did(p_d), tests.cid(p_c), r.id, 'company', tests.cid(p_c),
         tests.cid(p_c) || '/company/' || tests.cid(p_c) || '/' || tests.did(p_d) || '.pdf',
         now() + p_d * interval '1 second'
  from public.document_requirements r where r.code = p_code;
$$;
create function tests.status(p_d integer) returns text language sql as $$
  select d.status || case when d.archived_at is null then '' else ' archived' end || ' ' || d.review_source
  from public.documents d where d.id = tests.did(p_d);
$$;
create function tests.reasons(p_d integer) returns text language sql as $$
  select state || ':' || array_to_string(reasons, ',') from public.document_source_checks where document_id = tests.did(p_d);
$$;
-- One whole check that found everything right, under a condition changed by p_before.
create function tests.pass(p_d integer, p_c integer) returns text language plpgsql as $$
declare
  v jsonb;
begin
  perform tests.constancia(p_d, p_c);
  v := tests.claim();
  if v ->> 'document_id' is distinct from tests.did(p_d)::text then
    raise exception 'claimed %, not %', v ->> 'document_id', tests.did(p_d);
  end if;
  return tests.finish(v, 'passed');
end;
$$;

-- 1 P principal · 2 V employee with directory.verify · 3 W with only
-- directory.view · 4 S client (company 1) · 5 M Gerente (company 2) · 6 Z admin
select tests.new_user(n, r) from (values
  (1, 'shipper'), (2, 'logistics_employee'), (3, 'logistics_employee'), (4, 'shipper'), (5, 'manager'), (6, 'shipper')) u (n, r);
update public.profiles set role = 'logistics', role_before_logistics = 'shipper' where id = tests.id(1);
update public.profiles set role = 'admin' where id = tests.id(6);
insert into public.logistics_staff (user_id, active) values (tests.id(2), true), (tests.id(3), true);
insert into public.logistics_permissions (user_id, perm) values
  (tests.id(2), 'directory.verify'), (tests.id(3), 'directory.view');

insert into public.companies (id, type, legal_name, rfc, status, taxpayer_type, contact_name, contact_email) values
  (tests.cid(1), 'shipper', 'Fletes Inventados SA de CV', 'FIN010101AB7', 'pending_review', 'moral', 'Uno', 'u@m3.test'),
  (tests.cid(2), 'carrier', 'Otra Inventada SA de CV', 'OIN020202CD2', 'pending_review', 'moral', 'Dos', 'd@m3.test'),
  -- The check digit of this RFC is wrong.
  (tests.cid(3), 'shipper', 'Tercera Inventada SA de CV', 'TIN030303EF0', 'pending_review', 'moral', 'Tres', 't@m3.test');
update public.profiles set company_id = tests.cid(1) where id = tests.id(4);
update public.profiles set company_id = tests.cid(2) where id = tests.id(5);

-- Only the fixtures wait, and both lists of the SAT are loaded without them.
update public.documents set status = 'approved' where status = 'pending_review';
delete from public.sat_list_imports;
insert into public.sat_list_imports (id, list, status, list_date, row_count, started_at, finished_at) values
  (tests.did(901), '69b', 'completed', current_date, 1, now(), now()),
  (tests.did(902), 'not_located', 'completed', current_date, 1, now(), now());

-- ---------------------------------------------------------------------------
-- The switch and the privileges
-- ---------------------------------------------------------------------------
select is((select value from public.platform_settings where key = 'verification.csf_check'), '"off"'::jsonb,
  'the switch ships off');
select tests.constancia(1, 1);
select is(tests.claim(), null, 'off: nothing is claimed, so the SAT is not asked');
select is((select count(*)::int from public.document_source_checks), 0, 'and nothing is written');
select is(public.invoke_csf_checks(), null, 'off: the cron asks for nothing');

select throws_ok($$ select tests.run(4, $q$ select public.admin_set_platform_setting('verification.csf_check', '"approve"') $q$) $$,
  '42501', null, 'a client does not turn it on');
select throws_ok($$ select tests.run(1, $q$ select public.admin_set_platform_setting('verification.csf_check', '"approve"') $q$) $$,
  '42501', null, 'nor does Logística');
select throws_ok($$ select tests.run(6, $q$ select public.admin_set_platform_setting('verification.csf_check', '"on"') $q$) $$,
  '22023', null, 'only the three values');
select throws_ok($$ select tests.run(6, $q$ select public.admin_set_platform_setting('verification.csf_check', 'true') $q$) $$,
  '22023', null, 'and not a boolean');
select lives_ok($$ select tests.run(6, $q$ select public.admin_set_platform_setting('verification.csf_check', '"check"') $q$) $$,
  'an admin turns it on');
select is(public.csf_check_mode(), 'check', 'and it counts');
update public.platform_settings set value = '{"x": 1}' where key = 'verification.csf_check';
select is(public.csf_check_mode(), 'off', 'a value it does not know is off');
select tests.mode('check');
select is(public.invoke_csf_checks(), null, 'without its secrets in Vault the cron does nothing');

select ok(
  not exists (
    select 1 from unnest(array['anon', 'authenticated']) r,
      unnest(array['public.claim_csf_check_service()', 'public.finish_csf_check_service(uuid, uuid, text, text[], text)',
                   'public.invoke_csf_checks()', 'public.csf_checks_waiting(text)', 'public.csf_check_mode()',
                   'public.document_source_check_json(uuid)', 'public.csf_needs_person(uuid)',
                   'public.companies_undo_automatic_approval()', 'public.rfc_is_own_with_check_digit(text)']) f
    where has_function_privilege(r, f, 'execute')),
  'no session claims, finishes or runs the helpers');
select ok(not has_function_privilege('anon', 'public.logistics_revert_automatic_approval(uuid, text)', 'execute')
  and not has_function_privilege('anon', 'public.logistics_automatic_approvals(integer, integer)', 'execute'),
  'anon runs none of the RPCs');
select ok((select relrowsecurity from pg_class where oid = 'public.document_source_checks'::regclass), 'RLS is on');
select ok(not has_table_privilege('authenticated', 'public.document_source_checks', 'insert, update, delete')
  and not has_any_column_privilege('anon', 'public.document_source_checks', 'select, insert, update'),
  'nobody writes the checks and anon reads nothing');
select ok(not has_column_privilege('authenticated', 'public.document_source_checks', 'token', 'select'),
  'the token of a check is not read by any session');
select is(
  (select string_agg(code, ',') from public.document_requirements where auto_review_eligible), 'tax_status_certificate',
  'only the constancia may be approved on its own');

-- ---------------------------------------------------------------------------
-- `check`: the result is a signal
-- ---------------------------------------------------------------------------
create temporary table claims (n integer primary key, c jsonb);
insert into claims values (1, tests.claim());
select is((select c - 'token' from claims where n = 1),
  jsonb_build_object('document_id', tests.did(1), 'rfc', 'FIN010101AB7', 'legal_name', 'Fletes Inventados SA de CV',
    'storage_path', (select storage_path from public.documents where id = tests.did(1))),
  'the claim gives the file and what to compare it with');
select is(tests.claim(), null, 'a claimed document is not claimed twice');
select is(tests.finish((select c || '{"token": "00000000-0000-4000-8000-000000000000"}' from claims where n = 1), 'passed'),
  'stale', 'another token finishes nothing');
select throws_ok($$ select tests.finish((select c from claims where n = 1), 'approved') $$, '22023', null, 'an unknown state is refused');
select throws_ok($$ select tests.finish((select c from claims where n = 1), 'mismatch') $$, '22023', null, 'a mismatch says why');
select throws_ok($$ select tests.finish((select c from claims where n = 1), 'mismatch', '{hello}') $$, '23514', null,
  'only with the reasons that exist');
select throws_ok($$ select tests.finish((select c from claims where n = 1), 'passed', '{}', tests.url('OIN020202CD2')) $$,
  '22023', null, 'nothing passes with the page of another RFC');
select throws_ok($$ select tests.finish((select c from claims where n = 1), 'passed', '{}', 'https://sat.gob.mx.evil.test/') $$,
  '22023', null, 'nor with a page that is not the SAT');
select is(tests.finish((select c from claims where n = 1), 'passed'), 'recorded', 'a check that passes is only recorded');
select is(tests.status(1), 'pending_review manual', 'and the document still waits for a person');
select is(tests.reasons(1), 'passed:approval_off', 'because the switch does not approve');
select is(tests.finish((select c from claims where n = 1), 'passed'), 'stale', 'a token works once');
select is(tests.claim(), null, 'and it is not checked again while the switch stays');

select is(
  (select i -> 'source_check' ->> 'state' from jsonb_array_elements(
     tests.run(2, 'select public.logistics_verification_queue_documents(10, 0)::text')::jsonb -> 'items') i
   where i ->> 'id' = tests.did(1)::text), 'passed', 'the queue carries the check');
select is(
  (select i -> 'source_check' ->> 'qr_url' from jsonb_array_elements(
     tests.run(2, format('select public.logistics_verification_company_documents(%L, 10, 0)::text', tests.cid(1)))::jsonb -> 'items') i
   where i ->> 'id' = tests.did(1)::text), tests.url('FIN010101AB7'), 'and the file, with the page its QR opens');

-- ---------------------------------------------------------------------------
-- `approve`
-- ---------------------------------------------------------------------------
select tests.mode('approve');
delete from claims;
insert into claims values (1, tests.claim());
select is((select c ->> 'document_id' from claims), tests.did(1)::text, 'what had passed is checked again to approve it');
select is(tests.finish((select c from claims where n = 1), 'passed'), 'approved', 'everything agrees: approved');
select is(tests.status(1), 'approved automatic', 'the document says it was automatic');
select results_eq(
  $$ select previous_status::text, status::text, source::text, reviewer_id from public.verification_reviews where document_id = tests.did(1) $$,
  $$ values ('pending_review', 'approved', 'automatic', null::uuid) $$, 'the history of reviews has it, without a person');
select is(
  (select count(*)::int from public.audit_log where table_name = 'documents' and record_id = tests.did(1)
     and actor_id is null and new_data ->> 'review_source' = 'automatic'), 1, 'and audit_log');
select is(
  (select count(*)::int from public.notifications where user_id = tests.id(4) and type = 'document_approved'), 0,
  'a client gets no notice of an approval, automatic or not (N6)');
select is((select status::text from public.companies where id = tests.cid(1)), 'pending_review', 'the company is not approved');

-- Every condition on its own.
select tests.constancia(2, 1);
delete from claims;
insert into claims values (2, tests.claim());
select is(tests.finish((select c from claims where n = 2), s, r), 'recorded', s || ' approves nothing')
from (values ('mismatch', '{sat_name_mismatch}'::text[])) v(s, r);
select is(tests.status(2), 'pending_review manual', 'a mismatch waits for a person');
update public.documents set archived_at = now() where id = tests.did(2);

select is(tests.pass(3, 3), 'recorded', 'an RFC with a wrong check digit is not approved');
select is(tests.reasons(3), 'passed:rfc_check_digit', 'and it says so');

insert into public.sat_listed_taxpayers (import_id, rfc, list, status, published_on)
values (tests.did(901), 'OIN020202CD2', '69b', 'presumed', current_date);
select is(tests.pass(4, 2), 'recorded', 'an RFC on a list of the SAT is not approved');
select is(tests.reasons(4), 'passed:sat_listed', 'and it says so');
update public.documents set archived_at = now() where id = tests.did(4);
delete from public.sat_listed_taxpayers where rfc = 'OIN020202CD2';

update public.sat_list_imports set status = 'failed' where id = tests.did(902);
select is(tests.pass(5, 2), 'recorded', 'without both lists loaded nothing is approved');
select is(tests.reasons(5), 'passed:sat_lists_unknown', 'and it says so');
update public.documents set archived_at = now() where id = tests.did(5);
update public.sat_list_imports set status = 'completed' where id = tests.did(902);

update public.document_requirements set auto_review_eligible = false where code = 'tax_status_certificate';
select is(tests.pass(6, 2), 'recorded', 'a requirement that does not allow it is not approved');
select is(tests.reasons(6), 'passed:not_eligible', 'and it says so');
update public.documents set archived_at = now() where id = tests.did(6);
update public.document_requirements set auto_review_eligible = true where code in ('tax_status_certificate', 'power_of_attorney');

select tests.constancia(7, 2);
update public.documents set expires_at = now() - interval '1 day' where id = tests.did(7);
delete from claims;
insert into claims values (7, tests.claim());
select is(tests.finish((select c from claims where n = 7), 'passed') || ' ' || tests.reasons(7), 'recorded passed:expired',
  'an expired one is not approved');
update public.documents set archived_at = now() where id = tests.did(7);

select tests.constancia(8, 2, 'power_of_attorney');
select is(tests.claim(), null, 'no other document is checked, even if the catalog marks it');

-- What changes while the SAT answers.
select tests.constancia(9, 2);
delete from claims;
insert into claims values (9, tests.claim());
update public.companies set legal_name = 'Otro Nombre SA de CV' where id = tests.cid(2);
select is(tests.finish((select c from claims where n = 9), 'passed'), 'changed', 'another name of the company: checked again');
delete from claims;
insert into claims values (9, tests.claim());
select is((select c ->> 'legal_name' from claims), 'Otro Nombre SA de CV', 'with the new name');
select tests.run(2, format('select public.logistics_review_document(%L, ''reject'', ''No se lee'')::text', tests.did(9)));
select is(tests.finish((select c from claims where n = 9), 'passed') || ' ' || tests.status(9), 'recorded rejected manual',
  'the decision of a person stands');

-- The SAT does not answer, or the worker dies.
select tests.constancia(10, 2);
delete from claims;
insert into claims values (10, tests.claim());
select tests.finish((select c from claims where n = 10), 'unreachable', '{sat_unreachable}');
select is(tests.claim(), null, 'a SAT that did not answer is not asked again at once');
update public.document_source_checks set next_attempt_at = now(), attempts = 3 where document_id = tests.did(10);
delete from claims;
insert into claims values (10, tests.claim());
select tests.finish((select c from claims where n = 10), 'unreachable', '{sat_unreachable}');
update public.document_source_checks set next_attempt_at = now() where document_id = tests.did(10);
select is(tests.claim(), null, 'and at most 4 times');
update public.documents set archived_at = now() where id = tests.did(10);

select tests.constancia(11, 2);
select tests.claim();
update public.document_source_checks set claimed_at = now() - interval '6 minutes' where document_id = tests.did(11);
select is(tests.claim() ->> 'document_id', tests.did(11)::text, 'a check that never came back is taken again');
update public.document_source_checks set claimed_at = now() - interval '6 minutes', attempts = 3 where document_id = tests.did(11);
select is(tests.claim(), null, 'but not a fourth time');
select is(tests.reasons(11), 'unreadable:file_unreadable', 'the file is left to the reviewers');
update public.documents set archived_at = now() where id = tests.did(11);

-- ---------------------------------------------------------------------------
-- The revert
-- ---------------------------------------------------------------------------
select is(tests.pass(12, 1), 'approved', 'a newer constancia is approved');
select is(tests.status(1), 'approved archived automatic', 'and replaces the previous one');

create function tests.revert(p_n integer, p_d integer, p_reason text default 'No es legible', p_aal text default 'aal2')
returns text language sql as $$
  select tests.run(p_n, format('select public.logistics_revert_automatic_approval(%L, %L)::text', tests.did(p_d), p_reason), p_aal);
$$;
select throws_ok(format('select tests.revert(%s, 12)', n), '42501', null, who || ' does not revert')
from (values (3, 'directory.view'), (4, 'the client'), (5, 'a carrier'), (6, 'the admin, who has another panel')) v(n, who);
select throws_ok($$ select tests.revert(2, 12, 'x', 'aal1') $$, '42501', null, 'nor anyone without the second factor');
select throws_ok($$ select tests.revert(2, 12, ' ') $$, '22023', null, 'a revert needs a reason');
select throws_ok($$ select tests.revert(2, 9) $$, '55000', null, 'a manual decision is not reverted here');
select lives_ok($$ select tests.revert(2, 12) $$, 'who has directory.verify reverts it');
select is(tests.status(12) || ' / ' || tests.status(1), 'pending_review manual / approved automatic',
  'it waits for a person and the previous one is current again');
select results_eq(
  $$ select status::text, notes, reviewer_id from public.verification_reviews
     where document_id = tests.did(12) and previous_status = 'approved' $$,
  $$ values ('pending_review', 'No es legible', tests.id(2)) $$, 'the history says who and why');
select is(
  (select count(*)::int from public.audit_log where actor_id = tests.id(2) and table_name = 'documents'
     and record_id = tests.did(12) and new_data ->> 'status' = 'pending_review'), 1, 'and audit_log, once');
select is(tests.claim(), null, 'a reverted document is never checked again');
select throws_ok($$ select tests.revert(2, 12) $$, '55000', null, 'nor reverted twice');

-- The same file sent again does not undo what a person decided.
update public.documents set archived_at = now() where id = tests.did(12);
select is(tests.pass(13, 1), 'recorded', 'after a revert the next constancia is not approved');
select is(tests.reasons(13), 'passed:needs_person', 'and it says so');
update public.documents set archived_at = now() where id = tests.did(13);
select is(tests.pass(14, 2) || ' ' || tests.reasons(14), 'recorded passed:needs_person', 'nor after a rejection');
-- Later than the revert (the whole suite is one transaction).
insert into public.verification_reviews (subject, company_id, document_id, requirement_name, previous_status, status, source, created_at)
select 'document', tests.cid(1), tests.did(13), r.name, 'pending_review', 'approved', 'manual', now() + interval '1 minute'
from public.document_requirements r where r.code = 'tax_status_certificate';
select is(tests.pass(15, 1), 'approved', 'a person approved one since: it is approved on its own again');

-- The name changes after the approval and before the company is approved.
select tests.run(4, format('update public.companies set legal_name = legal_name where id = %L returning ''x''', tests.cid(1)));
select is(tests.status(15), 'approved automatic', 'saving the same name changes nothing');
select tests.run(4, format('update public.companies set legal_name = ''Marca Ajena'' where id = %L returning ''x''', tests.cid(1)));
select is(tests.status(15), 'pending_review manual', 'another name: the approval is undone');
select is(
  (select count(*)::int from public.verification_reviews where document_id = tests.did(15)
     and status = 'pending_review' and source = 'automatic' and reviewer_id is null), 1, 'the history has it');
select is(
  (select count(*)::int from public.audit_log where record_id = tests.did(15) and actor_id = tests.id(4)
     and new_data ->> 'cause' = 'company_changed'), 1, 'and audit_log, with who changed it');
delete from claims;
insert into claims values (15, tests.claim());
select is((select c ->> 'legal_name' from claims), 'Marca Ajena', 'and it is compared with the new name');
select is(tests.finish((select c from claims), 'mismatch', '{sat_name_mismatch}') || ' ' || tests.status(15),
  'recorded pending_review manual', 'which the SAT does not know');

-- The list (the whole suite is one transaction: one of the two is made older)
update public.document_source_checks set approved_at = now() - interval '1 hour' where document_id = tests.did(1);
select is(
  (select l ->> 'mode' || ' ' || (l ->> 'total') || ' ' || (l -> 'items' -> 0 ->> 'id') || ' ' || (l -> 'items' -> 0 ->> 'in_force')
   from (select tests.run(1, 'select public.logistics_automatic_approvals(1, 0)::text')::jsonb) x(l)),
  'approve 2 ' || tests.did(12) || ' false', 'the principal reads what was approved on its own, a page at a time');
select is(
  (select string_agg((i ->> 'id') || ' ' || (i ->> 'listed'), ',' order by i ->> 'id')
   from jsonb_array_elements(tests.run(1, 'select public.logistics_automatic_approvals()::text')::jsonb -> 'items') i
   where i ->> 'id' in (tests.did(1)::text, tests.did(12)::text)),
  tests.did(1) || ' false,' || tests.did(12) || ' false', 'an archived one is not opened from the list');
select throws_ok(format('select tests.run(%s, ''select public.logistics_automatic_approvals()::text'')', n), '42501', null,
  'and not ' || who)
from (values (3, 'directory.view'), (4, 'the client')) v(n, who);
select is(tests.run(4, 'select count(*) from (select document_id from public.document_source_checks) x'), '0', 'a client reads no check');

select * from finish();
rollback;
