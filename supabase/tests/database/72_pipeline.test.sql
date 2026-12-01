-- P1 · Solicitudes de cambio: only active pipeline clients submit and read
-- their own requests; statuses change through pipeline_transition only, and
-- only the service role may call it.
begin;
create extension if not exists pgtap with schema extensions;

select plan(31);

create schema tests;
grant usage on schema tests to anon, authenticated;

create function tests.new_user(p_id uuid)
returns void
language sql
as $$
  insert into auth.users (id, aud, role, email, email_confirmed_at, raw_user_meta_data, created_at, updated_at)
  values (p_id, 'authenticated', 'authenticated', p_id::text || '@pipeline.test', now(),
          jsonb_build_object('role', 'shipper', 'phone', '+525500000000', 'full_name', 'Prueba'), now(), now());
$$;

create function tests.login(p_id uuid)
returns void
language sql
as $$
  select set_config('request.jwt.claims', jsonb_build_object('sub', p_id, 'role', 'authenticated', 'aal', 'aal1')::text, true);
$$;

-- a: active client · b: another active client · c: not a client · d: inactive client
select tests.new_user('00000000-0000-0000-0000-0000000000a1');
select tests.new_user('00000000-0000-0000-0000-0000000000b1');
select tests.new_user('00000000-0000-0000-0000-0000000000c1');
select tests.new_user('00000000-0000-0000-0000-0000000000d1');
insert into public.pipeline_clients (user_id, name, email, is_active) values
  ('00000000-0000-0000-0000-0000000000a1', 'A', 'a@pipeline.test', true),
  ('00000000-0000-0000-0000-0000000000b1', 'B', 'b@pipeline.test', true),
  ('00000000-0000-0000-0000-0000000000d1', 'D', 'd@pipeline.test', false);

select ok(
  (select bool_and(relrowsecurity) from pg_class
   where oid in ('public.pipeline_clients'::regclass, 'public.pipeline_requests'::regclass, 'public.pipeline_steps'::regclass)),
  'RLS is enabled on every pipeline table'
);

-- ---------------------------------------------------------------------------
-- Client A submits a request
-- ---------------------------------------------------------------------------
set local role authenticated;
select tests.login('00000000-0000-0000-0000-0000000000a1');

select ok(public.is_pipeline_client(), 'an active client is a pipeline client');

select lives_ok(
  $$ insert into public.pipeline_requests (submitted_by, description, priority)
     values ('00000000-0000-0000-0000-0000000000a1', 'Cambiar el color del botón', 'high') $$,
  'an active client submits a request'
);

select throws_ok(
  $$ insert into public.pipeline_requests (submitted_by, description, status)
     values ('00000000-0000-0000-0000-0000000000a1', 'Saltarse la revisión', 'approved') $$,
  '42501', null,
  'a client cannot insert a request past pending'
);

select throws_ok(
  $$ insert into public.pipeline_requests (submitted_by, description, pr_url)
     values ('00000000-0000-0000-0000-0000000000a1', 'Con PR inventado', 'https://example.com') $$,
  '42501', null,
  'a client cannot fill in pipeline fields'
);

select throws_ok(
  $$ insert into public.pipeline_requests (submitted_by, description)
     values ('00000000-0000-0000-0000-0000000000b1', 'En nombre de otro cliente') $$,
  '42501', null,
  'a client cannot submit on behalf of someone else'
);

select throws_ok(
  $$ insert into public.pipeline_requests (submitted_by, description)
     values ('00000000-0000-0000-0000-0000000000a1', 'corto') $$,
  '23514', null,
  'the description needs at least 10 characters'
);

select is((select count(*)::int from public.pipeline_requests), 1, 'a client reads their own request');

select throws_ok(
  $$ update public.pipeline_requests set status = 'merged' where submitted_by = '00000000-0000-0000-0000-0000000000a1' $$,
  '42501', null,
  'a client cannot update a request directly'
);

select throws_ok(
  $$ select public.pipeline_transition(gen_random_uuid(), 'planning', 'planner', 'start') $$,
  '42501', null,
  'a client cannot call pipeline_transition'
);

select throws_ok(
  $$ insert into public.pipeline_clients (user_id, name, email)
     values ('00000000-0000-0000-0000-0000000000a1', 'Otra vez', 'x@pipeline.test') $$,
  '42501', null,
  'nobody adds themselves to pipeline_clients'
);

