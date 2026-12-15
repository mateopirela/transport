-- Operator invitations with the accounts in Cognito
-- (compat/10_cognito_invitations.sql, AWS22).
begin;
create extension if not exists pgtap with schema extensions;

select plan(39);

create function pg_temp.service() returns void language sql as $$
  select set_config('request.jwt.claims', '{"role": "service_role"}', true)
$$;

-- A carrier with a Gerente, an operator with an account (Raúl) and links.
select pg_temp.service();
insert into auth.users (id, aud, role, email, email_confirmed_at, raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
values
  ('b2200000-0000-4000-8000-000000000001', 'authenticated', 'authenticated', 'gerente@aws22.test', now(), '{}',
   '{"role": "manager", "full_name": "Gerente", "phone": "+528122000001"}', now(), now()),
  ('b2200000-0000-4000-8000-000000000002', 'authenticated', 'authenticated', '528122000002@tel.transport.invalid', now(),
   '{"provisioned_by": "redeem-invitation"}',
   '{"role": "operator", "full_name": "Raúl", "phone": "+528122000002"}', now(), now());
insert into public.companies (id, type, legal_name, rfc, created_by)
values ('b2200000-0000-4000-8000-0000000000c1', 'carrier', 'AWS22 Transportes', 'AWS221201AB1', 'b2200000-0000-4000-8000-000000000001');
update public.profiles set company_id = 'b2200000-0000-4000-8000-0000000000c1'
where id in ('b2200000-0000-4000-8000-000000000001', 'b2200000-0000-4000-8000-000000000002');
create temporary table unit as
select id from public.business_units where company_id = 'b2200000-0000-4000-8000-0000000000c1';
insert into public.operators (id, company_id, business_unit_id, profile_id, full_name, phone)
select 'b2200000-0000-4000-8000-0000000000a1', 'b2200000-0000-4000-8000-0000000000c1', id,
       'b2200000-0000-4000-8000-000000000002', 'Raúl', '+528122000002'
from unit;

create function pg_temp.token(p text) returns text language sql immutable as $$ select rpad(p, 43, 'x') $$;
create function pg_temp.link(p_token text, p_kind public.invitation_kind, p_operator uuid default null, p_expires timestamptz default now() + interval '1 day', p_created timestamptz default now())
returns void language sql as $$
  insert into public.invitations (company_id, kind, business_unit_ids, operator_id, token_hash, expires_at, created_at)
  select 'b2200000-0000-4000-8000-0000000000c1', p_kind, array[u.id], p_operator,
         extensions.digest(pg_temp.token(p_token), 'sha256'), p_expires, p_created
  from unit u
$$;
select pg_temp.link('uno', 'operator');
select pg_temp.link('vencida', 'operator', null, now() - interval '1 minute', now() - interval '1 day');
select pg_temp.link('reset', 'operator_access_reset', 'b2200000-0000-4000-8000-0000000000a1');

create function pg_temp.redeem(p_user uuid, p_phone text, p_nonce text, p_link text default 'uno') returns void language sql as $$
  select public.redeem_operator_invitation_cognito_service(
    pg_temp.token(p_link), p_user, p_nonce, 'Mario Garza', p_phone, 'mario@example.mx', '2026-11-10')
$$;
create function pg_temp.ticket(p_phone text, p_nonce text) returns void language sql as $$
  select public.issue_operator_provisioning_ticket_service(ltrim(p_phone, '+') || '@tel.transport.invalid', p_nonce)
$$;

-- ---------------------------------------------------------------------------
-- Who may call them: the service role, by its grant and by its claim.
-- ---------------------------------------------------------------------------
create temporary table fns (f regprocedure);
insert into fns values
  ('public.operator_phone_taken_service(text)'),
  ('public.redeem_operator_invitation_cognito_service(text,uuid,text,text,text,text,text)'),
  ('public.cancel_cognito_operator_service(uuid,text,text)'),
  ('public.operator_login_email_service(uuid)'),
  ('public.reopen_access_reset_service(text)');
select ok(has_function_privilege('service_role', f, 'execute')
          and not has_function_privilege('authenticated', f, 'execute')
          and not has_function_privilege('anon', f, 'execute'),
  f::text || ' is for the service role only') from fns;
select set_config('request.jwt.claims', '{"role": "authenticated", "token_use": "access", "app_user_id": "b2200000-0000-4000-8000-000000000001"}', true);
select throws_ok($$ select public.operator_phone_taken_service('+528122000002') $$, '42501', 'service role required');
select throws_ok($$ select pg_temp.redeem('b2200000-0000-4000-8000-000000000010', '+528122000010', repeat('n', 64)) $$,
  '42501', 'service role required');
select throws_ok($$ select public.cancel_cognito_operator_service('b2200000-0000-4000-8000-000000000010', 'x@y.z', 'n') $$,
  '42501', 'service role required');
select throws_ok($$ select public.operator_login_email_service('b2200000-0000-4000-8000-000000000002') $$,
  '42501', 'service role required');
select throws_ok($$ select public.reopen_access_reset_service(pg_temp.token('reset')) $$, '42501', 'service role required');
select pg_temp.service();

-- ---------------------------------------------------------------------------
-- A phone with an account
-- ---------------------------------------------------------------------------
select is(public.operator_phone_taken_service('+528122000002'), true, 'the sign-in of an operator');
select is(public.operator_phone_taken_service('+528122000001'), false, 'a phone nobody confirmed is free');
update auth.users set phone = '528122000001', phone_confirmed_at = now() where id = 'b2200000-0000-4000-8000-000000000001';
select is(public.operator_phone_taken_service('+528122000001'), true, 'a phone another account confirmed is not');
select throws_ok($$ select public.operator_phone_taken_service('8122000001') $$, '22023', 'invalid phone');

-- ---------------------------------------------------------------------------
-- Redeeming
-- ---------------------------------------------------------------------------
select throws_ok($$ select pg_temp.redeem('b2200000-0000-4000-8000-000000000010', '+528122000010', repeat('n', 64)) $$,
  '42501', 'operator accounts are created only through an invitation', 'without a ticket there is no account');
select pg_temp.ticket('+528122000010', repeat('n', 64));
select throws_ok($$ select pg_temp.redeem('b2200000-0000-4000-8000-000000000010', '+528122000010', repeat('m', 64)) $$,
  '42501', null, 'nor with the ticket of another attempt');
select throws_ok($$ select pg_temp.redeem('b2200000-0000-4000-8000-000000000010', '+528122000010', repeat('n', 64), 'vencida') $$,
  '22023', 'invalid or expired invitation', 'an expired link is refused');
select throws_ok($$ select pg_temp.redeem('b2200000-0000-4000-8000-000000000010', '+528122000010', repeat('n', 64), 'nadie') $$,
  '22023', 'invalid or expired invitation', 'an unknown link too');
select is((select count(*) from auth.users where id = 'b2200000-0000-4000-8000-000000000010'), 0::bigint,
  'and neither leaves an account');
select is((select count(*) from public.operator_provisioning_tickets where email = '528122000010@tel.transport.invalid'),
  1::bigint, 'nor uses up the ticket');

select lives_ok($$ select pg_temp.redeem('b2200000-0000-4000-8000-000000000010', '+528122000010', repeat('n', 64)) $$,
  'a good link is redeemed');
select results_eq(
  $$ select u.email::text, u.encrypted_password is null, u.raw_app_meta_data ->> 'provisioned_by', u.raw_user_meta_data ? 'provisioning_nonce'
     from auth.users u where id = 'b2200000-0000-4000-8000-000000000010' $$,
  $$ values ('528122000010@tel.transport.invalid', true, 'redeem-invitation', false) $$,
  'the account is the one of Cognito, without a password nor the nonce');
select results_eq(
  $$ select p.role::text, p.company_id, p.phone, o.full_name, o.email::text, o.business_unit_id = (select id from unit)
     from public.profiles p join public.operators o on o.profile_id = p.id where p.id = 'b2200000-0000-4000-8000-000000000010' $$,
  $$ values ('operator', 'b2200000-0000-4000-8000-0000000000c1'::uuid, '+528122000010', 'Mario Garza', 'mario@example.mx', true) $$,
  'with its profile, its company and its operator');
select is((select count(*) from public.terms_acceptances where user_id = 'b2200000-0000-4000-8000-000000000010' and terms_version = '2026-11-10'),
  1::bigint, 'and the terms it accepted');
select is((select accepted_by from public.invitations where token_hash = extensions.digest(pg_temp.token('uno'), 'sha256')),
  'b2200000-0000-4000-8000-000000000010'::uuid, 'the link is used');

select pg_temp.ticket('+528122000011', repeat('p', 64));
select throws_ok($$ select pg_temp.redeem('b2200000-0000-4000-8000-000000000011', '+528122000011', repeat('p', 64)) $$,
  '22023', 'invalid or expired invitation', 'and works only once');
select pg_temp.ticket('+528122000010', repeat('q', 64));
select throws_ok($$ select pg_temp.redeem('b2200000-0000-4000-8000-000000000012', '+528122000010', repeat('q', 64)) $$,
  '23505', 'phone taken', 'a phone has one account');

-- ---------------------------------------------------------------------------
-- Cancelling an attempt
-- ---------------------------------------------------------------------------
select is(public.cancel_cognito_operator_service('b2200000-0000-4000-8000-000000000010', '528122000010@tel.transport.invalid', repeat('n', 64)),
  false, 'a redeemed account stays');
select is((select count(*) from public.operator_provisioning_tickets where email = '528122000010@tel.transport.invalid'),
  1::bigint, 'the ticket of another attempt is not touched');
select pg_temp.link('dos', 'operator');
select is(public.cancel_cognito_operator_service('b2200000-0000-4000-8000-000000000011', '528122000011@tel.transport.invalid', repeat('p', 64)),
  true, 'one that never got in can be deleted');
select throws_ok($$ select pg_temp.redeem('b2200000-0000-4000-8000-000000000011', '+528122000011', repeat('p', 64), 'dos') $$,
  '42501', null, 'and its redemption, arriving late, is refused');

-- ---------------------------------------------------------------------------
-- Access reset
-- ---------------------------------------------------------------------------
select is(public.operator_login_email_service('b2200000-0000-4000-8000-000000000002'), '528122000002@tel.transport.invalid',
  'the sign-in of an operator');
select is(public.operator_login_email_service('b2200000-0000-4000-8000-000000000001'), null, 'never the one of a Gerente');
select is(public.reopen_access_reset_service(pg_temp.token('reset')), false, 'a link nobody used is not given back');
select is((select profile_id from public.redeem_operator_invitation_service(pg_temp.token('reset'), null)),
  'b2200000-0000-4000-8000-000000000002'::uuid, 'the link is used');
select is(public.reopen_access_reset_service(pg_temp.token('reset')), true, 'and given back');
select is((select profile_id from public.redeem_operator_invitation_service(pg_temp.token('reset'), null)),
  'b2200000-0000-4000-8000-000000000002'::uuid, 'so it works again');
select is(public.reopen_access_reset_service(pg_temp.token('uno')), false, 'an operator link is never given back');
select pg_temp.link('reset nuevo', 'operator_access_reset', 'b2200000-0000-4000-8000-0000000000a1', now() + interval '1 day', now() + interval '1 second');
select is(public.reopen_access_reset_service(pg_temp.token('reset')), false, 'nor one that a newer link replaced');

select * from finish();
rollback;
