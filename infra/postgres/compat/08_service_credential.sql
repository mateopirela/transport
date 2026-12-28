-- Compatibility layer (AWS13): the service credential in auth.check_request().
--
-- Replaces the function of 07_postgrest.sql (compat files are append-only:
-- migrate.sh refuses one that changed after it ran). Everything 07 refuses
-- is still refused, and it adds the service tokens of the Lambdas: they sign
-- short tokens with a KMS key whose public key PostgREST trusts next to
-- Cognito's (infra/functions/service-token/token.ts). Such a token runs as
-- service_role only if it is exactly what they mint:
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
-- ask for service_role and a service token can never act as a user. Any
-- refusal is an HTTP 401 (SQLSTATE PT401). Not security definer.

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
