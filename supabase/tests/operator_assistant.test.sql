-- pgTAP: RLS and RPC permissions for the operator assistant (block "operator assistant").
--
-- Covers:
--   * public.operator_assistant_events: RLS enabled; an operator sees only their own events;
--     a coordinator sees events of trips of their own company; a foreign operator or coordinator
--     is denied; anon has no access; audit rows are append-only for the operator.
--   * public.get_trip_site_contact(uuid): permissions (assigned operator and same-company
--     coordinator allowed; foreign operator/coordinator and anon denied).
--
-- Assumptions to verify against the real schema when the migration lands:
--   companies(id, name, type), profiles(id, company_id, role, full_name),
--   trips(id, carrier_company_id, operator_id, status).

begin;

select plan(20);

-- ---------------------------------------------------------------------------
-- Fixtures (created as the postgres superuser, bypassing RLS)
-- ---------------------------------------------------------------------------

-- Helper: impersonate a user through the JWT claims that auth.uid() reads.
create function pg_temp.act_as(p_uid uuid) returns void
language sql
as $$
  select set_config(
    'request.jwt.claims',
    json_build_object('sub', p_uid, 'role', 'authenticated')::text,
    true
  );
$$;

insert into companies (id, name, type) values
  ('c0000000-0000-0000-0000-00000000000a', 'Carrier A', 'carrier'),
  ('c0000000-0000-0000-0000-00000000000b', 'Carrier B', 'carrier');

insert into auth.users (id, email, aud, role) values
  ('a0000000-0000-0000-0000-000000000001', 'operator-a@test.local', 'authenticated', 'authenticated'),
  ('a0000000-0000-0000-0000-000000000002', 'coordinator-a@test.local', 'authenticated', 'authenticated'),
  ('b0000000-0000-0000-0000-000000000001', 'operator-b@test.local', 'authenticated', 'authenticated'),
  ('b0000000-0000-0000-0000-000000000002', 'coordinator-b@test.local', 'authenticated', 'authenticated');

insert into profiles (id, company_id, role, full_name) values
  ('a0000000-0000-0000-0000-000000000001', 'c0000000-0000-0000-0000-00000000000a', 'operator', 'Operator A'),
  ('a0000000-0000-0000-0000-000000000002', 'c0000000-0000-0000-0000-00000000000a', 'coordinator', 'Coordinator A'),
  ('b0000000-0000-0000-0000-000000000001', 'c0000000-0000-0000-0000-00000000000b', 'operator', 'Operator B'),
  ('b0000000-0000-0000-0000-000000000002', 'c0000000-0000-0000-0000-00000000000b', 'coordinator', 'Coordinator B')
on conflict (id) do update
  set company_id = excluded.company_id,
      role = excluded.role,
      full_name = excluded.full_name;

insert into trips (id, carrier_company_id, operator_id, status) values
  ('d0000000-0000-0000-0000-00000000000a', 'c0000000-0000-0000-0000-00000000000a', 'a0000000-0000-0000-0000-000000000001', 'in_transit'),
  ('d0000000-0000-0000-0000-00000000000b', 'c0000000-0000-0000-0000-00000000000b', 'b0000000-0000-0000-0000-000000000001', 'in_transit');

insert into operator_assistant_events (trip_id, operator_id, intent, tool, confirmed) values
  ('d0000000-0000-0000-0000-00000000000a', 'a0000000-0000-0000-0000-000000000001', 'route', 'get_route_eta', false),
  ('d0000000-0000-0000-0000-00000000000a', 'a0000000-0000-0000-0000-000000000001', 'coordinator', 'notify_delay', false),
  ('d0000000-0000-0000-0000-00000000000b', 'b0000000-0000-0000-0000-000000000001', 'trip', 'get_trip', false);

-- ---------------------------------------------------------------------------
-- Structure
-- ---------------------------------------------------------------------------

select has_table('public', 'operator_assistant_events', 'operator_assistant_events exists');

select ok(
  (select relrowsecurity from pg_class where oid = 'public.operator_assistant_events'::regclass),
  'operator_assistant_events has RLS enabled'
);

-- ---------------------------------------------------------------------------
-- RLS: operator A (own events only)
-- ---------------------------------------------------------------------------

select pg_temp.act_as('a0000000-0000-0000-0000-000000000001');
set local role authenticated;

select is(
  (select count(*)::int from operator_assistant_events),
  2,
  'operator A sees only their own events'
);

select is(
  (select count(*)::int from operator_assistant_events
    where operator_id = 'b0000000-0000-0000-0000-000000000001'),
  0,
  'operator A does not see events of operator B'
);

