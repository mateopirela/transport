-- auth.check_request() (compat/07_postgrest.sql, AWS8): the db-pre-request
-- of PostgREST on AWS. Only access tokens of the platform get through.
begin;
create extension if not exists pgtap with schema extensions;

select plan(13);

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

-- Who may call it.
select ok(has_function_privilege('anon', 'auth.check_request()', 'execute')
  and has_function_privilege('authenticated', 'auth.check_request()', 'execute')
  and has_function_privilege('service_role', 'auth.check_request()', 'execute'),
  'the API roles run it (PostgREST calls it as the request role)');
select ok(not (select prosecdef from pg_proc where oid = 'auth.check_request()'::regprocedure),
  'it is not security definer');

select * from finish();
rollback;
