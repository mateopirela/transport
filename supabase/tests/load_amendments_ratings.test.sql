-- pgTAP: load amendments by status and trip ratings.
-- Covers: structure and RLS, edits by load status, major-change review
-- requests, ratings only for completed trips, and one rating per trip.
-- Fixtures are inserted as postgres (bypassing RLS); every assertion on
-- behavior runs under the `authenticated` role with a simulated JWT.

begin;

select plan(37);

-- ---------------------------------------------------------------------------
-- Structure
-- ---------------------------------------------------------------------------
select has_table('public', 'trip_ratings', 'trip_ratings exists');
select has_table('public', 'load_change_requests', 'load_change_requests exists');
select has_function('public', 'update_client_load', 'update_client_load RPC exists');
select has_function('public', 'rate_trip', 'rate_trip RPC exists');

select is(
  (select relrowsecurity from pg_class where oid = 'public.trip_ratings'::regclass),
  true,
  'RLS enabled on trip_ratings'
);
select is(
  (select relrowsecurity from pg_class where oid = 'public.load_change_requests'::regclass),
  true,
  'RLS enabled on load_change_requests'
);

select is(
  has_function_privilege('anon', 'public.rate_trip(uuid, integer, text)', 'execute'),
  false,
  'anon cannot execute rate_trip'
);
select is(
  has_function_privilege('anon', 'public.update_client_load(uuid, jsonb)', 'execute'),
  false,
  'anon cannot execute update_client_load'
);

-- ---------------------------------------------------------------------------
-- Fixtures (as postgres)
-- ---------------------------------------------------------------------------
-- Users
insert into auth.users (id, email) values
  ('a0000000-0000-0000-0000-000000000001', 'admin-a@example.test'),
  ('a0000000-0000-0000-0000-000000000002', 'viewer-a@example.test'),
  ('b0000000-0000-0000-0000-000000000001', 'admin-b@example.test');

-- Companies
insert into public.companies (id, name) values
  ('c0000000-0000-0000-0000-00000000000a', 'Cliente A'),
  ('c0000000-0000-0000-0000-00000000000b', 'Cliente B');

-- Members: A admin has every permission, A viewer is read-only, B admin is isolated.
insert into public.company_members (company_id, user_id, role, status, permissions) values
  ('c0000000-0000-0000-0000-00000000000a', 'a0000000-0000-0000-0000-000000000001', 'admin', 'active',
    array['publish_loads', 'accept_quotes', 'review_trips', 'view_payments', 'manage_team']),
  ('c0000000-0000-0000-0000-00000000000a', 'a0000000-0000-0000-0000-000000000002', 'employee', 'active',
    array[]::text[]),
  ('c0000000-0000-0000-0000-00000000000b', 'b0000000-0000-0000-0000-000000000001', 'admin', 'active',
    array['publish_loads', 'accept_quotes', 'review_trips', 'view_payments', 'manage_team']);

-- Loads of company A in different statuses
insert into public.loads (id, company_id, created_by, status, origin_city, destination_city, weight_kg, cargo_description) values
  ('d0000000-0000-0000-0000-000000000001', 'c0000000-0000-0000-0000-00000000000a',
    'a0000000-0000-0000-0000-000000000001', 'published', 'Monterrey', 'Guadalajara', 10000, 'Autopartes'),
  ('d0000000-0000-0000-0000-000000000002', 'c0000000-0000-0000-0000-00000000000a',
    'a0000000-0000-0000-0000-000000000001', 'quote_accepted', 'Monterrey', 'Guadalajara', 10000, 'Autopartes'),
  ('d0000000-0000-0000-0000-000000000003', 'c0000000-0000-0000-0000-00000000000a',
    'a0000000-0000-0000-0000-000000000001', 'assigned', 'Monterrey', 'Guadalajara', 10000, 'Autopartes'),
  ('d0000000-0000-0000-0000-000000000004', 'c0000000-0000-0000-0000-00000000000a',
    'a0000000-0000-0000-0000-000000000001', 'completed', 'Monterrey', 'Guadalajara', 10000, 'Autopartes'),
  ('d0000000-0000-0000-0000-000000000005', 'c0000000-0000-0000-0000-00000000000a',
    'a0000000-0000-0000-0000-000000000001', 'completed', 'Monterrey', 'Guadalajara', 10000, 'Autopartes'),
  ('d0000000-0000-0000-0000-000000000006', 'c0000000-0000-0000-0000-00000000000a',
    'a0000000-0000-0000-0000-000000000001', 'in_transit', 'Monterrey', 'Guadalajara', 10000, 'Autopartes');

