-- Compatibility layer (AWS5, docs/plan-aws.md §3.1): `net.http_post`.
--
-- On Supabase, pg_net sends HTTP requests from SQL (the cron functions call
-- the Edge Functions with it). Neither CI nor Aurora has pg_net. This
-- function keeps the same signature and:
--
--   * on Aurora/RDS, when the extension aws_lambda is installed (01) and a
--     target function is configured in net.lambda_target, invokes that Lambda
--     asynchronously ('Event') with { url, body, headers, timeoutMilliseconds }.
--     The Lambda that turns it into the HTTP call is AWS9's;
--   * otherwise (CI, or AWS before AWS9) does nothing.
--
-- It always returns a new request id, like pg_net. Nothing about the request
-- is stored: the headers carry shared secrets.
--
-- The migration 20261017090000_notification_dispatch also runs
-- `create extension if not exists pg_net`; migrate.sh skips that one
-- statement (rewrites/), since this schema stands in for the extension.

create schema if not exists net;
revoke all on schema net from public;

create sequence if not exists net.request_id_seq;

-- At most one row: the ARN of the Lambda that performs the requests (AWS9).
create table if not exists net.lambda_target (
  id boolean primary key default true check (id),
  function_arn text not null check (function_arn ~ '^arn:aws:lambda:[a-z0-9-]+:[0-9]{12}:function:[A-Za-z0-9_-]+(:[A-Za-z0-9_$-]+)?$'),
  region text not null check (region ~ '^[a-z]{2}(-[a-z]+)+-[0-9]$')
);
revoke all on net.lambda_target from public, anon, authenticated, service_role;

create or replace function net.http_post(
  url text,
  body jsonb default '{}'::jsonb,
  params jsonb default '{}'::jsonb,
  headers jsonb default '{"Content-Type": "application/json"}'::jsonb,
  timeout_milliseconds integer default 5000
)
returns bigint
language plpgsql
set search_path = ''
as $$
declare
  v_id bigint := nextval('net.request_id_seq');
  v_target net.lambda_target;
begin
  if url is null or url !~ '^https?://' then
    raise exception 'net.http_post: url must be http(s)' using errcode = '22023';
  end if;
  select * into v_target from net.lambda_target t where t.id;
  if v_target.function_arn is not null
     and exists (select 1 from pg_catalog.pg_extension where extname = 'aws_lambda') then
    -- Dynamic so this file also loads where aws_lambda does not exist (CI).
    execute 'select 1 from aws_lambda.invoke(aws_commons.create_lambda_function_arn($1, $2), $3::json, ''Event'')'
      using v_target.function_arn, v_target.region,
        pg_catalog.jsonb_build_object(
          'requestId', v_id,
          'url', url,
          'body', body,
          'params', params,
          'headers', headers,
          'timeoutMilliseconds', timeout_milliseconds
        )::text;
  end if;
  return v_id;
end;
$$;

-- As on Supabase, only the owner (and the security definer functions it owns)
-- may send requests.
revoke all on function net.http_post(text, jsonb, jsonb, jsonb, integer) from public, anon, authenticated, service_role;
