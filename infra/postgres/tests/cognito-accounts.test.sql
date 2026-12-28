-- public.cognito_sync_account (compat/09_cognito_accounts.sql, AWS12): the
-- auth.users row of an account created in Cognito, and the phones Cognito
-- verified.
begin;
create extension if not exists pgtap with schema extensions;

select plan(28);

create function pg_temp.claims(p jsonb) returns void language sql as $$
  select set_config('request.jwt.claims', coalesce(p::text, ''), true)
$$;

create function pg_temp.token(p_user text, p_extra jsonb default '{}') returns jsonb language sql as $$
  select jsonb_build_object(
    'sub', '99999999-9999-4999-8999-999999999999',
    'token_use', 'access',
    'role', 'authenticated',
    'app_user_id', p_user,
    'aal', 'aal1'
  ) || p_extra
$$;

-- Who may call it.
select ok(has_function_privilege('authenticated', 'public.cognito_sync_account(jsonb)', 'execute'),
  'authenticated runs it');
select ok(not has_function_privilege('anon', 'public.cognito_sync_account(jsonb)', 'execute'),
  'anon does not');
select ok(not has_function_privilege('service_role', 'public.cognito_sync_account(jsonb)', 'execute'),
  'service_role does not');

set local role authenticated;

-- No session, or a token that is not an access token.
select pg_temp.claims(null);
select throws_ok($$ select public.cognito_sync_account('{}') $$, '42501', 'not authenticated',
  'without a token it refuses');
select pg_temp.claims('{"token_use": "id", "app_user_id": "a1a1a1a1-0000-4000-8000-000000000001", "app_email": "x@example.com"}');
select throws_ok($$ select public.cognito_sync_account('{}') $$, '42501', 'not authenticated',
  'an ID token is refused');

-- A new account without a confirmed email in the token.
select pg_temp.claims(pg_temp.token('a1a1a1a1-0000-4000-8000-000000000001'));
select throws_ok($$ select public.cognito_sync_account('{"role": "shipper", "phone": "+528112345678"}') $$,
  '42501', 'the account has no confirmed email', 'a new account needs the confirmed email');

-- A shipper signs up: the profile comes from handle_new_user.
select pg_temp.claims(pg_temp.token('a1a1a1a1-0000-4000-8000-000000000001',
  '{"app_email": "Nueva@Example.com"}'));
select lives_ok($$ select public.cognito_sync_account(
  '{"role": "shipper", "full_name": "Ana Pérez", "phone": "+528112345678", "terms_version": "2026-11-10", "provisioning_nonce": "x", "is_admin": true}'
) $$, 'a new account is created');

reset role;
select is((select email from auth.users where id = 'a1a1a1a1-0000-4000-8000-000000000001'),
  'nueva@example.com', 'with the email of the token, lowercased');
select ok((select email_confirmed_at is not null from auth.users where id = 'a1a1a1a1-0000-4000-8000-000000000001'),
  'and confirmed');
select is((select raw_user_meta_data from auth.users where id = 'a1a1a1a1-0000-4000-8000-000000000001'),
  '{"role": "shipper", "full_name": "Ana Pérez", "phone": "+528112345678", "terms_version": "2026-11-10"}'::jsonb,
  'only the keys of a public sign-up reach the metadata');
select is((select role::text from public.profiles where id = 'a1a1a1a1-0000-4000-8000-000000000001'),
  'shipper', 'handle_new_user created the profile');

-- The role rules of handle_new_user still apply.
set local role authenticated;
select pg_temp.claims(pg_temp.token('a1a1a1a1-0000-4000-8000-000000000002',
  '{"app_email": "admin@example.com"}'));
select throws_ok($$ select public.cognito_sync_account('{"role": "admin", "phone": "+528112345679"}') $$,
  '22023', null, 'nobody signs up as admin');
select throws_ok($$ select public.cognito_sync_account('{"role": "operator", "phone": "+528112345679", "provisioning_nonce": "abc"}') $$,
  '42501', null, 'nor as an operator, even with a nonce');

-- The same email as another row (a Supabase account that has not moved).
select pg_temp.claims(pg_temp.token('a1a1a1a1-0000-4000-8000-000000000003',
  '{"app_email": "nueva@example.com"}'));
select throws_ok($$ select public.cognito_sync_account('{"role": "shipper", "phone": "+528112345670"}') $$,
  '23505', 'account conflict', 'two accounts are never merged');

-- A phone Cognito verified reaches auth.users; an unverified one changes nothing.
select pg_temp.claims(pg_temp.token('a1a1a1a1-0000-4000-8000-000000000001'));
select lives_ok($$ select public.cognito_sync_account() $$, 'a call without a verified phone');
reset role;
select ok((select phone_confirmed_at is null from auth.users where id = 'a1a1a1a1-0000-4000-8000-000000000001'),
  'leaves the phone unconfirmed');
set local role authenticated;
select pg_temp.claims(pg_temp.token('a1a1a1a1-0000-4000-8000-000000000001',
  '{"app_phone": "+528112345678"}'));
select public.cognito_sync_account();
reset role;
select is((select phone_verified_at is not null from public.profiles where id = 'a1a1a1a1-0000-4000-8000-000000000001'),
  true, 'a verified phone confirms the phone of the profile');