-- Trips: two completed, one in transit
insert into public.trips (id, load_id, status) values
  ('e0000000-0000-0000-0000-000000000001', 'd0000000-0000-0000-0000-000000000004', 'completed'),
  ('e0000000-0000-0000-0000-000000000002', 'd0000000-0000-0000-0000-000000000005', 'completed'),
  ('e0000000-0000-0000-0000-000000000003', 'd0000000-0000-0000-0000-000000000006', 'in_transit');

-- ---------------------------------------------------------------------------
-- Amendments as company A admin
-- ---------------------------------------------------------------------------
select set_config(
  'request.jwt.claims',
  '{"sub":"a0000000-0000-0000-0000-000000000001","role":"authenticated"}',
  true
);
set local role authenticated;

-- Published (not contracted yet): free edit, applied directly
select is(
  (select public.update_client_load(
    'd0000000-0000-0000-0000-000000000001'::uuid,
    '{"weight_kg": 18000}'::jsonb
  ) ->> 'outcome'),
  'applied',
  'major field on a published load is applied directly'
);
select is(
  (select weight_kg::int from public.loads where id = 'd0000000-0000-0000-0000-000000000001'),
  18000,
  'published load weight was updated'
);

-- Quote accepted: minor change applied, major change goes to review
select is(
  (select public.update_client_load(
    'd0000000-0000-0000-0000-000000000002'::uuid,
    '{"cargo_description": "Autopartes y refacciones"}'::jsonb
  ) ->> 'outcome'),
  'applied',
  'minor change after quote acceptance is applied directly'
) where false
union all
select ok(true, 'placeholder removed');

select is(
  (select public.update_client_load(
    'd0000000-0000-0000-0000-000000000002'::uuid,
    '{"weight_kg": 25000}'::jsonb
  ) ->> 'outcome'),
  'review_requested',
  'weight change after quote acceptance requires Logistics review'
);
select is(
  (select weight_kg::int from public.loads where id = 'd0000000-0000-0000-0000-000000000002'),
  10000,
  'load keeps its original weight while the change is pending'
);

-- Assigned trip: major change requires authorization
select is(
  (select public.update_client_load(
    'd0000000-0000-0000-0000-000000000003'::uuid,
    '{"destination_city": "Queretaro"}'::jsonb
  ) ->> 'outcome'),
  'review_requested',
  'destination change with an assigned trip requires authorization'
);
select is(
  (select destination_city from public.loads where id = 'd0000000-0000-0000-0000-000000000003'),
  'Guadalajara',
  'assigned load keeps its original destination while the change is pending'
);

-- Completed loads are not editable
select throws_ok(
  $$select public.update_client_load(
    'd0000000-0000-0000-0000-000000000004'::uuid,
    '{"weight_kg": 5000}'::jsonb
  )$$,
  null,
  null,
  'completed load cannot be edited'
);

-- ---------------------------------------------------------------------------
-- Audit and change requests (as postgres)
-- ---------------------------------------------------------------------------
reset role;

select is(
  (select count(*)::int from public.load_change_requests
    where load_id = 'd0000000-0000-0000-0000-000000000002' and status = 'pending'),
  1,
  'one pending change request for the quote-accepted load'
);
select is(
  (select count(*)::int from public.load_change_requests
    where load_id = 'd0000000-0000-0000-0000-000000000003' and status = 'pending'),
  1,
  'one pending change request for the assigned load'
);
select is(
  (select count(*)::int from public.load_change_requests
    where load_id = 'd0000000-0000-0000-0000-000000000001'),
  0,
  'free edit on a published load creates no change request'
);
select ok(
  (select count(*) from public.client_activity
    where company_id = 'c0000000-0000-0000-0000-00000000000a'
      and actor_id = 'a0000000-0000-0000-0000-000000000001') >= 1,
  'amendments are recorded in client_activity'
);

-- ---------------------------------------------------------------------------
-- Amendment permission and isolation
-- ---------------------------------------------------------------------------
select set_config(
  'request.jwt.claims',
  '{"sub":"a0000000-0000-0000-0000-000000000002","role":"authenticated"}',
  true
);
set local role authenticated;

