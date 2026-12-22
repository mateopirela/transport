-- L3 · Responsable por carga e historial de actividades (L-D1, L-D4):
--   * load_responsibles: read only by Logística (the principal, an employee with
--     loads.view or loads.assign, the admin); never by the client, the carrier
--     or an employee without those keys; no client write;
--   * assign_load_responsible: the principal or an employee with loads.assign;
--     only a brokered load; the person must be the principal or an active
--     employee; null clears; audited; not for other roles, without aal2, or a
--     deactivated employee;
--   * logistics_assignees: Logística only;
--   * logistics_employee_activity: the principal alone (not an employee with
--     every key, not the admin, not aal1); reads audit_log by actor, with the
--     category filter, the paging and no whole rows; audit_log stays closed;
--   * the actions of an employee are recorded by audit_admin_action.
begin;
create extension if not exists pgtap with schema extensions;

select plan(89);

create schema tests;
grant usage on schema tests to authenticated, anon;

create function tests.id(p_n integer)
returns uuid
language sql
immutable
as $$ select ('a9900000-0000-4000-8000-' || lpad(p_n::text, 12, '0'))::uuid $$;

create function tests.new_user(p_n integer, p_role text)
returns void
language sql
as $$
  insert into auth.users (id, aud, role, email, email_confirmed_at, raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
  values (tests.id(p_n), 'authenticated', 'authenticated', 'l1-' || p_n || '@l1.test', now(),
          case when p_role = 'operator' then '{"provisioned_by": "redeem-invitation"}'::jsonb end,
          jsonb_build_object('role', p_role, 'phone', '+525500000000', 'full_name', 'Prueba ' || p_n), now(), now());
$$;

-- Runs p_sql as user p_n (role authenticated) and returns its first value.
create function tests.run(p_n integer, p_sql text, p_aal text default 'aal2')
returns text
language plpgsql
as $$
declare
  v text;
begin
  perform set_config('request.jwt.claims',
    jsonb_build_object('sub', tests.id(p_n), 'role', 'authenticated', 'aal', p_aal)::text, true);
  execute 'set local role authenticated';
  execute p_sql into v;
  execute 'reset role';
  return v;
exception
  when others then
    execute 'reset role';
    raise;
end;
$$;

-- Runs p_sql with no session (role anon).
create function tests.run_anon(p_sql text)
returns text
language plpgsql
as $$
declare
  v text;
begin
  perform set_config('request.jwt.claims', jsonb_build_object('role', 'anon')::text, true);
  execute 'set local role anon';
  execute p_sql into v;
  execute 'reset role';
  return v;
exception
  when others then
    execute 'reset role';
    raise;
end;
$$;

-- Runs p_sql with the service role.
create function tests.run_service(p_sql text)
returns text
language plpgsql
as $$
declare
  v text;
begin
  perform set_config('request.jwt.claims', jsonb_build_object('role', 'service_role')::text, true);
  execute 'set local role service_role';
  execute p_sql into v;
  execute 'reset role';
  return v;
exception
  when others then
    execute 'reset role';
    raise;
end;
$$;

-- How many rows of p_sql user p_n sees.
create function tests.sees(p_n integer, p_sql text, p_aal text default 'aal2')
returns integer
language sql
as $$ select tests.run(p_n, format('select count(*) from (%s) x', p_sql), p_aal)::integer; $$;

-- Whether user p_n holds the permission, as the policies of later blocks ask it.
create function tests.has(p_n integer, p_perm text, p_aal text default 'aal2')
returns boolean
language sql
as $$ select tests.run(p_n, format('select public.has_logistics_permission(%L)', p_perm), p_aal)::boolean; $$;

create function tests.role_of(p_n integer)
returns text
language sql
as $$ select role::text from public.profiles where id = tests.id(p_n) $$;

-- Creates an invitation as the principal (user 1) and returns its token.
create function tests.invite(p_name text default null, p_hours integer default 168)
returns text
language sql
as $$
  select tests.run(1, format('select token from public.create_logistics_employee_invitation(%L, %s)', p_name, p_hours));
$$;

create function tests.accept(p_n integer, p_token text)
returns text
language sql
as $$ select tests.run(p_n, format('select public.accept_logistics_employee_invitation(%L)', p_token)); $$;

create table tests.vals (name text primary key, id uuid);
grant select, insert on tests.vals to authenticated;

create function tests.val(p_name text)
returns uuid
language sql
stable
as $$ select id from tests.vals where name = p_name $$;

-- Runs p_sql as user p_n and keeps the id it returns.
create function tests.keep(p_name text, p_n integer, p_sql text)
returns void
language sql
as $$ insert into tests.vals values (p_name, tests.run(p_n, p_sql)::uuid); $$;

create function tests.payload()
returns jsonb
language sql
stable
as $$
  select jsonb_build_object(
    'origin', jsonb_build_object('address', 'Av. Constitución 100', 'city', 'Monterrey', 'state', 'Nuevo León',
                                 'lat', 25.6866, 'lng', -100.3161),
    'destination', jsonb_build_object('address', 'Blvd. Venustiano Carranza 200', 'city', 'Saltillo',
                                      'state', 'Coahuila', 'lat', 25.4383, 'lng', -100.9737),
    'pickupWindow', jsonb_build_object('start', now() + interval '1 day', 'end', now() + interval '1 day 4 hours'),
    'deliveryWindow', jsonb_build_object('start', now() + interval '2 days', 'end', now() + interval '2 days 6 hours'),
    'cargoType', 'palletized', 'description', 'Tarimas L1', 'weightKg', 8000, 'unitType', 'dry_van',
    'specialRequirements', jsonb_build_array(), 'proposedPriceCents', 1150000
  );
$$;

grant execute on all functions in schema tests to authenticated, anon, service_role;
grant usage on schema tests to service_role;

-- ---------------------------------------------------------------------------
-- Fixtures: 1 P principal · 2 A employee with loads.assign · 3 B employee with
-- loads.view only · 4 C employee without permissions · 5 D deactivated
-- employee · 6 S client · 7 M carrier (Gerente) · 8 Z admin · 9 R second
-- employee with loads.assign and loads.quote
-- ---------------------------------------------------------------------------
select tests.new_user(n, r) from (values
  (1, 'shipper'), (2, 'logistics_employee'), (3, 'logistics_employee'), (4, 'logistics_employee'),
  (5, 'logistics_employee'), (6, 'shipper'), (7, 'manager'), (8, 'shipper'),
  (9, 'logistics_employee')) u (n, r);
update public.profiles set role = 'logistics', role_before_logistics = 'shipper' where id = tests.id(1);
update public.profiles set role = 'admin' where id = tests.id(8);
update public.profiles set full_name = 'Ana Empleada' where id = tests.id(2);

insert into public.companies (id, type, legal_name, rfc, status) values
  ('c9900000-0000-4000-8000-000000000006', 'shipper', 'Envíos L3 SA de CV', 'EWD050505GH5', 'approved'),
  ('c9900000-0000-4000-8000-000000000007', 'carrier', 'Fletes L3 SA de CV', 'FWD040404CD4', 'approved');
update public.profiles p set company_id = ('c9900000-0000-4000-8000-' || right(p.id::text, 12))::uuid
where p.id in (tests.id(6), tests.id(7));

insert into public.logistics_staff (user_id, invited_by) values
  (tests.id(2), tests.id(1)), (tests.id(3), tests.id(1)), (tests.id(4), tests.id(1)),
  (tests.id(5), tests.id(1)), (tests.id(9), tests.id(1));
insert into public.logistics_permissions (user_id, perm, granted_by) values
  (tests.id(2), 'loads.assign', tests.id(1)),
  (tests.id(3), 'loads.view', tests.id(1)),
  (tests.id(9), 'loads.assign', tests.id(1)), (tests.id(9), 'loads.quote', tests.id(1));
-- D was an employee with the key and is deactivated: no permission and inactive.
update public.logistics_staff set active = false, deactivated_at = now() where user_id = tests.id(5);

-- A brokered load and a plain one (not brokered), and the principal's quote on the first.
select tests.keep('bl', 6, 'select public.request_brokered_load(tests.payload(), null)');
select tests.keep('plain', 6, 'select public.create_load(tests.payload())');
select tests.run(1, 'select public.admin_quote_brokered_load(tests.val(''bl''), 1200000, 1080000)');

-- ---------------------------------------------------------------------------
-- assign_load_responsible: who may call it
-- ---------------------------------------------------------------------------
select is(
  (select count(*)::integer from public.load_responsibles), 0, 'nobody is in charge of anything at the start'
);
select lives_ok(
  $$ select tests.run(1, 'select public.assign_load_responsible(tests.val(''bl''), tests.id(2))') $$,
  'the principal assigns an active employee'
);
select is(
  (select responsible_id from public.load_responsibles where load_id = tests.val('bl')), tests.id(2),
  'the assignment is stored'
);
select is(
  (select assigned_by from public.load_responsibles where load_id = tests.val('bl')), tests.id(1),
  'with who assigned it'
);
select lives_ok(
  $$ select tests.run(2, 'select public.assign_load_responsible(tests.val(''bl''), tests.id(9))') $$,
  'an employee with loads.assign reassigns it'
);
select is(
  (select responsible_id from public.load_responsibles where load_id = tests.val('bl')), tests.id(9),
  'the new person is in charge'
);
select lives_ok(
  $$ select tests.run(2, 'select public.assign_load_responsible(tests.val(''bl''), tests.id(1))') $$,
  'an employee can also hand it to the principal'
);
select throws_ok(
  $$ select tests.run(3, 'select public.assign_load_responsible(tests.val(''bl''), tests.id(2))') $$,
  '42501', null, 'an employee with loads.view only cannot assign'
);
select throws_ok(
  $$ select tests.run(4, 'select public.assign_load_responsible(tests.val(''bl''), tests.id(2))') $$,
  '42501', null, 'an employee without permissions cannot assign'
);
select throws_ok(
  $$ select tests.run(5, 'select public.assign_load_responsible(tests.val(''bl''), tests.id(2))') $$,
  '42501', null, 'a deactivated employee cannot assign'
);
select throws_ok(
  $$ select tests.run(2, 'select public.assign_load_responsible(tests.val(''bl''), tests.id(2))', 'aal1') $$,
  '42501', null, 'an employee without the second factor cannot assign'
);
select throws_ok(
  $$ select tests.run(1, 'select public.assign_load_responsible(tests.val(''bl''), tests.id(2))', 'aal1') $$,
  '42501', null, 'nor can the principal without the second factor'
);
select throws_ok(
  $$ select tests.run(8, 'select public.assign_load_responsible(tests.val(''bl''), tests.id(2))') $$,
  '42501', null, 'the admin is not Logística: it cannot assign'
);
select throws_ok(
  $$ select tests.run(6, 'select public.assign_load_responsible(tests.val(''bl''), tests.id(2))') $$,
  '42501', null, 'the client of the load cannot assign'
);
select throws_ok(
  $$ select tests.run(7, 'select public.assign_load_responsible(tests.val(''bl''), tests.id(2))') $$,
  '42501', null, 'a carrier cannot assign'
);
select throws_ok(
  $$ select tests.run_anon('select public.assign_load_responsible(tests.val(''bl''), tests.id(2))') $$,
  '42501', null, 'nobody without a session can assign'
);
select is(
  (select responsible_id from public.load_responsibles where load_id = tests.val('bl')), tests.id(1),
  'none of the refused calls changed it'
);

-- ---------------------------------------------------------------------------
-- assign_load_responsible: what it accepts
-- ---------------------------------------------------------------------------
select throws_ok(
  $$ select tests.run(1, 'select public.assign_load_responsible(tests.val(''plain''), tests.id(2))') $$,
  'P0002', null, 'a load that is not brokered is not Logística''s: not found'
);
select throws_ok(
  $$ select tests.run(1, 'select public.assign_load_responsible(gen_random_uuid(), tests.id(2))') $$,
  'P0002', null, 'an unknown load: not found'
);
select throws_ok(
  $$ select tests.run(1, 'select public.assign_load_responsible(null, tests.id(2))') $$,
  'P0002', null, 'a null load: not found'
);
select throws_ok(
  $$ select tests.run(1, 'select public.assign_load_responsible(tests.val(''bl''), tests.id(5))') $$,
  '22023', null, 'a deactivated employee cannot be given a load'
);
select throws_ok(
  $$ select tests.run(1, 'select public.assign_load_responsible(tests.val(''bl''), tests.id(6))') $$,
  '22023', null, 'a client is not on the team'
);
select throws_ok(
  $$ select tests.run(1, 'select public.assign_load_responsible(tests.val(''bl''), tests.id(8))') $$,
  '22023', null, 'the admin is not on the team'
);
select throws_ok(
  $$ select tests.run(1, 'select public.assign_load_responsible(tests.val(''bl''), gen_random_uuid())') $$,
  '22023', null, 'an unknown person is not on the team'
);
select is(
  (select count(*)::integer from public.load_responsibles where load_id = tests.val('plain')), 0,
  'nothing was stored for the plain load'
);
select lives_ok(
  $$ select tests.run(1, 'select public.assign_load_responsible(tests.val(''bl''), tests.id(1))') $$,
  'assigning the same person again is a no-op'
);

-- ---------------------------------------------------------------------------
-- audit of the assignments
-- ---------------------------------------------------------------------------
select is(
  (select count(*)::integer from public.audit_log
   where table_name = 'load_responsibles' and record_id = tests.val('bl')), 3,
  'insert, two updates... three entries (the no-op wrote none)'
);
select is(
  (select count(*)::integer from public.audit_log
   where table_name = 'load_responsibles' and record_id = tests.val('bl') and action = 'insert'), 1,
  'one of them is the insert'
);
select is(
  (select company_id from public.audit_log where table_name = 'load_responsibles' limit 1),
  'c9900000-0000-4000-8000-000000000006'::uuid, 'tied to the company of the client'
);
select is(
  (select count(*)::integer from public.audit_log where table_name = 'load_responsibles' and actor_id = tests.id(2)), 2,
  'the employee''s two reassignments are under their name'
);

-- ---------------------------------------------------------------------------
-- reading the assignment and the people
-- ---------------------------------------------------------------------------
select is(tests.sees(1, 'select 1 from public.load_responsibles'), 1, 'the principal reads the assignments');
select is(tests.sees(2, 'select 1 from public.load_responsibles'), 1, 'an employee with loads.assign reads them');
select is(tests.sees(3, 'select 1 from public.load_responsibles'), 1, 'an employee with loads.view reads them');
select is(tests.sees(8, 'select 1 from public.load_responsibles'), 1, 'the admin reads them');
select is(tests.sees(4, 'select 1 from public.load_responsibles'), 0, 'an employee without those keys does not');
select is(tests.sees(5, 'select 1 from public.load_responsibles'), 0, 'a deactivated employee does not');
select is(tests.sees(6, 'select 1 from public.load_responsibles'), 0, 'the client of the load does not');
select is(tests.sees(7, 'select 1 from public.load_responsibles'), 0, 'a carrier does not');
select is(tests.sees(1, 'select 1 from public.load_responsibles', 'aal1'), 0, 'the principal without aal2 does not');
select throws_ok(
  $$ select tests.run_anon('select count(*) from public.load_responsibles') $$,
  '42501', null, 'anon has no grant on the table'
);
select throws_ok(
  $$ select tests.run(1, 'insert into public.load_responsibles (load_id, responsible_id) values (tests.val(''bl''), tests.id(2))') $$,
  '42501', null, 'nobody writes the table directly, not even the principal'
);
select throws_ok(
  $$ select tests.run(1, 'update public.load_responsibles set responsible_id = tests.id(2)') $$,
  '42501', null, 'nor updates it'
);
select throws_ok(
  $$ select tests.run(1, 'delete from public.load_responsibles') $$,
  '42501', null, 'nor deletes from it'
);
select is(
  (select count(*)::integer from information_schema.columns
   where table_schema = 'public' and table_name = 'loads' and column_name = 'responsible_id'), 0,
  'loads, readable by the client and the carrier, carries no responsible column'
);

select ok(
  tests.run(1, 'select count(*) from public.logistics_assignees()')::integer >= 6,
  'the people one can assign to: the principals and every employee on the team (the five here and two principals)'
);
select is(
  tests.run(2, $q$ select full_name from public.logistics_assignees() where user_id = tests.id(2) $q$), 'Ana Empleada',
  'with their names, to an employee that assigns'
);
select is(
  tests.run(1, $q$ select active::text from public.logistics_assignees() where user_id = tests.id(5) $q$), 'false',
  'and whether they are still active'
);
select is(
  tests.run(1, $q$ select is_principal::text from public.logistics_assignees() where user_id = tests.id(1) $q$), 'true',
  'the principal is marked'
);
select lives_ok(
  $$ select tests.run(3, 'select count(*) from public.logistics_assignees()') $$,
  'an employee with loads.view reads the list'
);
select throws_ok($$ select tests.run(4, 'select count(*) from public.logistics_assignees()') $$, '42501', null,
  'an employee without those keys does not');
select throws_ok($$ select tests.run(5, 'select count(*) from public.logistics_assignees()') $$, '42501', null,
  'nor a deactivated one');
select throws_ok($$ select tests.run(6, 'select count(*) from public.logistics_assignees()') $$, '42501', null,
  'nor a client');
select throws_ok($$ select tests.run(7, 'select count(*) from public.logistics_assignees()') $$, '42501', null,
  'nor a carrier');
select throws_ok($$ select tests.run(8, 'select count(*) from public.logistics_assignees()') $$, '42501', null,
  'nor the admin');
select throws_ok($$ select tests.run(1, 'select count(*) from public.logistics_assignees()', 'aal1') $$, '42501', null,
  'nor the principal without the second factor');
select throws_ok($$ select tests.run_anon('select count(*) from public.logistics_assignees()') $$, '42501', null,
  'nor anon');

-- clearing
select lives_ok(
  $$ select tests.run(2, 'select public.assign_load_responsible(tests.val(''bl''), null)') $$,
  'an employee with the key clears the person in charge'
);
select is((select count(*)::integer from public.load_responsibles), 0, 'nobody is in charge again');
select is(
  (select count(*)::integer from public.audit_log where table_name = 'load_responsibles' and action = 'delete'), 1,
  'and the clearing is audited'
);
select lives_ok(
  $$ select tests.run(1, 'select public.assign_load_responsible(tests.val(''bl''), null)') $$,
  'clearing what is empty is a no-op'
);

-- ---------------------------------------------------------------------------
-- The history of an employee
-- ---------------------------------------------------------------------------
-- The employee's own work, as the triggers record it: the principal's quote is
-- already there (actor 1); give employee 9 some rows of every kind.
insert into public.audit_log (actor_id, action, table_name, record_id, company_id, old_data, new_data, occurred_at) values
  (tests.id(9), 'update', 'load_client_prices', gen_random_uuid(), null,
   '{"client_price_cents": 1000000, "internal_secret": "x"}', '{"client_price_cents": 1200000, "internal_secret": "y"}', now() - interval '5 minutes'),
  (tests.id(9), 'insert', 'offers', gen_random_uuid(), null, null, '{"amount_cents": 1100000, "status": "pending"}', now() - interval '4 minutes'),
  (tests.id(9), 'update', 'loads', gen_random_uuid(), null, '{"status": "published"}', '{"status": "cancelled", "cancellation_reason": "Cliente retiró"}', now() - interval '3 minutes'),
  (tests.id(9), 'update', 'loads', gen_random_uuid(), null, '{"status": "published", "proposed_price_cents": 1100000}', '{"status": "published", "proposed_price_cents": 1050000}', now() - interval '2 minutes'),
  (tests.id(9), 'update', 'documents', gen_random_uuid(), null, '{"status": "pending"}', '{"status": "approved", "storage_path": "secret/path.pdf"}', now() - interval '1 minute'),
  (tests.id(3), 'insert', 'offers', gen_random_uuid(), null, null, '{"amount_cents": 1}', now());

select is(
  tests.run(1, format('select count(*) from public.logistics_employee_activity(%L)', tests.id(9)))::integer, 5,
  'the principal reads the five actions of the employee, not another''s'
);
select is(
  tests.run(1, format('select count(*) from public.logistics_employee_activity(%L)', tests.id(3)))::integer, 1,
  'and the one of another employee, when asked for them'
);
select is(
  tests.run(1, format($q$ select string_agg(category, ',' order by occurred_at desc)
    from public.logistics_employee_activity(%L) $q$, tests.id(9))),
  'document,price,cancellation,offer,price',
  'newest first, each with its kind (a rate change is a price, a cancelled status a cancellation)'
);
select is(
  tests.run(1, format($q$ select count(*) from public.logistics_employee_activity(%L, 'price') $q$, tests.id(9)))::integer, 2,
  'the category filter keeps only prices'
);
select is(
  tests.run(1, format($q$ select count(*) from public.logistics_employee_activity(%L, 'cancellation') $q$, tests.id(9)))::integer, 1,
  'or cancellations'
);
select is(
  tests.run(1, format($q$ select count(*) from public.logistics_employee_activity(%L, 'assignment') $q$, tests.id(2)))::integer, 3,
  'the assignments the employee made (two reassignments and the clearing) are in their history'
);
select is(
  tests.run(1, format('select count(*) from public.logistics_employee_activity(%L, null, 2)', tests.id(9)))::integer, 2,
  'the limit is respected'
);
select is(
  tests.run(1, format($q$ select count(*) from public.logistics_employee_activity(%L, null, 50,
      %L::timestamptz, null) $q$,
    tests.id(9), now() - interval '4 minutes 30 seconds'))::integer, 1,
  'the page before a moment keeps what came earlier'
);
select is(
  tests.run(1, format($q$ select count(*) from public.logistics_employee_activity(%L, null, 0) $q$, tests.id(9)))::integer, 1,
  'a limit of zero is raised to one'
);
select is(
  tests.run(1, format($q$ select count(*) from public.logistics_employee_activity(%L, null, 100000) $q$, tests.id(9)))::integer, 5,
  'and a huge one is capped (the whole history here)'
);
select is(
  tests.run(1, format($q$ select (after_data ? 'internal_secret')::text || (after_data ? 'storage_path')::text
      from public.logistics_employee_activity(%L) where table_name = 'load_client_prices' $q$, tests.id(9))),
  'falsefalse', 'the history returns only the whitelisted fields, never a whole row'
);
select is(
  tests.run(1, format($q$ select after_data ->> 'client_price_cents'
      from public.logistics_employee_activity(%L) where table_name = 'load_client_prices' $q$, tests.id(9))),
  '1200000', 'but the figure that changed is there'
);
select throws_ok(
  $$ select tests.run(1, format('select count(*) from public.logistics_employee_activity(%L, ''nope'')', tests.id(9))) $$,
  '22023', null, 'an unknown category is refused'
);
select throws_ok(
  $$ select tests.run(1, 'select count(*) from public.logistics_employee_activity(gen_random_uuid())') $$,
  'P0002', null, 'a person who is not an employee has no history here'
);
select throws_ok(
  $$ select tests.run(1, format('select count(*) from public.logistics_employee_activity(%L)', tests.id(1))) $$,
  'P0002', null, 'not even the principal reads their own through it'
);
select throws_ok(
  $$ select tests.run(1, format('select count(*) from public.logistics_employee_activity(%L)', tests.id(9)), 'aal1') $$,
  '42501', null, 'the principal needs the second factor'
);
select throws_ok(
  $$ select tests.run(9, format('select count(*) from public.logistics_employee_activity(%L)', tests.id(9))) $$,
  '42501', null, 'an employee does not read even their own history'
);
select throws_ok(
  $$ select tests.run(2, format('select count(*) from public.logistics_employee_activity(%L)', tests.id(9))) $$,
  '42501', null, 'nor another''s'
);
select throws_ok(
  $$ select tests.run(8, format('select count(*) from public.logistics_employee_activity(%L)', tests.id(9))) $$,
  '42501', null, 'the admin is not the principal'
);
select throws_ok(
  $$ select tests.run(6, format('select count(*) from public.logistics_employee_activity(%L)', tests.id(9))) $$,
  '42501', null, 'a client does not'
);
select throws_ok(
  $$ select tests.run(7, format('select count(*) from public.logistics_employee_activity(%L)', tests.id(9))) $$,
  '42501', null, 'a carrier does not'
);
select throws_ok(
  $$ select tests.run_anon(format('select count(*) from public.logistics_employee_activity(%L)', tests.id(9))) $$,
  '42501', null, 'anon does not'
);
select is(tests.sees(1, 'select 1 from public.audit_log'), 0, 'audit_log itself stays closed to the principal');
select is(tests.sees(9, 'select 1 from public.audit_log'), 0, 'and to an employee');
select ok(
  not has_function_privilege('anon', 'public.logistics_activity_detail(jsonb)', 'execute')
  and not has_function_privilege('authenticated', 'public.logistics_activity_detail(jsonb)', 'execute')
  and not has_function_privilege('authenticated', 'public.logistics_activity_category(text, jsonb, jsonb)', 'execute'),
  'the helpers are not callable from the API'
);

-- ---------------------------------------------------------------------------
-- audit_admin_action records an employee, and still nobody else
-- ---------------------------------------------------------------------------
-- An employee runs through a definer RPC of a later block; here, a direct
-- write as the owner under the employee's session stands in for it.
create function tests.touch_as(p_n integer, p_aal text default 'aal2')
returns void
language plpgsql
as $$
begin
  perform set_config('request.jwt.claims',
    jsonb_build_object('sub', tests.id(p_n), 'role', 'authenticated', 'aal', p_aal)::text, true);
  update public.loads set notes = 'tocada ' || p_n where id = tests.val('bl');
  perform set_config('request.jwt.claims', '', true);
end;
$$;
select tests.touch_as(9);
select is(
  (select count(*)::integer from public.audit_log where actor_id = tests.id(9) and table_name = 'loads'
     and new_data ->> 'notes' = 'tocada 9'), 1,
  'a change under the session of an active employee is recorded'
);
select tests.touch_as(5);
select is(
  (select count(*)::integer from public.audit_log where actor_id = tests.id(5)), 0,
  'one under a deactivated employee is not (they cannot reach it anyway)'
);
select tests.touch_as(6);
select is(
  (select count(*)::integer from public.audit_log where actor_id = tests.id(6)
     and not new_data ? 'client_event'), 0,
  'one under a client is not recorded either (the trigger records Logística and the admin only)'
);
select tests.touch_as(1);
select is(
  (select count(*)::integer from public.audit_log where actor_id = tests.id(1) and table_name = 'loads'
     and new_data ->> 'notes' = 'tocada 1'), 1,
  'and the principal still is'
);

select * from finish();
rollback;