-- X7 (compat/11_phone_login.sql): the sign-in of an operator without an email
-- follows the one Cognito has, only from one synthetic email to another.
insert into auth.users (id, aud, role, email, email_confirmed_at, raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
select id::uuid, 'authenticated', 'authenticated', email, now(), '{"provisioned_by": "redeem-invitation"}',
       jsonb_build_object('role', 'operator', 'full_name', 'Operador', 'phone', phone), now(), now()
from (values
  ('a1a1a1a1-0000-4000-8000-000000000011', '528133330011@tel.transport.invalid', '+528133330011'),
  ('a1a1a1a1-0000-4000-8000-000000000012', '528133330012@tel.transport.invalid', '+528133330012')
) v(id, email, phone);
set local role authenticated;
select pg_temp.claims(pg_temp.token('a1a1a1a1-0000-4000-8000-000000000011',
  '{"app_email": "528133330099@tel.transport.invalid", "app_phone": "+528133330099", "iat": 2000}'));
select public.cognito_sync_account();
reset role;
select is((select email || ' ' || phone from auth.users where id = 'a1a1a1a1-0000-4000-8000-000000000011'),
  '528133330099@tel.transport.invalid 528133330099', 'the sign-in and the phone of the token reach the account');

set local role authenticated;
select pg_temp.claims(pg_temp.token('a1a1a1a1-0000-4000-8000-000000000012',
  '{"app_email": "528133330099@tel.transport.invalid"}'));
select lives_ok($$ select public.cognito_sync_account() $$, 'a sign-in email of another row does not stop the session');
reset role;
select is((select email from auth.users where id = 'a1a1a1a1-0000-4000-8000-000000000012'),
  '528133330012@tel.transport.invalid', 'and the row stays as it was');

-- Another device still has a token from before the change.
set local role authenticated;
select pg_temp.claims(pg_temp.token('a1a1a1a1-0000-4000-8000-000000000011',
  '{"app_email": "528133330011@tel.transport.invalid", "app_phone": "+528133330011", "iat": 1999}'));
select lives_ok($$ select public.cognito_sync_account() $$, 'an older token keeps working');
reset role;
select is((select email || ' ' || phone from auth.users where id = 'a1a1a1a1-0000-4000-8000-000000000011'),
  '528133330099@tel.transport.invalid 528133330099', 'and does not bring the old number back');

-- A phone another row confirmed: the new sign-in arrives, the phone does not,
-- and the session goes on.
set local role authenticated;
select pg_temp.claims(pg_temp.token('a1a1a1a1-0000-4000-8000-000000000011',
  '{"app_email": "528112345678@tel.transport.invalid", "app_phone": "+528112345678", "iat": 3000}'));
select lives_ok($$ select public.cognito_sync_account() $$, 'a phone of another row does not stop the session');
reset role;
select is((select email || ' ' || phone from auth.users where id = 'a1a1a1a1-0000-4000-8000-000000000011'),
  '528112345678@tel.transport.invalid 528133330099', 'the sign-in follows Cognito and the phone stays unconfirmed');

set local role authenticated;
select pg_temp.claims(pg_temp.token('a1a1a1a1-0000-4000-8000-000000000001',
  '{"app_email": "528133330077@tel.transport.invalid"}'));
select public.cognito_sync_account();
select pg_temp.claims(pg_temp.token('a1a1a1a1-0000-4000-8000-000000000012',
  '{"app_email": "real@example.com"}'));
select public.cognito_sync_account();
reset role;
select is((select email from auth.users where id = 'a1a1a1a1-0000-4000-8000-000000000001'),
  'nueva@example.com', 'a real email is never replaced');
select is((select email from auth.users where id = 'a1a1a1a1-0000-4000-8000-000000000012'),
  '528133330012@tel.transport.invalid', 'nor does a real one replace a synthetic one');

-- N8 (compat/12_client_invitation.sql): the employee of a client signs up
-- without a phone, only with the hash of a live invitation.
insert into public.companies (id, type, legal_name, rfc, status)
values ('c1a1a1a1-0000-4000-8000-000000000001', 'shipper', 'Cliente N8 SA de CV', 'CNO080808AB1', 'approved');
update public.profiles set company_id = 'c1a1a1a1-0000-4000-8000-000000000001'
where id = 'a1a1a1a1-0000-4000-8000-000000000001';
insert into public.invitations (company_id, kind, business_unit_ids, token_hash, expires_at, created_by, invitee_name, client_permissions)
values ('c1a1a1a1-0000-4000-8000-000000000001', 'client_employee', '{}', extensions.digest('n8-token', 'sha256'),
        now() + interval '7 days', 'a1a1a1a1-0000-4000-8000-000000000001', 'Julia', '{loads.view}');
set local role authenticated;
select pg_temp.claims(pg_temp.token('a1a1a1a1-0000-4000-8000-000000000021', '{"app_email": "julia@example.com"}'));
select lives_ok(
  format($$ select public.cognito_sync_account('{"role": "shipper", "full_name": "Julia", "client_invitation": "%s"}') $$,
         encode(sha256('n8-token'), 'hex')),
  'an employee of a client signs up with a live invitation and no phone');
select pg_temp.claims(pg_temp.token('a1a1a1a1-0000-4000-8000-000000000022', '{"app_email": "otra@example.com"}'));
select throws_ok(
  format($$ select public.cognito_sync_account('{"role": "shipper", "full_name": "Otra", "client_invitation": "%s"}') $$,
         encode(sha256('otro'), 'hex')),
  '22023', null, 'and not with one that does not exist');
reset role;

select * from finish();
rollback;
