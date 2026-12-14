-- Compatibility layer (AWS8): the check PostgREST runs before every request.
--
-- PostgREST on AWS (infra/src/stacks/api-stack.ts) verifies the signature and
-- the expiry of the token against the JWKS of the Cognito user pool, and then
-- switches to the role in its `role` claim. That pool signs two kinds of
-- token with the same keys: the access token (what the apps send) and the ID
-- token (who the user is, for the apps only). PostgREST cannot tell them
-- apart by itself, so `db-pre-request` points here and every request with a
-- token must carry an access token of this platform:
--
--   - `token_use` = `access`: an ID token (no `role`, so PostgREST would run
--     it as anon, with an app_user_id auth.uid() would still read) is
--     refused;
--   - `role` = `authenticated`: the pre token trigger (AWS7) never puts
--     another role in a token. authenticator may become service_role, so a
--     token that asked for it is refused here instead of trusted (service_role
--     may run this function so that it refuses with the same 401);
--   - `app_user_id` is a uuid: auth.uid() never runs without a user.
--
-- A request without a token runs as anon, as on Supabase. Any refusal is an
-- HTTP 401 (SQLSTATE PT401) and says nothing about which rule failed.
--
-- The function only reads the request's own claims. It is not security
-- definer: it runs as the role of the request, which needs only execute.

create or replace function auth.check_request()
returns void
language plpgsql
stable
set search_path = ''
as $$
declare
  v_claims jsonb := auth.jwt();
begin
  -- No token: PostgREST sets no claims, or only the anon role.
  if v_claims is null or v_claims = '{}'::jsonb or v_claims = '{"role": "anon"}'::jsonb then
    return;
  end if;

  if v_claims ->> 'token_use' is distinct from 'access'
    or v_claims ->> 'role' is distinct from 'authenticated'
    or coalesce(v_claims ->> 'app_user_id', '') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
  then
    raise exception 'invalid token' using errcode = 'PT401';
  end if;
end;
$$;

revoke all on function auth.check_request() from public;
grant execute on function auth.check_request() to anon, authenticated, service_role;
