-- AWS9 · pg_cron and Lambda: invoke_function_lambda does nothing where
-- aws_lambda does not exist (Supabase, CI), invokes only the two cron
-- functions on Aurora (here a stand-in of the extension records the calls),
-- carries no secret, and nobody but the cron functions may call it.
begin;
create extension if not exists pgtap with schema extensions;

select plan(17);

create function pg_temp.new_user(p_id uuid)
returns void
language sql
as $$
  insert into auth.users (id, aud, role, email, raw_user_meta_data, created_at, updated_at)
  values (p_id, 'authenticated', 'authenticated', p_id || '@aws9.test',
          jsonb_build_object('role', 'shipper', 'phone', '+525500000000'), now(), now());
$$;

-- No secrets in Vault, no pending notification: the state of a fresh base.
delete from vault.secrets where name in ('notifications_dispatch_url', 'notifications_dispatch_secret');
delete from public.notifications;

-- ---------------------------------------------------------------------------
-- Without aws_lambda (Supabase, CI): the old path, unchanged
-- ---------------------------------------------------------------------------
select is(
  public.invoke_function_lambda('dispatch-notifications', '{}'), false,
  'without aws_lambda nothing is invoked'
);
select is(public.invoke_notification_dispatcher(), null, 'the dispatcher still needs its Vault secrets');
select is(public.invoke_sat_list_imports(), 0, 'and so do the SAT list imports');

-- Only the two cron functions, with an object as body.
select throws_ok(
  $$ select public.invoke_function_lambda('recommendations', '{}') $$, '22023', null,
  'any other function is refused'
);
select throws_ok(
  $$ select public.invoke_function_lambda(null, '{}') $$, '22023', null, 'a missing name is refused'
);
select throws_ok(
  $$ select public.invoke_function_lambda('import-sat-lists', '[]') $$, '22023', null,
  'a body that is not an object is refused'
);

-- Nobody but pg_cron's functions (owned by postgres) may invoke.
select ok(
  not exists (
    select 1 from unnest(array['anon', 'authenticated', 'service_role']) r
    where has_function_privilege(r, 'public.invoke_function_lambda(text, jsonb)', 'execute')
  ),
  'no API role may invoke a Lambda'
);
select ok(
  not exists (
    select 1 from unnest(array['anon', 'authenticated', 'service_role']) r
    where has_function_privilege(r, 'public.invoke_sat_list_imports()', 'execute')
       or has_function_privilege(r, 'public.invoke_notification_dispatcher()', 'execute')
  ),
  'the cron functions are still only run by pg_cron'
);
select ok(
  not (select p.prosecdef from pg_proc p where p.oid = 'public.invoke_function_lambda(text, jsonb)'::regprocedure),
  'invoke_function_lambda does not run elevated by itself'
);

-- ---------------------------------------------------------------------------
-- With aws_lambda (Aurora): a stand-in of the extension that records calls
-- ---------------------------------------------------------------------------
create schema aws_commons;
create schema aws_lambda;
create type aws_commons._lambda_function_arn_1 as (function_name text, region text);
create function aws_commons.create_lambda_function_arn(function_name text, region text default null)
returns aws_commons._lambda_function_arn_1
language sql
as $$ select row(function_name, region)::aws_commons._lambda_function_arn_1 $$;
create table aws_lambda.calls (n serial, function_name text, region text, payload json, invocation_type text);
create function aws_lambda.invoke(
  function_name aws_commons._lambda_function_arn_1,
  payload json,
  invocation_type text default 'RequestResponse'
)
returns table (status_code integer)
language sql
as $$
  insert into aws_lambda.calls (function_name, region, payload, invocation_type)
  values ((function_name).function_name, (function_name).region, payload, invocation_type);
  select 202;
$$;

select is(
  public.invoke_notification_dispatcher(), null,
  'with nothing pending the dispatcher is not invoked'
);
select is((select count(*) from aws_lambda.calls), 0::bigint, 'and no call was made');

select pg_temp.new_user('a9900000-0000-4000-8000-000000000001');
insert into public.notifications (user_id, type, data)
values ('a9900000-0000-4000-8000-000000000001', 'offer_received', '{}');

select is(public.invoke_notification_dispatcher(), 0::bigint, 'a pending notification invokes the dispatcher');
select results_eq(
  $$ select function_name, region, payload::jsonb, invocation_type from aws_lambda.calls order by n $$,
  $$ values ('transport-cron-dispatch-notifications'::text, null::text, '{"body": {}}'::jsonb, 'Event'::text) $$,
  'asynchronously, by its fixed name, in the same Region, with an empty body'
);

delete from aws_lambda.calls;
select is(public.invoke_sat_list_imports(), 2, 'the SAT imports invoke one function per list');
select results_eq(
  $$ select function_name, payload::jsonb, invocation_type from aws_lambda.calls order by n $$,
  $$ values ('transport-cron-import-sat-lists'::text, '{"body": {"list": "69b"}}'::jsonb, 'Event'::text),
            ('transport-cron-import-sat-lists'::text, '{"body": {"list": "not_located"}}'::jsonb, 'Event'::text) $$,
  'each with its list'
);

-- No secret ever goes in the event: IAM is the credential.
select is_empty(
  $$ select 1 from aws_lambda.calls where payload::text ilike '%secret%' or payload::text ilike '%http%' $$,
  'the event carries neither a secret nor a URL'
);
select is(
  public.invoke_function_lambda('dispatch-notifications', '{}'), true,
  'with aws_lambda the helper reports the invocation'
);

select * from finish();
rollback;
