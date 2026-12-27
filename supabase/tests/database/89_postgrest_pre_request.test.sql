-- auth.check_request() (infra/postgres/compat/07_postgrest.sql, AWS8): the
-- db-pre-request of PostgREST on AWS. It lives in the AWS compatibility
-- layer only (Supabase owns its auth schema), so on the Supabase stack every
-- assertion is skipped; infra/postgres/test.sh runs this suite on the AWS
-- layer, where they all run. The full claim matrix is in
-- infra/postgres/tests/postgrest.test.sql; this file covers the roles.
begin;
create extension if not exists pgtap with schema extensions;

select plan(9);

create function pg_temp.pre_request_checks() returns setof text
language plpgsql as $fn$
declare
  v_access constant text := '{"sub": "22222222-2222-4222-8222-222222222222", "token_use": "access", "role": "authenticated", "app_user_id": "33333333-3333-4333-8333-333333333333"}';
  v_id constant text := '{"sub": "22222222-2222-4222-8222-222222222222", "token_use": "id", "app_user_id": "33333333-3333-4333-8333-333333333333"}';
  v_service constant text := '{"token_use": "access", "role": "service_role", "app_user_id": "33333333-3333-4333-8333-333333333333"}';
begin
  if to_regprocedure('auth.check_request()') is null then
    return next skip('auth.check_request() exists only on AWS (compat/07_postgrest.sql)', 9);
    return;
  end if;

  -- anon: a request without a token, and an ID token sent as anon.
  set local role anon;
  perform set_config('request.jwt.claims', '', true);
  return next lives_ok($$ select auth.check_request() $$, 'anon without a token passes');
  perform set_config('request.jwt.claims', v_id, true);
  return next throws_ok($$ select auth.check_request() $$, 'PT401', 'invalid token',
    'anon with an ID token is refused');
  reset role;

  -- authenticated: the access token passes, anything else is refused.
  set local role authenticated;
  perform set_config('request.jwt.claims', v_access, true);
  return next lives_ok($$ select auth.check_request() $$, 'authenticated with an access token passes');
  perform set_config('request.jwt.claims', v_id, true);
  return next throws_ok($$ select auth.check_request() $$, 'PT401', 'invalid token',
    'authenticated with an ID token is refused');
  reset role;

  -- service_role: a token never makes a request service_role.
  set local role service_role;
  perform set_config('request.jwt.claims', v_service, true);
  return next throws_ok($$ select auth.check_request() $$, 'PT401', 'invalid token',
    'a token asking for service_role is refused');
  reset role;

  -- Who may run it, and how.
  return next ok(has_function_privilege('anon', 'auth.check_request()', 'execute'),
    'anon runs it');
  return next ok(has_function_privilege('authenticated', 'auth.check_request()', 'execute'),
    'authenticated runs it');
  return next ok(not has_function_privilege('public', 'auth.check_request()', 'execute'),
    'public does not');
  return next ok(not (select prosecdef from pg_proc where oid = 'auth.check_request()'::regprocedure),
    'it is not security definer');
end;
$fn$;

select * from pg_temp.pre_request_checks();

select * from finish();
rollback;
