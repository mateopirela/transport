-- P5 · Agentes como jobs: pipeline_job_results is for the agents only (service
-- role), and an account files at most 10 change requests per hour.
begin;
create extension if not exists pgtap with schema extensions;

select plan(10);

create schema tests;
grant usage on schema tests to anon, authenticated;

create function tests.new_user(p_id uuid)
returns void
language sql
as $$
  insert into auth.users (id, aud, role, email, email_confirmed_at, raw_user_meta_data, created_at, updated_at)
  values (p_id, 'authenticated', 'authenticated', p_id::text || '@pipeline-jobs.test', now(),
          jsonb_build_object('role', 'shipper', 'phone', '+525500000000', 'full_name', 'Prueba'), now(), now());
$$;

create function tests.login(p_id uuid)
returns void
language sql
as $$
  select set_config('request.jwt.claims', jsonb_build_object('sub', p_id, 'role', 'authenticated', 'aal', 'aal1')::text, true);
$$;

select tests.new_user('00000000-0000-0000-0000-0000000005a1');
select tests.new_user('00000000-0000-0000-0000-0000000005b1');
insert into public.pipeline_requests (id, submitted_by, description) values
  ('00000000-0000-0000-0000-00000000c501', '00000000-0000-0000-0000-0000000005a1', 'Una solicitud de prueba');
insert into public.pipeline_job_results (result_key, request_id, agent, response) values
  ('00000000-0000-0000-0000-00000000d501', '00000000-0000-0000-0000-00000000c501', 'planner', '{"success": true}');

-- ---------------------------------------------------------------------------
-- pipeline_job_results
-- ---------------------------------------------------------------------------
select ok(
  (select relrowsecurity from pg_class where oid = 'public.pipeline_job_results'::regclass),
  'RLS is enabled on pipeline_job_results'
);
select ok(
  not has_table_privilege('authenticated', 'public.pipeline_job_results', 'select, insert, update, delete')
  and not has_table_privilege('anon', 'public.pipeline_job_results', 'select, insert, update, delete'),
  'the API roles have no privilege on pipeline_job_results'
);
select ok(
  has_table_privilege('service_role', 'public.pipeline_job_results', 'select, insert, update'),
  'the agents (service role) read and write job results'
);

set local role authenticated;
select tests.login('00000000-0000-0000-0000-0000000005a1');
select throws_ok(
  $$ select * from public.pipeline_job_results $$,
  '42501', null,
  'not even the requester reads the agents'' job results'
);

-- ---------------------------------------------------------------------------
-- Rate limit: create_pipeline_request
-- ---------------------------------------------------------------------------
reset role;
select is(
  (select format('%s:%s/%s', p.scope, p.max_hits, p.window_seconds)
   from public.rate_limit_policy('create_pipeline_request') p),
  'rpc:10/3600',
  'change requests: 10 per account and hour (docs/seguridad.md)'
);
-- Start the bucket from zero in a window the real clock cannot leave during the test.
delete from public.rate_limit_counters where bucket = 'create_pipeline_request';

set local role authenticated;
select tests.login('00000000-0000-0000-0000-0000000005a1');
select lives_ok(
  $$ insert into public.pipeline_requests (submitted_by, description)
     select '00000000-0000-0000-0000-0000000005a1', 'Solicitud número ' || g from generate_series(1, 10) g $$,
  'an account files ten change requests within the hour'
);
select throws_ok(
  $$ insert into public.pipeline_requests (submitted_by, description)
     values ('00000000-0000-0000-0000-0000000005a1', 'La solicitud once') $$,
  'PT429', 'rate limit exceeded',
  'the eleventh within the hour is refused'
);

select tests.login('00000000-0000-0000-0000-0000000005b1');
select lives_ok(
  $$ insert into public.pipeline_requests (submitted_by, description)
     values ('00000000-0000-0000-0000-0000000005b1', 'Otra cuenta, su propio límite') $$,
  'the limit is per account'
);

reset role;
select lives_ok(
  $$ insert into public.pipeline_requests (submitted_by, description)
     values ('00000000-0000-0000-0000-0000000005a1', 'Escrita por el servicio, sin usuario') $$,
  'inserts without a user (service role, seed) are not limited'
);
select is(
  (select count(*)::int from public.pipeline_requests
   where submitted_by = '00000000-0000-0000-0000-0000000005a1'),
  12,
  'the refused request left no row (the fixture, ten within the limit and the service insert)'
);

select * from finish();
rollback;
