-- X1 · The QR of the Constancia de Situación Fiscal: is_sat_url with the cases
-- of packages/shared/src/csf-qr.test.ts, the column and attach_csf_qr (who may,
-- on which document, while it waits for review).
begin;
create extension if not exists pgtap with schema extensions;

select plan(22);

create schema tests;
grant usage on schema tests to anon, authenticated, service_role;

create function tests.id(p_n integer)
returns uuid
language sql
immutable
as $$ select ('a8600000-0000-4000-8000-' || lpad(p_n::text, 12, '0'))::uuid $$;

create function tests.new_user(p_n integer, p_role text)
returns void
language sql
as $$
  insert into auth.users (id, aud, role, email, email_confirmed_at, raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
  values (tests.id(p_n), 'authenticated', 'authenticated', 'x1-' || p_n || '@x1.test', now(),
          case when p_role = 'operator' then '{"provisioned_by": "redeem-invitation"}'::jsonb end,
          jsonb_build_object('role', p_role, 'phone', '+52 81 3000 00' || lpad(p_n::text, 2, '0'),
                             'full_name', 'Prueba ' || p_n), now(), now());
$$;

create function tests.login(p_n integer)
returns void
language sql
as $$
  select set_config('request.jwt.claims',
    jsonb_build_object('sub', tests.id(p_n), 'role', 'authenticated', 'aal', 'aal2')::text, true);
$$;

-- ---------------------------------------------------------------------------
-- is_sat_url
-- ---------------------------------------------------------------------------
select is_empty(
  $$ select u from unnest(array[
       'https://siat.sat.gob.mx/app/qr/faces/pages/mobile/validadorqr.jsf?D1=10&D2=1&D3=12345678901_SAT970701NN3',
       'https://sat.gob.mx/', 'https://www.sat.gob.mx/aplicacion/x#y', 'https://sat.gob.mx/@evil.com'
     ]) u where not public.is_sat_url(u) $$,
  'pages of the SAT'
);
select is_empty(
  $$ select u from unnest(array[
       'http://siat.sat.gob.mx/', 'https://sat.gob.mx', 'https://sat.gob.mx.evil.com/', 'https://siat.sat.gob.mx.evil.com/app',
       'https://evil.com/?sat.gob.mx', 'https://sat.gob.mx@evil.com/', 'https://user@siat.sat.gob.mx/',
       'https://siat.sat.gob.mx:8443/', 'https://notsat.gob.mx/', 'https://gob.mx/', 'https://sat.gob.mx./',
       'https://evil.com\@sat.gob.mx/', 'https://SAT.GOB.MX/', 'https://-a.sat.gob.mx/', 'https://.sat.gob.mx/',
       'https://ѕat.gob.mx/', 'javascript:alert(1)//sat.gob.mx/', ' https://sat.gob.mx/', E'https://sat.gob.mx/\n',
       E'https://evil.com/\nhttps://sat.gob.mx/', 'https://sat.gob.mx/a b', 'https://sat.gob.mx/<script>',
       'https://ine.mx/', ''
     ]) u where public.is_sat_url(u) $$,
  'everything else: other schemes, hosts, users, ports, look-alikes and line breaks'
);
select ok(
  not public.is_sat_url(null) and not public.is_sat_url('https://sat.gob.mx/' || repeat('a', 2000)),
  'nor null, nor an endless one'
);
select ok(
  not has_function_privilege('authenticated', 'public.is_sat_url(text)', 'execute')
  and not has_function_privilege('anon', 'public.attach_csf_qr(uuid, text)', 'execute'),
  'is_sat_url is internal and anon cannot attach'
);

-- ---------------------------------------------------------------------------
-- Data: 1 shipper · 2 manager · 3 coordinator · 4 operator (2's company)
-- 5 admin · 6 manager of another company · 7 shipper (1's company)
-- ---------------------------------------------------------------------------
select tests.new_user(1, 'shipper');
select tests.new_user(2, 'manager');
select tests.new_user(3, 'coordinator');
select tests.new_user(4, 'operator');
select tests.new_user(5, 'shipper');
select tests.new_user(6, 'manager');
select tests.new_user(7, 'shipper');
update public.profiles set role = 'admin' where id = tests.id(5);

insert into public.companies (id, type, legal_name, rfc, status) values
  ('c8600000-0000-4000-8000-000000000001', 'shipper', 'Envíos X1', 'EXU010101AB1', 'pending_review'),
  ('c8600000-0000-4000-8000-000000000002', 'carrier', 'Fletes X1', 'FXU010101AB1', 'pending_review'),
  ('c8600000-0000-4000-8000-000000000006', 'carrier', 'Otros Fletes X1', 'OXU010101AB1', 'pending_review');
-- One at a time: the first of a client company is its main administrator (N8).
update public.profiles set company_id = 'c8600000-0000-4000-8000-000000000001' where id = tests.id(1);
update public.profiles set company_id = 'c8600000-0000-4000-8000-000000000001' where id = tests.id(7);
update public.profiles set company_id = 'c8600000-0000-4000-8000-000000000002'
where id in (tests.id(2), tests.id(3), tests.id(4));
update public.profiles set company_id = 'c8600000-0000-4000-8000-000000000006' where id = tests.id(6);
insert into public.operators (id, company_id, business_unit_id, profile_id, full_name)
select 'd8600000-0000-4000-8000-000000000004', company_id, id, tests.id(4), 'Omar'
from public.business_units where company_id = 'c8600000-0000-4000-8000-000000000002';
insert into public.business_unit_coordinators (business_unit_id, company_id, profile_id)
select id, company_id, tests.id(3) from public.business_units where company_id = 'c8600000-0000-4000-8000-000000000002';

-- d1: constancia of the client, by 1. d2: constancia of the carrier, by 2.
-- d3: INE of the carrier's representative. d4: an approved constancia. d5: an archived one.
insert into public.documents (id, company_id, requirement_id, owner_type, owner_id, storage_path, status, submitted_by, archived_at)
select d.id::uuid, d.company::uuid, r.id, r.owner_type, d.company::uuid, 'x1/' || d.id, d.status::public.verification_status,
       tests.id(d.by), case when d.archived then now() end
from (values
  ('e8600000-0000-4000-8000-000000000001', 'c8600000-0000-4000-8000-000000000001', 'tax_status_certificate', 'pending_review', 1, false),
  ('e8600000-0000-4000-8000-000000000002', 'c8600000-0000-4000-8000-000000000002', 'tax_status_certificate', 'pending_review', 2, false),
  ('e8600000-0000-4000-8000-000000000003', 'c8600000-0000-4000-8000-000000000002', 'legal_representative_id', 'pending_review', 2, false),
  ('e8600000-0000-4000-8000-000000000004', 'c8600000-0000-4000-8000-000000000002', 'tax_status_certificate', 'approved', 2, false),
  ('e8600000-0000-4000-8000-000000000005', 'c8600000-0000-4000-8000-000000000002', 'tax_status_certificate', 'pending_review', 2, true)
) d (id, company, code, status, by, archived)
join public.document_requirements r on r.code = d.code;

create function tests.doc(p_n integer)
returns uuid
language sql
immutable
as $$ select ('e8600000-0000-4000-8000-' || lpad(p_n::text, 12, '0'))::uuid $$;
create function tests.attach(
  p_doc integer,
  p_url text default 'https://siat.sat.gob.mx/app/qr/faces/pages/mobile/validadorqr.jsf?D1=10&D2=1&D3=12345678901_EXU010101AB1'
)
returns text
language plpgsql
as $$
begin
  perform public.attach_csf_qr(tests.doc(p_doc), p_url);
  return 'ok';
exception when others then
  return sqlstate || ' ' || sqlerrm;
end;
$$;
create function tests.qr(p_doc integer)
returns text
language sql
security definer
as $$ select csf_qr_url from public.documents where id = tests.doc(p_doc) $$;
grant execute on all functions in schema tests to anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- attach_csf_qr
-- ---------------------------------------------------------------------------
set local role authenticated;
select tests.login(1);
select is(tests.attach(1), 'ok', 'the client attaches the QR of the constancia it uploaded');
select is(
  tests.qr(1),
  'https://siat.sat.gob.mx/app/qr/faces/pages/mobile/validadorqr.jsf?D1=10&D2=1&D3=12345678901_EXU010101AB1',
  'and it is saved'
);
select is(
  array[tests.attach(1, 'https://sat.gob.mx.evil.com/'), tests.attach(1, 'https://sat.gob.mx@evil.com/'),
        tests.attach(1, 'https://ine.mx/'), tests.attach(1, null)],
  array_fill('22023 not a page of the SAT'::text, array[4]), 'only a page of the SAT'
);
select is(
  (select csf_qr_url from public.documents where id = tests.doc(1)),
  'https://siat.sat.gob.mx/app/qr/faces/pages/mobile/validadorqr.jsf?D1=10&D2=1&D3=12345678901_EXU010101AB1',
  'a refused one changes nothing, and the uploader reads it'
);
select is(tests.attach(2), '42501 document not found', 'not on a document of another company');
select is(tests.attach(99), '42501 document not found', 'the same answer for one that does not exist');
select tests.login(7);
select is(tests.attach(1), '42501 document not found', 'nor another account of the client that did not upload it');
select tests.login(2);
select is(tests.attach(2, 'https://sat.gob.mx/x'), 'ok', 'the Gerente, on the constancia of the company');
select is(
  tests.attach(3), '22023 only a constancia de situación fiscal has the QR of the SAT',
  'an INE has no QR of the SAT'
);
select is(
  array[tests.attach(4), tests.attach(5)], array_fill('55000 document is not pending review'::text, array[2]),
  'a reviewed or replaced document keeps what the admin saw'
);
select tests.login(6);
select is(tests.attach(2), '42501 document not found', 'not the Gerente of another company');
select tests.login(4);
select is(tests.attach(2), '42501 document not found', 'nor the operator');
select tests.login(3);
select is(tests.attach(2), '42501 document not found', 'nor a coordinator on what the Gerente uploaded');
select tests.login(5);
select is(tests.attach(2), '42501 document not found', 'the admin reviews, does not attach');
select is(
  (select csf_qr_url from public.documents where id = tests.doc(2)), 'https://sat.gob.mx/x',
  'and reads it'
);
select throws_ok(
  $$ update public.documents set csf_qr_url = 'https://sat.gob.mx/' $$, '42501', null, 'nobody writes the column directly'
);
set local role anon;
select is(left(tests.attach(1), 5), '42501', 'anon, nothing');
reset role;
select throws_ok(
  $$ update public.documents set csf_qr_url = 'https://evil.com/' where id = tests.doc(1) $$, '23514', null,
  'the table refuses anything that is not the SAT'
);

select * from finish();
rollback;
