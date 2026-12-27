-- X7 · An operator without an email signs in with the phone they confirmed
-- (20261222000000_operator_phone_login.sql). tests.ask_code and
-- tests.take_code write what Supabase Auth writes when it sends the code and
-- when verifyOtp (phone_change) accepts it; e2e/tests/identity-base.spec.ts
-- does it with the real Auth.
begin;
create extension if not exists pgtap with schema extensions;

select plan(26);

create schema tests;
grant usage on schema tests to anon, authenticated, service_role;

create function tests.id(p_n integer)
returns uuid
language sql
immutable
as $$ select ('a9600000-0000-4000-8000-' || lpad(p_n::text, 12, '0'))::uuid $$;

create function tests.new_operator(p_n integer, p_email text, p_phone text)
returns void
language sql
as $$
  insert into auth.users (id, aud, role, email, email_confirmed_at, raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
  values (tests.id(p_n), 'authenticated', 'authenticated', p_email, now(), '{"provisioned_by": "redeem-invitation"}',
          jsonb_build_object('role', 'operator', 'phone', p_phone, 'full_name', 'Operador ' || p_n), now(), now());
  insert into auth.identities (provider_id, user_id, identity_data, provider, last_sign_in_at, created_at, updated_at)
  values (tests.id(p_n)::text, tests.id(p_n),
          jsonb_build_object('sub', tests.id(p_n), 'email', p_email, 'email_verified', true), 'email', now(), now(), now());
$$;

create function tests.ask_code(p_n integer, p_phone text)
returns void
language sql
as $$
  update auth.users set phone_change = p_phone, phone_change_token = 'hash-' || p_n, phone_change_sent_at = now()
  where id = tests.id(p_n);
$$;

create function tests.take_code(p_n integer)
returns void
language sql
as $$
  update auth.users set phone = phone_change, phone_change = '', phone_change_token = '', phone_confirmed_at = now()
  where id = tests.id(p_n);
$$;

create function tests.email_of(p_n integer)
returns text
language sql
security definer
set search_path = ''
as $$ select email::text from auth.users where id = tests.id(p_n) $$;

create function tests.login(p_n integer)
returns void
language sql
as $$
  select set_config('request.jwt.claims',
    jsonb_build_object('sub', tests.id(p_n), 'role', 'authenticated', 'aal', 'aal1')::text, true);
$$;

select tests.new_operator(1, '528140000001@tel.transport.invalid', '+528140000001');
select tests.new_operator(2, '528140000002@tel.transport.invalid', '+528140000002');
select tests.new_operator(3, 'operador@x7.test', '+528140000003');

-- Permissions.
select ok(
  has_function_privilege('authenticated', 'public.phone_login_taken()', 'execute')
  and not has_function_privilege('anon', 'public.phone_login_taken()', 'execute')
  and not has_function_privilege('service_role', 'public.phone_login_taken()', 'execute'),
  'only a signed-in account asks why its phone was refused'
);
select ok(
  not has_function_privilege(r, f, 'execute'), r || ' does not run ' || f
)
from unnest(array['anon', 'authenticated', 'service_role']) r,
     unnest(array['public.rename_phone_login()', 'public.phone_login_email(text)']) f;

-- The same email as phoneAuthEmail(normalizeMxPhone()) in packages/shared.
select is(public.phone_login_email('528140000009'), '528140000009@tel.transport.invalid', 'the email of a phone');
select is(public.phone_login_email('+5218140000009'), '528140000009@tel.transport.invalid',
  'the old mobile prefix is the same number, as the sign-in field reads it');
select is(public.phone_login_email('14155550100'), '14155550100@tel.transport.invalid', 'a number abroad keeps its code');
select ok(public.phone_login_email('123') is null and public.phone_login_email(null) is null, 'anything else has none');

-- The change.
update public.profiles set phone = '+528140000011' where id = tests.id(1);
select is(tests.email_of(1), '528140000001@tel.transport.invalid', 'writing another phone on the profile changes no sign-in');
select tests.ask_code(1, '528140000011');
select is(tests.email_of(1), '528140000001@tel.transport.invalid', 'nor does asking for its code');
select tests.take_code(1);
select is(tests.email_of(1), '528140000011@tel.transport.invalid', 'the confirmed phone is how they sign in');
select is(
  (select identity_data ->> 'email' from auth.identities where user_id = tests.id(1)),
  '528140000011@tel.transport.invalid', 'also in the identity of Auth, so the old number is free'
);
select ok((select phone_verified_at is not null from public.profiles where id = tests.id(1)), 'and the profile knows it');
select lives_ok(
  $$ select tests.new_operator(4, '528140000001@tel.transport.invalid', '+528140000001') $$,
  'a new operator gets the old number'
);

-- Another account signs in with that phone.
set local role authenticated;
select tests.login(1);
select is(public.phone_login_taken(), false, 'without a pending change there is nothing to say');
reset role;
select tests.ask_code(1, '528140000002');
select throws_ok('select tests.take_code(1)', '23505', 'phone login taken', 'its phone is refused');
select is(tests.email_of(1), '528140000011@tel.transport.invalid', 'the account keeps its number');
select is((select phone::text from auth.users where id = tests.id(1)), '528140000011', 'and the phone it had confirmed');
set local role authenticated;
select is(public.phone_login_taken(), true, 'and can ask why');
select tests.login(3);
select is(public.phone_login_taken(), false, 'which says nothing to anyone else');
reset role;

-- Trying again with a free number finishes.
select tests.ask_code(1, '528140000012');
select tests.take_code(1);
select is(tests.email_of(1), '528140000012@tel.transport.invalid', 'a retry with a free number works');

-- Accounts with a real email, and phones nobody proved.
select tests.ask_code(3, '528140000033');
select tests.take_code(3);
select is(tests.email_of(3), 'operador@x7.test', 'a real email is never touched');
update auth.users set phone = '528140000022', phone_confirmed_at = now() where id = tests.id(2);
select is(tests.email_of(2), '528140000002@tel.transport.invalid', 'a phone written without a code changes no sign-in');

select * from finish();
rollback;
