-- The compatibility layer itself (AWS5): what only exists without Supabase.
-- Runs in test.sh (job db-aws) after the migrations; Supabase's own auth
-- functions do not read app_user_id, so this file is not in supabase/tests.
begin;
create extension if not exists pgtap with schema extensions;

select plan(24);

-- auth.uid(): Supabase tokens, Cognito tokens (AWS7) and no token.
select set_config('request.jwt.claims', '{"sub": "11111111-1111-4111-8111-111111111111", "role": "authenticated"}', true);
select is(auth.uid(), '11111111-1111-4111-8111-111111111111'::uuid, 'a Supabase token gives its sub');
select is(auth.role(), 'authenticated', 'and its role');

select set_config('request.jwt.claims', '{"sub": "22222222-2222-4222-8222-222222222222", "token_use": "access", "app_user_id": "33333333-3333-4333-8333-333333333333", "role": "authenticated"}', true);
select is(auth.uid(), '33333333-3333-4333-8333-333333333333'::uuid, 'a Cognito token gives app_user_id, not its own sub');

select set_config('request.jwt.claims', '{"sub": "22222222-2222-4222-8222-222222222222", "token_use": "access", "role": "authenticated"}', true);
select is(auth.uid(), null, 'a Cognito token without app_user_id has no user');

select set_config('request.jwt.claims', '{"role": "anon"}', true);
select is(auth.uid(), null, 'anon has no user');
select is(auth.role(), 'anon', 'and the anon role');

select set_config('request.jwt.claims', '{"role": "authenticated", "aal": "aal2", "email": "a@b.test"}', true);
select is(auth.jwt() ->> 'aal', 'aal2', 'auth.jwt() returns the claims');
select is(auth.email(), 'a@b.test', 'auth.email() reads the email claim');

select set_config('request.jwt.claims', '', true);
select is(auth.jwt(), null, 'no claims, no JWT');

-- Roles: no login for any API role, authenticator becomes them.
select is(
  (select count(*)::int from pg_roles where rolname in ('anon', 'authenticated', 'service_role', 'authenticator', 'supabase_auth_admin') and rolcanlogin),
  0, 'no API role can log in (AWS8 gives authenticator its password)'
);
select ok(pg_has_role('authenticator', 'authenticated', 'member') and pg_has_role('authenticator', 'anon', 'member'),
  'authenticator can switch to the API roles');
select ok(not exists (select 1 from pg_roles where rolname in ('anon', 'authenticated') and rolbypassrls),
  'anon and authenticated never bypass RLS');

-- What the API roles may not touch.
select ok(not has_table_privilege('authenticated', 'auth.users', 'select'), 'authenticated cannot read auth.users');
select ok(not has_table_privilege('anon', 'auth.users', 'select'), 'nor anon');
select ok(not has_table_privilege('service_role', 'vault.decrypted_secrets', 'select'), 'no API role reads vault');
select ok(not has_function_privilege('authenticated', 'net.http_post(text, jsonb, jsonb, jsonb, integer)', 'execute')
  and not has_function_privilege('service_role', 'net.http_post(text, jsonb, jsonb, jsonb, integer)', 'execute'),
  'no API role sends HTTP requests');
select ok(not has_table_privilege('service_role', 'net.lambda_target', 'insert'), 'nor changes where they go');
select ok(not has_schema_privilege('authenticated', 'supabase_migrations', 'usage'), 'nor reads the migration history');

-- vault never holds a secret.
select throws_ok(
  $$ insert into vault.secrets (name, secret) values ('x', 'y') $$, '23514', null,
  'vault.secrets rejects every row'
);
select is((select count(*)::int from vault.decrypted_secrets), 0, 'and the view is empty');

-- net.http_post: same signature as pg_net, nothing is sent or stored in CI.
select ok(net.http_post(url := 'https://example.test/x', body := '{}'::jsonb) > 0, 'net.http_post returns a request id');
select throws_ok($$ select net.http_post(url := 'file:///etc/passwd') $$, '22023', null, 'only http(s) URLs');

-- storage: no bare delete, RLS on.
select ok((select relrowsecurity from pg_class where oid = 'storage.objects'::regclass), 'storage.objects has RLS');
select throws_ok($$ delete from storage.objects $$, '42501', null, 'a bare delete of storage rows is refused');

select * from finish();
rollback;