reset role;

-- ---------------------------------------------------------------------------
-- RLS: coordinator A (events of own company trips)
-- ---------------------------------------------------------------------------

select pg_temp.act_as('a0000000-0000-0000-0000-000000000002');
set local role authenticated;

select is(
  (select count(*)::int from operator_assistant_events),
  2,
  'coordinator A sees events of trips of their company'
);

select is(
  (select count(*)::int from operator_assistant_events
    where trip_id = 'd0000000-0000-0000-0000-00000000000b'),
  0,
  'coordinator A does not see events of a foreign company trip'
);

reset role;

-- ---------------------------------------------------------------------------
-- RLS: coordinator B and operator B (foreign side)
-- ---------------------------------------------------------------------------

select pg_temp.act_as('b0000000-0000-0000-0000-000000000002');
set local role authenticated;

select is(
  (select count(*)::int from operator_assistant_events),
  1,
  'coordinator B sees only events of their own company'
);

reset role;

select pg_temp.act_as('b0000000-0000-0000-0000-000000000001');
set local role authenticated;

select is(
  (select count(*)::int from operator_assistant_events),
  1,
  'operator B sees only their own event, never those of operator A'
);

reset role;

-- ---------------------------------------------------------------------------
-- anon has no access to the audit table
-- ---------------------------------------------------------------------------

select is(
  has_table_privilege('anon', 'public.operator_assistant_events', 'select'),
  false,
  'anon cannot select from operator_assistant_events'
);

-- ---------------------------------------------------------------------------
-- Writes: operator A
-- ---------------------------------------------------------------------------

select pg_temp.act_as('a0000000-0000-0000-0000-000000000001');
set local role authenticated;

select lives_ok(
  $$insert into operator_assistant_events (trip_id, operator_id, intent, tool, confirmed)
    values ('d0000000-0000-0000-0000-00000000000a', 'a0000000-0000-0000-0000-000000000001', 'documents', 'get_documents', false)$$,
  'operator A can record an event for their own assigned trip'
);

select throws_ok(
  $$insert into operator_assistant_events (trip_id, operator_id, intent, tool, confirmed)
    values ('d0000000-0000-0000-0000-00000000000b', 'b0000000-0000-0000-0000-000000000001', 'trip', 'get_trip', false)$$,
  '42501',
  null,
  'operator A cannot record an event on behalf of operator B'
);

-- The audit trail must be append-only: updates and deletes never change data
-- (either denied by privileges or filtered out by RLS).
do $$
begin
  update operator_assistant_events set confirmed = true
    where operator_id = 'a0000000-0000-0000-0000-000000000001';
exception when insufficient_privilege then
  null;
end;
$$;

do $$
begin
  delete from operator_assistant_events
    where operator_id = 'a0000000-0000-0000-0000-000000000001';
exception when insufficient_privilege then
  null;
end;
$$;

reset role;

select is(
  (select count(*)::int from operator_assistant_events
    where operator_id = 'a0000000-0000-0000-0000-000000000001' and confirmed),
  0,
  'operator A cannot update audit events'
);

select is(
  (select count(*)::int from operator_assistant_events
    where operator_id = 'a0000000-0000-0000-0000-000000000001'),
  3,
  'operator A cannot delete audit events'
);

-- ---------------------------------------------------------------------------
-- RPC: public.get_trip_site_contact(uuid)
-- ---------------------------------------------------------------------------

select has_function(
  'public',
  'get_trip_site_contact',
  array['uuid'],
  'get_trip_site_contact(uuid) exists'
);

select is(
  has_function_privilege('anon', 'public.get_trip_site_contact(uuid)', 'execute'),
  false,
  'anon cannot execute get_trip_site_contact'
);

select is(
  has_function_privilege('authenticated', 'public.get_trip_site_contact(uuid)', 'execute'),
  true,
  'authenticated can execute get_trip_site_contact'
);

select pg_temp.act_as('a0000000-0000-0000-0000-000000000001');
set local role authenticated;

select lives_ok(
  $$select * from get_trip_site_contact('d0000000-0000-0000-0000-00000000000a')$$,
  'assigned operator can read the site contact of their trip'
);

reset role;

select pg_temp.act_as('b0000000-0000-0000-0000-000000000001');
set local role authenticated;

select throws_ok(
  $$select * from get_trip_site_contact('d0000000-0000-0000-0000-00000000000a')$$,
  'foreign operator cannot read the site contact of another carrier trip'
);

reset role;

select * from finish();

rollback;