select is((select count(*)::int from public.pipeline_clients), 1, 'a client reads only their own client row');

select throws_ok(
  $$ update public.pipeline_clients set is_active = true $$,
  '42501', null,
  'a client cannot update pipeline_clients'
);
select throws_ok(
  $$ delete from public.pipeline_clients $$,
  '42501', null,
  'a client cannot delete from pipeline_clients'
);
select throws_ok(
  $$ delete from public.pipeline_requests $$,
  '42501', null,
  'a client cannot delete requests'
);
select throws_ok(
  $$ insert into public.pipeline_steps (request_id, agent, action)
     select id, 'planner', 'fake' from public.pipeline_requests $$,
  '42501', null,
  'a client cannot write steps'
);

-- ---------------------------------------------------------------------------
-- Others
-- ---------------------------------------------------------------------------
select tests.login('00000000-0000-0000-0000-0000000000b1');
select is((select count(*)::int from public.pipeline_requests), 0, 'another client does not read it');

select tests.login('00000000-0000-0000-0000-0000000000c1');
select ok(not public.is_pipeline_client(), 'a regular user is not a pipeline client');
select throws_ok(
  $$ insert into public.pipeline_requests (submitted_by, description)
     values ('00000000-0000-0000-0000-0000000000c1', 'No soy cliente del pipeline') $$,
  '42501', null,
  'a regular user cannot submit requests'
);

select tests.login('00000000-0000-0000-0000-0000000000d1');
select throws_ok(
  $$ insert into public.pipeline_requests (submitted_by, description)
     values ('00000000-0000-0000-0000-0000000000d1', 'Cliente desactivado') $$,
  '42501', null,
  'an inactive client cannot submit requests'
);

reset role;
set local role anon;
select throws_ok(
  $$ select count(*) from public.pipeline_requests $$,
  '42501', null,
  'anon has no access to requests'
);

-- ---------------------------------------------------------------------------
-- The pipeline (service role) moves the request
-- ---------------------------------------------------------------------------
reset role;
set local role service_role;

-- The SQL role alone is not enough: the JWT role claim must be service_role.
select throws_ok(
  $$ select public.pipeline_transition((select id from public.pipeline_requests), 'planning', 'planner', 'x') $$,
  '42501', null,
  'pipeline_transition refuses a user JWT even under the service_role SQL role'
);
select set_config('request.jwt.claims', '{"role": "service_role"}', true);

select is(
  public.pipeline_transition((select id from public.pipeline_requests), 'planning', 'planner', 'Plan iniciado') ->> 'status',
  'planning',
  'the service role transitions pending -> planning'
);

select throws_ok(
  $$ select public.pipeline_transition((select id from public.pipeline_requests), 'merged', 'coder', 'skip') $$,
  'P0001', null,
  'an invalid transition is refused'
);

select throws_ok(
  $$ select public.pipeline_transition('00000000-0000-0000-0000-00000000ffff', 'planning', 'planner', 'x') $$,
  'P0002', null,
  'an unknown request is refused'
);

reset role;
set local role authenticated;
select tests.login('00000000-0000-0000-0000-0000000000a1');
select is((select count(*)::int from public.pipeline_steps), 1, 'the client reads the steps of their request');

select throws_ok(
  $$ update public.pipeline_steps set detail = 'x' $$,
  '42501', null,
  'a client cannot update steps'
);
select throws_ok(
  $$ delete from public.pipeline_steps $$,
  '42501', null,
  'a client cannot delete steps'
);

select tests.login('00000000-0000-0000-0000-0000000000b1');
select is((select count(*)::int from public.pipeline_steps), 0, 'another client does not read those steps');

-- A deactivated client keeps no access to their own requests or steps.
reset role;
update public.pipeline_clients set is_active = false where user_id = '00000000-0000-0000-0000-0000000000a1';
set local role authenticated;
select tests.login('00000000-0000-0000-0000-0000000000a1');
select is((select count(*)::int from public.pipeline_requests), 0, 'a deactivated client no longer reads their requests');
select is((select count(*)::int from public.pipeline_steps), 0, 'a deactivated client no longer reads their steps');

select * from finish();
rollback;
