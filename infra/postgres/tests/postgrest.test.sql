-- auth.check_request() (compat/07_postgrest.sql, AWS8; replaced by 08_service_credential.sql, AWS13): the db-pre-request
-- of PostgREST on AWS. Only access tokens of the platform get through.
begin;
create extension if not exists pgtap with schema extensions;

select plan(27);

create function pg_temp.claims(p jsonb) returns void language sql as $$
  select set_config('request.jwt.claims', coalesce(p::text, ''), true)
$$;

-- Requests without a token run as anon.
select pg_temp.claims(null);
select lives_ok($$ select auth.check_request() $$, 'no claims: anon');
select pg_temp.claims('{"role": "anon"}');
select lives_ok($$ select auth.check_request() $$, 'only the anon role: anon');

-- The access token of the pre token trigger (AWS7).
select pg_temp.claims('{"sub": "22222222-2222-4222-8222-222222222222", "token_use": "access", "client_id": "abc", "role": "authenticated", "app_user_id": "33333333-3333-4333-8333-333333333333", "aal": "aal1"}');
select lives_ok($$ select auth.check_request() $$, 'a Cognito access token passes');

-- What is refused.
select pg_temp.claims('{"sub": "22222222-2222-4222-8222-222222222222", "token_use": "id", "aud": "abc", "app_user_id": "33333333-3333-4333-8333-333333333333"}');
select throws_ok($$ select auth.check_request() $$, 'PT401', 'invalid token', 'an ID token is refused');
select pg_temp.claims('{"token_use": "id", "role": "authenticated", "app_user_id": "33333333-3333-4333-8333-333333333333"}');
select throws_ok($$ select auth.check_request() $$, 'PT401', 'invalid token', 'even with a role claim');
select pg_temp.claims('{"token_use": "access", "role": "service_role", "app_user_id": "33333333-3333-4333-8333-333333333333"}');
select throws_ok($$ select auth.check_request() $$, 'PT401', 'invalid token', 'a token asking for service_role is refused');
select pg_temp.claims('{"token_use": "access", "app_user_id": "33333333-3333-4333-8333-333333333333"}');
select throws_ok($$ select auth.check_request() $$, 'PT401', 'invalid token', 'an access token without role is refused');
select pg_temp.claims('{"token_use": "access", "role": "anon", "app_user_id": "33333333-3333-4333-8333-333333333333"}');
select throws_ok($$ select auth.check_request() $$, 'PT401', 'invalid token', 'an access token asking for anon is refused');
select pg_temp.claims('{"token_use": "access", "role": "authenticated"}');
select throws_ok($$ select auth.check_request() $$, 'PT401', 'invalid token', 'an access token without app_user_id is refused');
select pg_temp.claims('{"token_use": "access", "role": "authenticated", "app_user_id": "not-a-uuid"}');
select throws_ok($$ select auth.check_request() $$, 'PT401', 'invalid token', 'a malformed app_user_id is refused');
select pg_temp.claims('{"sub": "11111111-1111-4111-8111-111111111111", "role": "authenticated"}');
select throws_ok($$ select auth.check_request() $$, 'PT401', 'invalid token', 'a token of another issuer shape (no token_use) is refused');

-- AWS13: the service credential of the Lambdas.
create function pg_temp.service(p_overrides jsonb default '{}', p_drop text[] default '{}')
returns jsonb language sql as $$
  select ('{"iss": "transport-service", "aud": "transport-postgrest", "role": "service_role", "token_use": "service", "sub": "dispatch-notifications", "iat": 1800000000, "exp": 1800000600, "jti": "j1"}'::jsonb
    || p_overrides) - p_drop
$$;
select pg_temp.claims(pg_temp.service());
select lives_ok($$ select auth.check_request() $$, 'a service token of the Lambdas passes');
select pg_temp.claims(pg_temp.service('{"exp": 1800000900}'));
select lives_ok($$ select auth.check_request() $$, 'a service token living 15 minutes passes');
select pg_temp.claims(pg_temp.service('{"aud": "authenticated"}'));
select throws_ok($$ select auth.check_request() $$, 'PT401', 'invalid token', 'a service token for another audience is refused');
select pg_temp.claims(pg_temp.service('{"aud": ["transport-postgrest", "other"]}'));
select throws_ok($$ select auth.check_request() $$, 'PT401', 'invalid token', 'a service token with an audience list is refused');
select pg_temp.claims(pg_temp.service(p_drop => '{aud}'));
select throws_ok($$ select auth.check_request() $$, 'PT401', 'invalid token', 'a service token without audience is refused');
select pg_temp.claims(pg_temp.service('{"iss": "https://cognito-idp.us-east-1.amazonaws.com/us-east-1_X"}'));
select throws_ok($$ select auth.check_request() $$, 'PT401', 'invalid token', 'a service_role token of another issuer is refused');
select pg_temp.claims(pg_temp.service('{"token_use": "access"}'));
select throws_ok($$ select auth.check_request() $$, 'PT401', 'invalid token', 'a service token with token_use access is refused');
select pg_temp.claims(pg_temp.service('{"role": "authenticated", "app_user_id": "33333333-3333-4333-8333-333333333333"}'));
select throws_ok($$ select auth.check_request() $$, 'PT401', 'invalid token', 'the service issuer can never mint a user token');
select pg_temp.claims(pg_temp.service('{"token_use": "service", "role": "authenticated", "iss": "x", "app_user_id": "33333333-3333-4333-8333-333333333333"}'));
select throws_ok($$ select auth.check_request() $$, 'PT401', 'invalid token', 'token_use service never acts as a user');
select pg_temp.claims(pg_temp.service('{"app_user_id": "33333333-3333-4333-8333-333333333333"}'));
select throws_ok($$ select auth.check_request() $$, 'PT401', 'invalid token', 'a service token carrying a user is refused');
select pg_temp.claims(pg_temp.service('{"exp": 1800000901}'));
select throws_ok($$ select auth.check_request() $$, 'PT401', 'invalid token', 'a service token living more than 15 minutes is refused');
select pg_temp.claims(pg_temp.service(p_drop => '{iat}'));
select throws_ok($$ select auth.check_request() $$, 'PT401', 'invalid token', 'a service token without iat is refused');

-- anon and authenticated can never become service_role in the database.
select ok(not pg_has_role('anon', 'service_role', 'member')
  and not pg_has_role('authenticated', 'service_role', 'member'),
  'anon and authenticated are not members of service_role');
select ok(not exists (
    select 1 from pg_proc p
    where p.pronamespace in ('public'::regnamespace, 'auth'::regnamespace)
      and (p.proname ilike '%service_token%' or p.proname ilike '%signing_key%')
  ), 'no function exposes a service token or a signing key');

-- Who may call it.
select ok(has_function_privilege('anon', 'auth.check_request()', 'execute')
  and has_function_privilege('authenticated', 'auth.check_request()', 'execute')
  and has_function_privilege('service_role', 'auth.check_request()', 'execute'),
  'the API roles run it (PostgREST calls it as the request role)');
select ok(not (select prosecdef from pg_proc where oid = 'auth.check_request()'::regprocedure),
  'it is not security definer');

select * from finish();
rollback;
