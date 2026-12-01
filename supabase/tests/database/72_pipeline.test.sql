-- P1/P2 · Solicitudes de cambio: every signed-in account submits and reads
-- its own requests (no pipeline_clients row needed) and nobody else's;
-- statuses change through pipeline_transition only, and only the service
-- role may call it.
begin;
create extension if not exists pgtap with schema extensions;

select plan(26);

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

-- a: a regular account · b: another account, listed as a pipeline client
select tests.new_user('00000000-0000-0000-0000-0000000000a1');
select tests.new_user('00000000-0000-0000-0000-0000000000b1');
insert into public.pipeline_clients (user_id, name, email) values
  ('00000000-0000-0000-0000-0000000000b1', 'B', 'b@pipeline.test');

select ok(
  (select bool_and(relrowsecurity) from pg_class
   where oid in ('public.pipeline_clients'::regclass, 'public.pipeline_requests'::regclass, 'public.pipeline_steps'::regclass)),
  'RLS is enabled on every pipeline table'
);

-- ---------------------------------------------------------------------------
-- A (not in pipeline_clients) submits a request
-- ---------------------------------------------------------------------------
set local role authenticated;
select tests.login('00000000-0000-0000-0000-0000000000a1');

select lives_ok(
  $$ insert into public.pipeline_requests (submitted_by, description, priority)
     values ('00000000-0000-0000-0000-0000000000a1', 'Cambiar el color del botón', 'high') $$,
  'any signed-in account submits a request'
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

select is((select count(*)::int from public.pipeline_clients), 0, 'an account does not read others'' client rows');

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

select is((select count(*)::int from public.pipeline_clients), 1, 'a listed client reads their own client row');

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

select * from finish();
rollback;