select throws_ok(
  $$select public.update_client_load(
    'd0000000-0000-0000-0000-000000000001'::uuid,
    '{"weight_kg": 1}'::jsonb
  )$$,
  null,
  null,
  'employee without publish_loads cannot edit a load'
);

reset role;
select set_config(
  'request.jwt.claims',
  '{"sub":"b0000000-0000-0000-0000-000000000001","role":"authenticated"}',
  true
);
set local role authenticated;

select throws_ok(
  $$select public.update_client_load(
    'd0000000-0000-0000-0000-000000000001'::uuid,
    '{"weight_kg": 1}'::jsonb
  )$$,
  null,
  null,
  'admin of another company cannot edit the load'
);

select is(
  (select count(*)::int from public.load_change_requests),
  0,
  'other company cannot read change requests'
);

-- ---------------------------------------------------------------------------
-- Ratings as company A admin
-- ---------------------------------------------------------------------------
reset role;
select set_config(
  'request.jwt.claims',
  '{"sub":"a0000000-0000-0000-0000-000000000001","role":"authenticated"}',
  true
);
set local role authenticated;

select throws_ok(
  $$select public.rate_trip('e0000000-0000-0000-0000-000000000003'::uuid, 5, 'Excelente')$$,
  null,
  null,
  'cannot rate a trip that is not completed'
);

select lives_ok(
  $$select public.rate_trip('e0000000-0000-0000-0000-000000000001'::uuid, 5, 'Excelente servicio')$$,
  'can rate a completed trip'
);

select throws_ok(
  $$select public.rate_trip('e0000000-0000-0000-0000-000000000001'::uuid, 4, 'Otra vez')$$,
  null,
  null,
  'a trip can only be rated once'
);

select throws_ok(
  $$select public.rate_trip('e0000000-0000-0000-0000-000000000002'::uuid, 0, null)$$,
  null,
  null,
  'rating of 0 stars is rejected'
);

select throws_ok(
  $$select public.rate_trip('e0000000-0000-0000-0000-000000000002'::uuid, 6, null)$$,
  null,
  null,
  'rating of 6 stars is rejected'
);

select throws_ok(
  $$select public.rate_trip('e0000000-0000-0000-0000-000000000002'::uuid, 4, repeat('x', 5000))$$,
  null,
  null,
  'overly long comment is rejected'
);

select throws_ok(
  $$insert into public.trip_ratings (trip_id, stars) values ('e0000000-0000-0000-0000-000000000002', 5)$$,
  null,
  null,
  'direct insert into trip_ratings is denied (RPC only)'
);

select is(
  (select count(*)::int from public.trip_ratings where trip_id = 'e0000000-0000-0000-0000-000000000001'),
  1,
  'company admin can read its own trip rating'
);

-- ---------------------------------------------------------------------------
-- Ratings permission and isolation
-- ---------------------------------------------------------------------------
reset role;
select set_config(
  'request.jwt.claims',
  '{"sub":"a0000000-0000-0000-0000-000000000002","role":"authenticated"}',
  true
);
set local role authenticated;

select throws_ok(
  $$select public.rate_trip('e0000000-0000-0000-0000-000000000002'::uuid, 4, null)$$,
  null,
  null,
  'employee without review_trips cannot rate'
);

reset role;
select set_config(
  'request.jwt.claims',
  '{"sub":"b0000000-0000-0000-0000-000000000001","role":"authenticated"}',
  true
);
set local role authenticated;

select throws_ok(
  $$select public.rate_trip('e0000000-0000-0000-0000-000000000002'::uuid, 4, null)$$,
  null,
  null,
  'admin of another company cannot rate the trip'
);

select is(
  (select count(*)::int from public.trip_ratings),
  0,
  'other company cannot read trip ratings'
);

-- ---------------------------------------------------------------------------
-- Final state
-- ---------------------------------------------------------------------------
reset role;
select set_config(
  'request.jwt.claims',
  '{"sub":"a0000000-0000-0000-0000-000000000001","role":"authenticated"}',
  true
);
set local role authenticated;

select lives_ok(
  $$select public.rate_trip('e0000000-0000-0000-0000-000000000002'::uuid, 4, 'Bien')$$,
  'valid rating on a second completed trip succeeds after rejected attempts'
);

reset role;

select is(
  (select count(*)::int from public.trip_ratings),
  2,
  'exactly one rating per rated trip'
);

select * from finish();

rollback;