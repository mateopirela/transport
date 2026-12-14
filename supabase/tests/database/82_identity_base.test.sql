-- W1 · Identity (docs/plan-ola-w.md §W1):
--   * D15-E4: the setting, profiles.phone_verified_at (derived from Auth, never
--     written by the account), account_phone_status and the invitation of a
--     coordinator, with the setting off (as before) and on;
--   * D58: the date and the check digit of an RFC, required to register one and
--     never of the companies that exist; the lists of the SAT;
--   * D57: the address of the company;
--   * D16-E4: the QR of the INE.
begin;
create extension if not exists pgtap with schema extensions;

select plan(114);

-- ---------------------------------------------------------------------------
-- Test helpers (rolled back with the transaction)
-- ---------------------------------------------------------------------------
create schema tests;
grant usage on schema tests to anon, authenticated, service_role;

create function tests.id(p_n integer)
returns uuid
language sql
immutable
as $$ select ('a8200000-0000-4000-8000-' || lpad(p_n::text, 12, '0'))::uuid $$;

create function tests.new_user(p_n integer, p_role text, p_phone text default '+52 81 1234 5678')
returns void
language sql
as $$
  insert into auth.users (id, aud, role, email, email_confirmed_at, raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
  values (tests.id(p_n), 'authenticated', 'authenticated', 'w1-' || p_n || '@w1.test', now(),
          case when p_role = 'operator' then '{"provisioned_by": "redeem-invitation"}'::jsonb end,
          jsonb_build_object('role', p_role, 'phone', p_phone, 'full_name', 'Prueba ' || p_n), now(), now());
$$;

create function tests.login(p_n integer, p_aal text default 'aal2')
returns void
language sql
as $$
  select set_config('request.jwt.claims',
    jsonb_build_object('sub', tests.id(p_n), 'role', 'authenticated', 'aal', p_aal)::text, true);
$$;

create function tests.service()
returns void
language sql
as $$ select set_config('request.jwt.claims', '{"role": "service_role"}', true); $$;

-- What GoTrue writes when verifyOtp (phone_change) succeeds: no plus sign.
create function tests.confirm_phone(p_n integer, p_phone text, p_at timestamptz default '2026-12-10 12:00:00+00')
returns void
language sql
security definer
as $$ update auth.users set phone = p_phone, phone_confirmed_at = p_at where id = tests.id(p_n); $$;

create function tests.verified_at(p_n integer)
returns timestamptz
language sql
security definer
as $$ select phone_verified_at from public.profiles where id = tests.id(p_n) $$;

create function tests.setting(p_on boolean)
returns void
language sql
security definer
as $$ update public.platform_settings set value = to_jsonb(p_on) where key = 'auth.phone_verification'; $$;

create function tests.payload(p_kind text, p_rfc text, p_extra jsonb default '{}')
returns jsonb
language sql
stable
as $$
  select jsonb_build_object(
    'kind', p_kind, 'legalName', 'Empresa ' || p_rfc, 'rfc', p_rfc,
    'fiscalStreet', 'Av. Constitución', 'fiscalExteriorNumber', '400', 'fiscalNeighborhood', 'Centro',
    'fiscalPostalCode', '64000', 'fiscalMunicipality', 'Monterrey', 'fiscalState', 'Nuevo León',
    'legalRepresentativeName', 'Ana Pérez'
  ) || p_extra;
$$;

create table tests.vals (name text primary key, id uuid);
create function tests.val(p_name text)
returns uuid
language sql
stable
security definer
as $$ select id from tests.vals where name = p_name $$;

grant execute on all functions in schema tests to anon, authenticated, service_role;

-- 1 shipper · 2 manager · 3 coordinator · 4 operator (2's company) · 5 admin
-- 6 manager of another company · 7 shipper and 8 manager without a company
-- 9 and 10 coordinators without a company · 11 operator (2's company) · 12 shipper (1's company)
select tests.new_user(1, 'shipper', '+52 81 2000 0001');
select tests.new_user(2, 'manager', '+52 81 2000 0002');
select tests.new_user(3, 'coordinator', '+52 81 2000 0003');
select tests.new_user(4, 'operator', '+52 81 2000 0004');
select tests.new_user(5, 'shipper', '+52 81 2000 0005');
select tests.new_user(6, 'manager', '+52 81 2000 0006');
select tests.new_user(7, 'shipper', '+52 81 2000 0007');
select tests.new_user(8, 'manager', '+52 81 2000 0008');
select tests.new_user(9, 'coordinator', '+52 81 2000 0009');
select tests.new_user(10, 'coordinator', '+52 81 2000 0010');
select tests.new_user(11, 'operator', '+52 81 2000 0011');
select tests.new_user(12, 'shipper', '+52 81 2000 0012');
update public.profiles set role = 'admin' where id = tests.id(5);

-- Companies from before W1: their RFCs do not carry the check digit.
insert into public.companies (id, type, legal_name, rfc, status) values
  ('c8200000-0000-4000-8000-000000000001', 'shipper', 'Envíos W1', 'EWU010101AB1', 'approved'),
  ('c8200000-0000-4000-8000-000000000002', 'carrier', 'Fletes W1', 'FWU010101AB1', 'approved'),
  ('c8200000-0000-4000-8000-000000000006', 'carrier', 'Otros Fletes W1', 'OWU010101AB1', 'approved');
update public.profiles set company_id = 'c8200000-0000-4000-8000-000000000001' where id in (tests.id(1), tests.id(12));
update public.profiles set company_id = 'c8200000-0000-4000-8000-000000000002'
where id in (tests.id(2), tests.id(3), tests.id(4), tests.id(11));
update public.profiles set company_id = 'c8200000-0000-4000-8000-000000000006' where id = tests.id(6);
insert into tests.vals
select 'unit', id from public.business_units where company_id = 'c8200000-0000-4000-8000-000000000002';
insert into public.operators (id, company_id, business_unit_id, profile_id, full_name) values
  ('d8200000-0000-4000-8000-000000000004', 'c8200000-0000-4000-8000-000000000002', tests.val('unit'), tests.id(4), 'Omar'),
  ('d8200000-0000-4000-8000-000000000011', 'c8200000-0000-4000-8000-000000000002', tests.val('unit'), tests.id(11), 'Once');
insert into public.business_unit_coordinators (business_unit_id, company_id, profile_id)
values (tests.val('unit'), 'c8200000-0000-4000-8000-000000000002', tests.id(3));

select tests.setting(false);

-- ---------------------------------------------------------------------------
-- D15-E4 · The setting
-- ---------------------------------------------------------------------------
select is(
  (select value from public.platform_settings where key = 'auth.phone_verification'), 'false'::jsonb,
  'the setting exists and is off'
);
select ok(not public.phone_verification_required(), 'off: phones are not asked for');

set local role authenticated;
select tests.login(2);
select throws_ok(
  $$ select public.admin_set_platform_setting('auth.phone_verification', 'true') $$, '42501', null,
  'a Gerente cannot turn it on'
);
select tests.login(5, 'aal1');
select throws_ok(
  $$ select public.admin_set_platform_setting('auth.phone_verification', 'true') $$, '42501', null,
  'nor an admin without the second factor'
);
select tests.login(5);
select throws_ok(
  $$ select public.admin_set_platform_setting('auth.phone_verification', '"yes"') $$, '22023', null,
  'it only takes a boolean'
);
select throws_ok(
  $$ select public.admin_set_platform_setting('auth.phone_verification', null) $$, '22023', null,
  'not even null'
);
select lives_ok(
  $$ select public.admin_set_platform_setting('auth.phone_verification', 'true') $$,
  'an admin turns it on'
);
reset role;
select ok(public.phone_verification_required(), 'on: phones are asked for');
select ok(
  exists (select 1 from public.audit_log where table_name = 'platform_settings' and actor_id = tests.id(5)
          and new_data ->> 'key' = 'auth.phone_verification'),
  'and the change is in the audit log'
);
select tests.setting(false);

-- ---------------------------------------------------------------------------
-- D15-E4 · phone_verified_at
-- ---------------------------------------------------------------------------
select ok(
  not has_column_privilege('authenticated', 'public.profiles', 'phone_verified_at', 'update')
  and not has_column_privilege('anon', 'public.profiles', 'phone_verified_at', 'select'),
  'no account writes phone_verified_at'
);
select ok(tests.verified_at(1) is null, 'a new account has not confirmed its phone');

select tests.confirm_phone(1, '528120000001');
select is(
  tests.verified_at(1), '2026-12-10 12:00:00+00'::timestamptz,
  'confirming the phone of the profile with Auth copies the date'
);
select tests.confirm_phone(2, '528120009999');
select ok(tests.verified_at(2) is null, 'confirming another number does not confirm the one of the profile');
update auth.users set phone = '528120000002', phone_confirmed_at = null where id = tests.id(2);
select ok(tests.verified_at(2) is null, 'a number Auth has but nobody confirmed does not count');

-- Direct writes are replaced, even by the owner of the database.
update public.profiles set phone_verified_at = now() where id = tests.id(2);
select ok(tests.verified_at(2) is null, 'whatever is written in the column is recomputed');

set local role authenticated;
select tests.login(1);
select throws_ok(
  $$ update public.profiles set phone_verified_at = now() where id = tests.id(1) $$, '42501', null,
  'the account cannot write it'
);
select lives_ok(
  $$ update public.profiles set full_name = 'Otro Nombre' where id = tests.id(1) $$,
  'the account changes its name'
);
select ok(tests.verified_at(1) is not null, 'which keeps the confirmation');
select lives_ok(
  $$ update public.profiles set phone = '81 2000 7777' where id = tests.id(1) $$,
  'the account changes its phone'
);
select ok(tests.verified_at(1) is null, 'and has to confirm the new one');
select lives_ok(
  $$ update public.profiles set phone = '81-2000-0001' where id = tests.id(1) $$,
  'it goes back to the confirmed one, typed in another way'
);
select is(
  tests.verified_at(1), '2026-12-10 12:00:00+00'::timestamptz,
  'and it is confirmed again: Auth would not send a code for it'
);
select lives_ok(
  $$ update public.profiles set phone = null where id = tests.id(1) $$, 'a phone may be removed'
);
select ok(tests.verified_at(1) is null, 'and nothing is confirmed then');
reset role;
update public.profiles set phone = '+528120000001' where id = tests.id(1);

select tests.confirm_phone(1, null, null);
select ok(tests.verified_at(1) is null, 'Auth removing the phone removes the confirmation');
-- A number abroad whose digits look like a Mexican one with the old prefix 1.
update public.profiles set phone = '+14155550100' where id = tests.id(1);
select tests.confirm_phone(1, '14155550100');
select ok(tests.verified_at(1) is not null, 'a number abroad is compared with its country code');
update public.profiles set phone = '+524155550100' where id = tests.id(1);
select ok(tests.verified_at(1) is null, 'and is not the Mexican number with the same digits');
update public.profiles set phone = '+528120000001' where id = tests.id(1);
select tests.confirm_phone(1, '528120000001');

-- Reading the phone of Auth failing (a change of its schema, simulated: the
-- tests do not own auth.users) must not break a sign-in nor a sign-up.
savepoint auth_schema;
create or replace function public.normalize_mx_phone(p_phone text)
returns text
language plpgsql
set search_path = ''
as $$
begin
  if p_phone = '+528120008888' then
    raise undefined_column;
  end if;
  return case when p_phone is not null then '+52' || right(regexp_replace(p_phone, '[^0-9]', '', 'g'), 10) end;
end;
$$;
select lives_ok(
  $$ update auth.users set last_sign_in_at = now(), phone = '528120008888' where id = tests.id(1) $$,
  'Auth still updates its users'
);
select ok(tests.verified_at(1) is null, 'with the phone unconfirmed');
create or replace function public.confirmed_phone_at(p_user_id uuid, p_phone text)
returns timestamptz
language plpgsql
as $$ begin raise undefined_column; end; $$;
select lives_ok(
  $$ update auth.users set phone = '528120000001' where id = tests.id(1) $$,
  'also if the profile cannot be written'
);
select ok(tests.verified_at(1) is null, 'which stays as it was');
rollback to savepoint auth_schema;

-- An account created with its phone already confirmed (the admin API of Auth).
insert into auth.users (id, aud, role, email, phone, phone_confirmed_at, raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
values (tests.id(22), 'authenticated', 'authenticated', 'w1-22@w1.test', '528120000022', '2026-12-10 13:00:00+00',
        '{"provisioned_by": "redeem-invitation"}', '{"role": "operator", "phone": "81 2000 0022"}', now(), now());
select is(
  tests.verified_at(22), '2026-12-10 13:00:00+00'::timestamptz,
  'an account created with a confirmed phone has it confirmed'
);

-- ---------------------------------------------------------------------------
-- D15-E4 · account_phone_status
-- ---------------------------------------------------------------------------
set local role authenticated;
select tests.login(1);
select results_eq(
  $$ select required, verified, phone from public.account_phone_status() $$,
  $$ values (false, true, '+528120000001') $$,
  'off: nothing is asked for, and the caller reads its own'
);
select tests.login(4);
select results_eq(
  $$ select required, verified, phone from public.account_phone_status() $$,
  $$ values (false, false, '+528120000004') $$,
  'an operator too'
);
reset role;
select tests.setting(true);
update public.profiles set phone = null where id = tests.id(4);
set local role authenticated;
select tests.login(4);
select results_eq(
  $$ select required, verified, phone from public.account_phone_status() $$,
  $$ values (true, false, null::text) $$,
  'on: an account without a phone has to capture it'
);
select tests.login(99);
select throws_ok($$ select * from public.account_phone_status() $$, '42501', null, 'without a profile, nothing');
set local role anon;
select throws_ok($$ select * from public.account_phone_status() $$, '42501', null, 'anon cannot ask');
reset role;
select ok(
  not has_function_privilege('authenticated', 'public.confirmed_phone_at(uuid, text)', 'execute')
  and not has_function_privilege('service_role', 'public.confirmed_phone_at(uuid, text)', 'execute'),
  'nobody asks whether someone else''s phone is confirmed'
);
-- If the trigger failed, the status still knows what Auth confirmed.
savepoint no_copy;
create or replace function public.sync_profile_phone_verified()
returns trigger
language plpgsql
as $$ begin return null; end; $$;
select tests.confirm_phone(6, '528120000006');
select ok(tests.verified_at(6) is null, 'a confirmation that was not copied');
set local role authenticated;
select tests.login(6);
select is((select verified from public.account_phone_status()), true, 'is still known by the status, which asks Auth');
reset role;
rollback to savepoint no_copy;

-- ---------------------------------------------------------------------------
-- D15-E4 · A coordinator joins a company
-- ---------------------------------------------------------------------------
insert into public.invitations (company_id, kind, business_unit_ids, token_hash, expires_at, created_by)
select 'c8200000-0000-4000-8000-000000000002', 'coordinator', array[tests.val('unit')],
       public.invitation_token_hash(rpad(t, 43, '0')), now() + interval '1 day', tests.id(2)
from unnest(array['w1-first', 'w1-second']) t;

set local role authenticated;
select tests.login(9);
select throws_ok(
  $$ select public.accept_coordinator_invitation(rpad('w1-first', 43, '0')) $$, '42501', 'phone not confirmed',
  'on: an email nobody confirmed is not enough to join a company'
);
select tests.confirm_phone(9, '528120001234');
select throws_ok(
  $$ select public.accept_coordinator_invitation(rpad('w1-first', 43, '0')) $$, '42501', 'phone not confirmed',
  'nor the confirmation of another number'
);
select tests.confirm_phone(9, '528120000009');
select is(
  public.accept_coordinator_invitation(rpad('w1-first', 43, '0')), 'c8200000-0000-4000-8000-000000000002'::uuid,
  'with the phone confirmed, the coordinator joins'
);
select tests.setting(false);
select tests.login(10);
select is(
  public.accept_coordinator_invitation(rpad('w1-second', 43, '0')), 'c8200000-0000-4000-8000-000000000002'::uuid,
  'off: the confirmed email is enough, as before'
);
reset role;

-- ---------------------------------------------------------------------------
-- D58 · RFC: the cases of packages/shared/src/rfc.test.ts
-- ---------------------------------------------------------------------------
select is_empty(
  $$ select r from unnest(array['SAT970701NN3', 'WMT970714R10', 'BBA830831LJ2', 'CFE370814QI0', 'GODE561231GR8',
       'ABC010101ACA', 'ABC010101AH0', 'ÑA&040404CD9', 'MUÑO800229ABA']) r where not public.rfc_check_digit_ok(r) $$,
  'the check digit of valid RFCs, also with Ñ and &'
);
select is_empty(
  $$ select r from unnest(array['SAT970701NN4', 'GODE561231GR9', 'AAA010101AAA', 'ABC010101AC0', 'ABC010101AHA',
       'XYZ', '', 'sat970701nn3', ' SAT970701NN3', E'SAT970701NN3\n', 'SAT970701NNB']) r where public.rfc_check_digit_ok(r) $$,
  'a typo or something that is not an RFC has no valid check digit'
);
select is(public.rfc_check_digit_ok(null), false, 'null is not an RFC');
select is_empty(
  $$ select r from unnest(array['SAT971301NN3', 'SAT970001NN3', 'SAT970700NN3', 'SAT970431NN3', 'GODE010229GR8',
       'GODE560230GR8', 'XYZ', '']) r where public.rfc_date_ok(r) $$,
  'impossible dates'
);
select ok(
  public.rfc_date_ok('ABCD000229XYA') and public.rfc_date_ok('SAT970701NN3') and not public.rfc_date_ok(null),
  'and possible ones'
);

select is(
  (select count(*)::integer from public.companies
   where id::text like 'c8200000-%' and status = 'approved' and not public.rfc_check_digit_ok(rfc)),
  3, 'the companies from before keep an RFC without its check digit'
);

set local role authenticated;
select tests.login(7);
-- D58-E1 (W7): any format is accepted (supabase/tests/database/92_rfc_any_format.test.sql);
-- only an empty or too long RFC is refused.
select throws_ok(
  $$ select public.register_company(tests.payload('shipper', '')) $$, '22023', 'invalid rfc',
  'registering an empty RFC is refused'
);
select throws_ok(
  $$ select public.create_company('Nueva', ' -- ') $$, '22023', 'invalid rfc',
  'also through create_company'
);
select throws_ok(
  $$ select public.register_company(tests.payload('shipper', repeat('N', 31))) $$, '22023', 'invalid rfc',
  'an RFC of more than 30 characters is refused'
);
select throws_ok(
  $$ select public.create_company('Nueva', repeat('N', 31)) $$, '22023', 'invalid rfc',
  'also through create_company'
);
select throws_ok(
  $$ update public.companies set rfc = 'NWU010101AB1' $$, '42501', null, 'nobody changes an RFC by writing the table'
);

-- ---------------------------------------------------------------------------
-- D57 · The address of the company
-- ---------------------------------------------------------------------------
select throws_ok(
  $$ select public.register_company(tests.payload('shipper', 'NWU010101AB7', '{"address": "Corta"}')) $$,
  '22023', 'invalid address', 'an address is complete or it is not sent'
);
select throws_ok(
  $$ select public.register_company(tests.payload('shipper', 'NWU010101AB7', jsonb_build_object('address', repeat('x', 301)))) $$,
  '22023', 'invalid address', 'of at most 300 characters'
);
select lives_ok(
  $$ select public.register_company(tests.payload('shipper', 'NWU010101AB7',
       '{"address": "  Av. Ruiz Cortines 1500, Monterrey  "}')) $$,
  'a company registers with its address'
);
select is(
  (select address from public.companies where rfc = 'NWU010101AB7'), 'Av. Ruiz Cortines 1500, Monterrey',
  'which is kept without the outer spaces'
);
select tests.login(8);
select lives_ok(
  $$ select public.register_company(tests.payload('carrier', 'MWU010101AB8', '{"address": "  "}')) $$,
  'and without it, as the builds from before do'
);
select is((select address from public.companies where rfc = 'MWU010101AB8'), null, 'the address is empty then');

-- An approved company completes it; the fiscal data stays frozen.
select tests.login(2);
select lives_ok(
  $$ update public.companies set address = 'Carretera a Laredo km 12, Escobedo'
     where id = 'c8200000-0000-4000-8000-000000000002' $$,
  'the Gerente of an approved company sets the address'
);
select is(
  (select address from public.companies where id = 'c8200000-0000-4000-8000-000000000002'),
  'Carretera a Laredo km 12, Escobedo', 'and it is saved'
);
select throws_ok(
  $$ update public.companies set address = '   corta   ' where id = 'c8200000-0000-4000-8000-000000000002' $$,
  '23514', null, 'not with fewer than 10 characters'
);
select throws_ok(
  $$ update public.companies set fiscal_street = 'Otra' where id = 'c8200000-0000-4000-8000-000000000002' $$,
  '42501', null, 'the fiscal address is still frozen'
);
update public.companies set address = 'Dirección de otra empresa' where id = 'c8200000-0000-4000-8000-000000000006';
select is(
  (select count(*)::integer from public.companies where id = 'c8200000-0000-4000-8000-000000000006'), 0,
  'another company is neither read nor changed'
);
select tests.login(1);
select lives_ok(
  $$ update public.companies set address = 'Av. Churubusco 3900, Monterrey'
     where id = 'c8200000-0000-4000-8000-000000000001' $$,
  'the client sets the one of its company'
);
select tests.login(3);
update public.companies set address = 'Escrita por el coordinador' where id = 'c8200000-0000-4000-8000-000000000002';
select tests.login(4);
update public.companies set address = 'Escrita por el operador' where id = 'c8200000-0000-4000-8000-000000000002';
select is(
  (select address from public.companies where id = 'c8200000-0000-4000-8000-000000000002'),
  'Carretera a Laredo km 12, Escobedo', 'a coordinator and an operator read it but do not change it'
);
reset role;
select is(
  (select address from public.companies where id = 'c8200000-0000-4000-8000-000000000006'), null,
  'and the other company has none'
);

-- ---------------------------------------------------------------------------
-- D16-E4 · The QR of the INE: the cases of packages/shared/src/ine-qr.test.ts
-- ---------------------------------------------------------------------------
select is_empty(
  $$ select u from unnest(array[
       'https://ine.mx/', 'https://ine.mx/credencial?id=1#x', 'https://qr.ine.mx/abc/123', 'https://a.b-c.ine.mx/x',
       'https://ine.mx/@evil.com', 'https://ine.mx//evil.com', 'https://listanominal.ine.mx/scpln/?q=%C3%B1&r=[1]'
     ]) u where not public.is_ine_url(u) $$,
  'pages of the INE'
);
select is_empty(
  $$ select u from unnest(array[
       'http://ine.mx/', 'https://ine.mx', 'https://ine.mx.evil.com/', 'https://evil.com/?ine.mx', 'https://evil.com/ine.mx/',
       'https://evil.com#.ine.mx/', 'https://ine.mx@evil.com/', 'https://user:pass@ine.mx/', 'https://ine.mx:8443/',
       'https://notine.mx/', 'https://ine.mx.', 'https://ine.mx./', 'https://evil.com\@ine.mx/', 'https://evil.com/\.ine.mx/',
       'https://-a.ine.mx/', 'https://.ine.mx/', 'https://INE.MX/', 'javascript:alert(1)//ine.mx/', 'data:text/html,ine.mx/',
       ' https://ine.mx/', E'https://ine.mx/\n', E'https://evil.com/\nhttps://ine.mx/', E'https://ine.mx/a b',
       'https://ine.mx/"onmouseover=', 'https://ine.mx/<script>', 'https://іne.mx/', '//ine.mx/', ''
     ]) u where public.is_ine_url(u) $$,
  'everything else: other schemes, hosts, users, ports, look-alikes and line breaks'
);
select ok(
  not public.is_ine_url(null) and not public.is_ine_url('https://ine.mx/' || repeat('a', 2000)),
  'nor null, nor an endless one'
);

-- d1 and d2: INE of the client's and of the carrier's representative (by 1 and 2).
-- d3: INE of operator Omar, by him. d4: the same of operator Once, by the coordinator.
-- d5: Omar's license. d6: an approved INE. d7: an archived one.
insert into public.documents (id, company_id, requirement_id, owner_type, owner_id, storage_path, status, submitted_by, archived_at)
select d.id::uuid, d.company::uuid, r.id, r.owner_type, d.owner::uuid, 'w1/' || d.id, d.status::public.verification_status,
       tests.id(d.by), case when d.archived then now() end
from (values
  ('e8200000-0000-4000-8000-000000000001', 'c8200000-0000-4000-8000-000000000001', 'legal_representative_id',
   'c8200000-0000-4000-8000-000000000001', 'pending_review', 1, false),
  ('e8200000-0000-4000-8000-000000000002', 'c8200000-0000-4000-8000-000000000002', 'legal_representative_id',
   'c8200000-0000-4000-8000-000000000002', 'pending_review', 2, false),
  ('e8200000-0000-4000-8000-000000000003', 'c8200000-0000-4000-8000-000000000002', 'operator_official_id',
   'd8200000-0000-4000-8000-000000000004', 'pending_review', 4, false),
  ('e8200000-0000-4000-8000-000000000004', 'c8200000-0000-4000-8000-000000000002', 'operator_official_id',
   'd8200000-0000-4000-8000-000000000011', 'pending_review', 3, false),
  ('e8200000-0000-4000-8000-000000000005', 'c8200000-0000-4000-8000-000000000002', 'federal_driver_license',
   'd8200000-0000-4000-8000-000000000004', 'pending_review', 4, false),
  ('e8200000-0000-4000-8000-000000000006', 'c8200000-0000-4000-8000-000000000002', 'operator_official_id',
   'd8200000-0000-4000-8000-000000000004', 'approved', 4, false),
  ('e8200000-0000-4000-8000-000000000007', 'c8200000-0000-4000-8000-000000000002', 'operator_official_id',
   'd8200000-0000-4000-8000-000000000004', 'pending_review', 4, true)
) d (id, company, code, owner, status, by, archived)
join public.document_requirements r on r.code = d.code;

create function tests.doc(p_n integer)
returns uuid
language sql
immutable
as $$ select ('e8200000-0000-4000-8000-' || lpad(p_n::text, 12, '0'))::uuid $$;
create function tests.attach(p_doc integer, p_url text default 'https://qr.ine.mx/abc/123')
returns text
language plpgsql
as $$
begin
  perform public.attach_ine_qr(tests.doc(p_doc), p_url);
  return 'ok';
exception when others then
  return sqlstate || ' ' || sqlerrm;
end;
$$;
create function tests.qr(p_doc integer)
returns text
language sql
security definer
as $$ select ine_qr_url from public.documents where id = tests.doc(p_doc) $$;
grant execute on all functions in schema tests to anon, authenticated, service_role;

set local role authenticated;
select tests.login(1);
select is(tests.attach(1), 'ok', 'the client attaches the QR of the INE it uploaded');
select is(tests.qr(1), 'https://qr.ine.mx/abc/123', 'and it is saved');
select is(
  array[tests.attach(1, 'https://ine.mx.evil.com/'), tests.attach(1, 'https://evil.com/?ine.mx'), tests.attach(1, null)],
  array_fill('22023 not a page of the INE'::text, array[3]), 'only a page of the INE'
);
select is(tests.qr(1), 'https://qr.ine.mx/abc/123', 'a refused one changes nothing');
select is(tests.attach(2), '42501 document not found', 'not on a document of another company');
select is(tests.attach(99), '42501 document not found', 'the same answer for one that does not exist');
select tests.login(12);
select is(tests.attach(1), '42501 document not found', 'nor another account of the client that did not upload it');
select tests.login(2);
select is(array[tests.attach(2), tests.attach(3), tests.attach(4)], array['ok', 'ok', 'ok'],
  'the Gerente, on any official id of the company');
select is(tests.attach(5), '22023 only an official id has the QR of the INE', 'a license has no QR of the INE');
select is(
  array[tests.attach(6), tests.attach(7)], array_fill('55000 document is not pending review'::text, array[2]),
  'a reviewed or replaced document keeps what the admin saw'
);
select tests.login(6);
select is(tests.attach(3), '42501 document not found', 'not the Gerente of another company');
select tests.login(4);
select is(tests.attach(3, 'https://ine.mx/omar'), 'ok', 'the operator, on the INE he uploaded');
select is(tests.attach(4), '42501 document not found', 'not on the one of another operator');
select is(tests.attach(2), '42501 document not found', 'nor on the one of the company');
select tests.login(3);
select is(tests.attach(4, 'https://ine.mx/once'), 'ok', 'the coordinator, on the one they uploaded');
select is(tests.attach(3), '42501 document not found', 'not on the one the operator uploaded');
reset role;
delete from public.business_unit_coordinators where profile_id = tests.id(3);
set local role authenticated;
select tests.login(3);
select is(tests.attach(4), '42501 document not found', 'a coordinator who no longer runs the operator, no more');
select tests.login(5);
select is(tests.attach(2), '42501 document not found', 'the admin reviews, does not attach');
select throws_ok(
  $$ update public.documents set ine_qr_url = 'https://ine.mx/' $$, '42501', null, 'nobody writes the column directly'
);
set local role anon;
select is(left(tests.attach(1), 5), '42501', 'anon, nothing');
reset role;
select throws_ok(
  $$ update public.documents set ine_qr_url = 'https://evil.com/' where id = tests.doc(1) $$, '23514', null,
  'the table refuses anything that is not the INE'
);

-- ---------------------------------------------------------------------------
-- D58 · The lists of the SAT
-- ---------------------------------------------------------------------------
delete from public.sat_list_imports;

create function tests.import(p_list text, p_rows jsonb, p_error text default null)
returns text
language plpgsql
as $$
declare
  v_id uuid := public.begin_sat_list_import_service(p_list);
begin
  perform public.add_sat_list_rows_service(v_id, p_rows);
  return public.finish_sat_list_import_service(v_id, '2025-12-31', 1, p_error);
end;
$$;
-- The sample: the carrier (listed twice, the last row wins), and others.
create function tests.sample()
returns jsonb
language sql
immutable
as $$
  select '[{"rfc": "FWU010101AB1", "status": "presumed", "publishedOn": "2024-01-01"},
           {"rfc": "ÑA&040404CD9", "status": "cleared", "publishedOn": null},
           {"rfc": "AAA010101AA1", "status": "definitive", "publishedOn": "2020-02-02"},
           {"rfc": "FWU010101AB1", "status": "definitive", "publishedOn": "2025-05-05"}]'::jsonb
$$;
grant execute on all functions in schema tests to anon, authenticated, service_role;

set local role authenticated;
select tests.login(5);
select throws_ok($$ select public.begin_sat_list_import_service('69b') $$, '42501', null, 'an admin does not load lists');
select throws_ok($$ select * from public.sat_listed_taxpayers $$, '42501', null, 'nor reads the table');
select throws_ok($$ select * from public.sat_list_imports $$, '42501', null, 'nor the one of the imports');
select results_eq(
  $$ select list, listed, imported_at is null from public.admin_company_sat_listings('c8200000-0000-4000-8000-000000000002') $$,
  $$ values ('69b', false, true), ('not_located', false, true) $$,
  'without any import, the admin sees that the lists were never loaded'
);

set local role service_role;
select tests.service();
select is(tests.import('69b', tests.sample()), 'completed', 'the function loads the 69-B list');
select throws_ok($$ select public.begin_sat_list_import_service('otra') $$, '22023', null, 'only the two lists');
select throws_ok(
  $$ select public.add_sat_list_rows_service(gen_random_uuid(), '[]') $$, '55000', null, 'rows need a running import'
);
set local role authenticated;
select tests.login(5);
select results_eq(
  $$ select list, listed, status, published_on, list_date
     from public.admin_company_sat_listings('c8200000-0000-4000-8000-000000000002') $$,
  $$ values ('69b', true, 'definitive', '2025-05-05'::date, '2025-12-31'::date),
            ('not_located', false, null, null, null) $$,
  'the admin sees the company on the list, with its situation and dates'
);
select is(
  (select listed from public.admin_company_sat_listings('c8200000-0000-4000-8000-000000000001') where list = '69b'), false,
  'and another that is not'
);
select is(
  (select status::text from public.companies where id = 'c8200000-0000-4000-8000-000000000002'), 'approved',
  'being listed blocks nothing'
);

-- Failures: the list stays as it was.
set local role service_role;
select tests.service();
select is(
  array[tests.import('69b', '[]'), tests.import('69b', '[{"rfc": "BBB010101AA1", "status": "presumed"}]'),
        tests.import('69b', tests.sample(), 'format_changed')],
  array['failed', 'failed', 'failed'], 'an empty file, one that lost most of its rows and a failed download'
);
create temporary table pending_import as select public.begin_sat_list_import_service('69b') as id;
select is(public.add_sat_list_rows_service((select id from pending_import), '[{"rfc": "CCC010101AA1", "status": "presumed"}]'), 1,
  'an import in progress');
reset role;
select results_eq(
  $$ select t.rfc from public.sat_listed_taxpayers t join public.sat_list_imports i on i.id = t.import_id
     where i.status = 'completed' order by t.rfc collate "C" $$,
  $$ values ('AAA010101AA1'), ('FWU010101AB1'), ('ÑA&040404CD9') $$,
  'leave the list as it was'
);
select results_eq(
  $$ select error from public.sat_list_imports where status = 'failed' order by finished_at $$,
  $$ values ('too_few_rows'), ('too_few_rows'), ('format_changed') $$, 'with the reason of each failure'
);
set local role service_role;
select is(tests.import('69b', '[{"rfc": "AAA010101AA1", "status": "cleared"}, {"rfc": "DDD010101AA1", "status": "presumed"}]'),
  'completed', 'the next import replaces the list');
reset role;
select is(
  (select array_agg(rfc order by rfc) from public.sat_listed_taxpayers), array['AAA010101AA1', 'DDD010101AA1'],
  'the rows of the previous one and of the abandoned one are gone'
);
select is(
  (select error from public.sat_list_imports where id = (select id from pending_import)), 'abandoned',
  'and the one that was in progress is closed'
);

set local role authenticated;
select tests.login(2);
select throws_ok(
  $$ select * from public.admin_company_sat_listings('c8200000-0000-4000-8000-000000000002') $$, '42501', null,
  'the company does not see its own listing'
);
select tests.login(5, 'aal1');
select throws_ok(
  $$ select * from public.admin_company_sat_listings('c8200000-0000-4000-8000-000000000002') $$, '42501', null,
  'nor an admin without the second factor'
);
reset role;

-- The cron job: once a day, and nothing without the secrets of the dispatcher.
select is(
  (select schedule from cron.job where jobname = 'import-sat-lists'), '20 9 * * *', 'the lists are loaded once a day'
);
delete from vault.secrets where name in ('notifications_dispatch_url', 'notifications_dispatch_secret');
select is(public.invoke_sat_list_imports(), 0, 'without the secrets of the functions, nothing is called');

select * from finish();
rollback;
