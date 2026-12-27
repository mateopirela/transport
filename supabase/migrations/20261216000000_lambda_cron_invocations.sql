-- AWS9 (docs/plan-aws.md §3 and §8): on Aurora, pg_cron calls the Lambda
-- functions with the aws_lambda extension instead of pg_net + Vault.
--
-- Two cron functions call Edge Functions: invoke_notification_dispatcher
-- (every minute) and invoke_sat_list_imports (once a day). On Supabase they
-- read the URL and the shared secret from Vault and post with pg_net; that
-- path does not change. On Aurora there is no Vault (infra/postgres/compat/
-- 04_vault.sql keeps it empty) and no pg_net, so each one now first asks
-- invoke_function_lambda, which:
--
--   * returns false where aws_lambda does not exist (Supabase, CI), and the
--     function goes on exactly as before;
--   * on Aurora invokes `transport-cron-<name>` asynchronously ('Event'),
--     with `{ "body": … }` as its event (infra/functions/edge/runtime.ts).
--     No secret travels: IAM is the credential (the cluster's role may
--     invoke only transport-cron-*, infra/src/stacks/database-stack.ts),
--     and the function adds the shared secret its handler checks.
--
-- The function names are fixed and live in infra/functions/edge/catalog.ts;
-- only those two may be invoked from here.

create or replace function public.invoke_function_lambda(p_function text, p_body jsonb)
returns boolean
language plpgsql
set search_path = ''
as $$
begin
  if p_function is null or p_function not in ('dispatch-notifications', 'import-sat-lists') then
    raise exception 'invoke_function_lambda: unknown function %', p_function using errcode = '22023';
  end if;
  if p_body is null or jsonb_typeof(p_body) <> 'object' then
    raise exception 'invoke_function_lambda: the body must be a JSON object' using errcode = '22023';
  end if;
  -- aws_lambda exists only on Aurora and RDS. The check reads the catalog so
  -- this function also compiles and runs where it does not (Supabase, CI).
  if not exists (
    select 1 from pg_catalog.pg_proc p join pg_catalog.pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'aws_lambda' and p.proname = 'invoke'
  ) then
    return false;
  end if;
  -- Dynamic for the same reason. Same Region as the cluster (no region).
  execute 'select 1 from aws_lambda.invoke(aws_commons.create_lambda_function_arn($1), $2::json, ''Event'')'
    using 'transport-cron-' || p_function, pg_catalog.jsonb_build_object('body', p_body)::text;
  return true;
end;
$$;

-- Only the cron functions (security definer, owned by postgres) call it.
revoke all on function public.invoke_function_lambda(text, jsonb) from public, anon, authenticated, service_role;

create or replace function public.invoke_notification_dispatcher()
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_url text;
  v_secret text;
  v_pending boolean;
begin
  v_pending := exists (
    select 1 from public.notifications n
    where n.dispatched_at is null and (n.dispatch_retry_at is null or n.dispatch_retry_at <= now())
  );
  -- Aurora (AWS9): the Lambda. 0 stands for "invoked": there is no pg_net
  -- request id.
  if v_pending and public.invoke_function_lambda('dispatch-notifications', '{}'::jsonb) then
    return 0;
  end if;

  -- Supabase: unchanged (20261017090000_notification_dispatch).
  select s.decrypted_secret into v_url from vault.decrypted_secrets s where s.name = 'notifications_dispatch_url';
  select s.decrypted_secret into v_secret from vault.decrypted_secrets s where s.name = 'notifications_dispatch_secret';
  if coalesce(v_url, '') = '' or coalesce(v_secret, '') = '' then
    return null;
  end if;
  if not v_pending then
    return null;
  end if;
  return net.http_post(
    url := v_url,
    body := '{}'::jsonb,
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-dispatch-secret', v_secret),
    timeout_milliseconds := 60000
  );
end;
$$;

revoke all on function public.invoke_notification_dispatcher() from public, anon, authenticated, service_role;

create or replace function public.invoke_sat_list_imports()
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_url text;
  v_secret text;
  v_list text;
  v_calls integer := 0;
begin
  -- Aurora (AWS9): one Lambda invocation per list.
  foreach v_list in array array['69b', 'not_located'] loop
    exit when not public.invoke_function_lambda('import-sat-lists', jsonb_build_object('list', v_list));
    v_calls := v_calls + 1;
  end loop;
  if v_calls > 0 then
    return v_calls;
  end if;

  -- Supabase: unchanged (20261210000000_identity_base).
  select s.decrypted_secret into v_url from vault.decrypted_secrets s where s.name = 'notifications_dispatch_url';
  select s.decrypted_secret into v_secret from vault.decrypted_secrets s where s.name = 'notifications_dispatch_secret';
  if coalesce(v_secret, '') = '' or coalesce(v_url, '') !~ '/dispatch-notifications/?$' then
    return 0;
  end if;
  v_url := regexp_replace(v_url, '/dispatch-notifications/?$', '/import-sat-lists');
  foreach v_list in array array['69b', 'not_located'] loop
    perform net.http_post(
      url := v_url,
      body := jsonb_build_object('list', v_list),
      headers := jsonb_build_object('Content-Type', 'application/json', 'x-dispatch-secret', v_secret),
      timeout_milliseconds := 120000
    );
    v_calls := v_calls + 1;
  end loop;
  return v_calls;
end;
$$;

revoke all on function public.invoke_sat_list_imports() from public, anon, authenticated, service_role;
