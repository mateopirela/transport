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
-- AWS13 adds the service credential: the Lambdas sign short tokens with a
-- KMS key whose public key PostgREST trusts next to Cognito's
-- (infra/functions/service-token/token.ts). Such a token runs as service_role
-- only if it is exactly what they mint:
--
--   - `iss` = `transport-service`, `aud` = `transport-postgrest` (PostgREST
--     checks `aud` only when the claim is there: here it is mandatory),
--     `token_use` = `service`, `role` = `service_role`;
--   - no `app_user_id` (a service token is nobody);
--   - `exp` - `iat` of 15 minutes at most (they live 10), so a copied token
--     dies soon even if it was minted with a long expiry.
--
-- Any token with one of those marks (the issuer, token_use `service` or the
-- service_role) and not all of them is refused, so a Cognito token can never
-- ask for service_role and a service token can never act as a user.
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

  -- AWS13: the service credential.
  if v_claims ->> 'role' = 'service_role'
    or v_claims ->> 'iss' = 'transport-service'
    or v_claims ->> 'token_use' = 'service'
  then
    if v_claims ->> 'role' is distinct from 'service_role'
      or v_claims ->> 'iss' is distinct from 'transport-service'
      or jsonb_typeof(v_claims -> 'aud') is distinct from 'string'
      or v_claims ->> 'aud' is distinct from 'transport-postgrest'
      or v_claims ->> 'token_use' is distinct from 'service'
      or v_claims ? 'app_user_id'
      or jsonb_typeof(v_claims -> 'iat') is distinct from 'number'
      or jsonb_typeof(v_claims -> 'exp') is distinct from 'number'
      or (v_claims ->> 'exp')::numeric - (v_claims ->> 'iat')::numeric not between 1 and 900
    then
      raise exception 'invalid token' using errcode = 'PT401';
    end if;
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
