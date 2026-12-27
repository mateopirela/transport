-- W5 · The truck of a trip edited while the trip is being used (D31-E3), with
-- two real sessions (dblink) and committed fixtures, as
-- 38_vehicle_release_concurrency. Trip T goes with V and its route was drawn
-- by HERE for V as it is:
--   1. the operator confirms the route (s1, holding it) while the manager
--      edits V (s2): the edit waits and then the route is redrawn;
--   2. the manager edits V (s1) while the operator departs (s2): the
--      departure waits for the edit and leaves with the route redrawn;
--   3. an assignment holds the trip and then wants V (s1) while V is being
--      edited (s2), the opposite order: no deadlock, because the edit does
--      not lock the trip, and the assignment goes on;
--   4. the operator departs (s1) while the manager edits V (s2): the edit
--      waits (the departure takes V too), sees that the trip has left and
--      the trip keeps the route its operator follows.
begin;
create extension if not exists pgtap with schema extensions;
create extension if not exists dblink with schema extensions;

select plan(16);

create schema tests;

create function tests.conninfo()
returns text
language sql
as $$
  select format(
    'host=%s port=%s dbname=%s user=postgres password=postgres',
    host(inet_server_addr()), inet_server_port(), current_database()
  )
$$;

create table tests.pids (conn text primary key, pid integer not null);

create function tests.connect(p_conn text)
returns void
language sql
as $$
  select extensions.dblink_connect(p_conn, tests.conninfo());
  insert into tests.pids
  select p_conn, pid from extensions.dblink(p_conn, 'select pg_backend_pid()') as t(pid integer);
$$;

-- Opens a transaction in a session as the given user.
create function tests.begin_as(p_conn text, p_user uuid)
returns void
language sql
as $$
  select extensions.dblink_exec(p_conn, 'begin');
  select extensions.dblink_exec(p_conn, 'set local lock_timeout = ''15s''');
  select extensions.dblink_exec(p_conn, 'set local role authenticated');
  select extensions.dblink_exec(
    p_conn,
    format('set local request.jwt.claims = %L', jsonb_build_object('sub', p_user, 'role', 'authenticated', 'aal', 'aal2')::text)
  );
$$;

create function tests.wait_until_blocked(p_conn text)
returns boolean
language plpgsql
as $$
declare
  v_pid integer := (select pid from tests.pids where conn = p_conn);
begin
  for i in 1..200 loop
    if cardinality(pg_blocking_pids(v_pid)) > 0 then
      return true;
    end if;
    perform pg_sleep(0.05);
  end loop;
  return false;
end;
$$;

-- Runs p_sql on the setup connection as p_user (committed) and returns one text value.
create function tests.as_user(p_user uuid, p_sql text)
returns text
language plpgsql
as $$
declare
  v text;
begin
  perform extensions.dblink_exec('setup', format(
    'set request.jwt.claims = %L', jsonb_build_object('sub', p_user, 'role', 'authenticated', 'aal', 'aal2')::text
  ));
  select r into v from extensions.dblink('setup', p_sql) as t(r text);
  return v;
end;
$$;

create function tests.peek(p_sql text)
returns text
language sql
as $$ select v from extensions.dblink('setup', p_sql) as t(v text) $$;

create table tests.vals (name text primary key, id uuid not null);

create function tests.val(p_name text)
returns uuid
language sql
stable
as $$ select id from tests.vals where name = p_name $$;

-- S publishes a load that M offers for (naming p_vehicle_id, or none) and S
-- accepts. Returns the trip.
create function tests.contract(p_days integer, p_vehicle_id uuid)
returns uuid
language plpgsql
as $$
declare
  v_load text;
  v_offer text;
begin
  v_load := tests.as_user('a8500000-0000-4000-8000-000000000001', format($sql$
    select public.create_load(jsonb_build_object(
      'origin', jsonb_build_object('address', 'Av. Constitución 100', 'city', 'Monterrey', 'state', 'Nuevo León',
                                   'lat', 25.6866, 'lng', -100.3161),
      'destination', jsonb_build_object('address', 'Av. Vallarta 200', 'city', 'Guadalajara', 'state', 'Jalisco',
                                        'lat', 20.6597, 'lng', -103.3496),
      'pickupWindow', jsonb_build_object('start', now() + interval '%1$s days',
                                         'end', now() + interval '%1$s days' + interval '4 hours'),
      'deliveryWindow', jsonb_build_object('start', now() + interval '%1$s days' + interval '1 day',
                                           'end', now() + interval '%1$s days' + interval '30 hours'),
      'cargoType', 'palletized', 'description', 'Tarimas', 'weightKg', 18000, 'unitType', 'dry_van',
      'specialRequirements', jsonb_build_array(), 'proposedPriceCents', 3500000
    ))::text
  $sql$, p_days));
  perform tests.as_user('a8500000-0000-4000-8000-000000000001',
                        format('select pg_temp.publish_direct(%L)::text', v_load));
  v_offer := tests.as_user('a8500000-0000-4000-8000-000000000002',
                           format('select public.make_offer(%L, 3000000, null, %L)::text', v_load, p_vehicle_id));
  return tests.as_user('a8500000-0000-4000-8000-000000000001',
                       format('select public.accept_offer(%L)::text', v_offer))::uuid;
end;
$$;

create function tests.cleanup()
returns void
language sql
as $$
  select extensions.dblink_exec('setup', $sql$
    alter table public.trip_events disable trigger trip_events_immutable;
    delete from public.trip_events
    where trip_id in (select id from public.trips where shipper_company_id = 'c8500000-0000-4000-8000-000000000001');
    alter table public.trip_events enable trigger trip_events_immutable;
    delete from public.vehicle_release_tasks where company_id = 'c8500000-0000-4000-8000-000000000002';
    delete from public.trip_locations
    where trip_id in (select id from public.trips where shipper_company_id = 'c8500000-0000-4000-8000-000000000001');
    delete from public.conversations where shipper_company_id = 'c8500000-0000-4000-8000-000000000001';
    delete from public.document_shares where shipper_company_id = 'c8500000-0000-4000-8000-000000000001';
    delete from public.trips where shipper_company_id = 'c8500000-0000-4000-8000-000000000001';
    update public.loads
    set status = 'draft', accepted_offer_id = null, carrier_company_id = null, agreed_price_cents = null,
        contracted_at = null
    where shipper_company_id = 'c8500000-0000-4000-8000-000000000001';
    delete from public.offers where shipper_company_id = 'c8500000-0000-4000-8000-000000000001';
    delete from public.negotiations where shipper_company_id = 'c8500000-0000-4000-8000-000000000001';
    delete from public.loads where shipper_company_id = 'c8500000-0000-4000-8000-000000000001';
    delete from public.vehicle_availability where company_id = 'c8500000-0000-4000-8000-000000000002';
    delete from public.documents where company_id in ('c8500000-0000-4000-8000-000000000001', 'c8500000-0000-4000-8000-000000000002');
    delete from public.documents where company_id = 'c8500000-0000-4000-8000-000000000002';
    delete from public.vehicles where company_id = 'c8500000-0000-4000-8000-000000000002';
    delete from public.operators where company_id = 'c8500000-0000-4000-8000-000000000002';
    delete from auth.users where id in (
      'a8500000-0000-4000-8000-000000000001', 'a8500000-0000-4000-8000-000000000002',
      'a8500000-0000-4000-8000-000000000003'
    );
    delete from public.business_units where company_id = 'c8500000-0000-4000-8000-000000000002';
    delete from public.companies where id in ('c8500000-0000-4000-8000-000000000001', 'c8500000-0000-4000-8000-000000000002');
  $sql$);
$$;

select tests.connect('setup');
select tests.connect('s1');
select tests.connect('s2');
-- Leftovers of an interrupted run, if any.
select tests.cleanup();
-- These fixtures have direct loads, as those published before N-D4 closed
-- publish_load: the owner of the tables publishes them.
select extensions.dblink_exec('setup', $sql$
  create function pg_temp.publish_direct(p_load_id uuid) returns void language sql security definer set search_path = ''
  as $$ update public.loads set status = 'published', published_at = now() where id = p_load_id $$;
$sql$);

-- ---------------------------------------------------------------------------
-- Fixtures (committed): S shipper, M manager, O operator; unit V of 5 axles.
-- ---------------------------------------------------------------------------
select extensions.dblink_exec('setup', $sql$
  insert into auth.users (id, aud, role, email, email_confirmed_at, raw_app_meta_data, raw_user_meta_data, created_at, updated_at) values
    ('a8500000-0000-4000-8000-000000000001', 'authenticated', 'authenticated', 's@w5c.test', now(), null, '{"role":"shipper","phone":"+525500000000"}', now(), now()),
    ('a8500000-0000-4000-8000-000000000002', 'authenticated', 'authenticated', 'm@w5c.test', now(), null, '{"role":"manager","phone":"+525500000000"}', now(), now()),
    ('a8500000-0000-4000-8000-000000000003', 'authenticated', 'authenticated', 'o@w5c.test', now(), '{"provisioned_by":"redeem-invitation"}', '{"role":"operator","phone":"+525500000000"}', now(), now());
  insert into public.companies (id, type, legal_name, rfc, status) values
    ('c8500000-0000-4000-8000-000000000001', 'shipper', 'Envíos Ochenta SA de CV', 'EOC050505GH5', 'approved'),
    ('c8500000-0000-4000-8000-000000000002', 'carrier', 'Fletes Ochenta SA de CV', 'FOC040404CD4', 'approved');
  update public.profiles set company_id = 'c8500000-0000-4000-8000-000000000001'
  where id = 'a8500000-0000-4000-8000-000000000001';
  update public.profiles set company_id = 'c8500000-0000-4000-8000-000000000002'
  where id in ('a8500000-0000-4000-8000-000000000002', 'a8500000-0000-4000-8000-000000000003');
  -- I1: the shipper has an approved annual cargo insurance policy, so its
  -- trips may leave (51_cargo_insurance tests the policy itself).
  insert into public.documents (company_id, requirement_id, owner_type, owner_id, storage_path, status, expires_at)
  select 'c8500000-0000-4000-8000-000000000001', r.id, 'company', 'c8500000-0000-4000-8000-000000000001',
         'c8500000-0000-4000-8000-000000000001/company/c8500000-0000-4000-8000-000000000001/' || gen_random_uuid() || '.pdf', 'approved', now() + interval '1 year'
  from public.document_requirements r where r.code = 'cargo_insurance_policy';
  insert into public.operators (id, company_id, profile_id, full_name, license_type, license_expires_on) values
    ('d8500000-0000-4000-8000-000000000001', 'c8500000-0000-4000-8000-000000000002',
     'a8500000-0000-4000-8000-000000000003', 'Óscar Ochenta', 'E', current_date + 365);
  insert into public.vehicles (id, company_id, kind, plate, unit_type, capacity_kg) values
    ('e8500000-0000-4000-8000-000000000001', 'c8500000-0000-4000-8000-000000000002', 'rigid', 'WTR8501', 'dry_van', 30000);
  insert into public.documents (company_id, requirement_id, owner_type, owner_id, storage_path, status, expires_at)
  select v.company_id, r.id, 'vehicle', v.id, v.company_id || '/vehicle/' || v.id || '/' || gen_random_uuid() || '.pdf',
         'approved', case when r.requires_expiry then now() + interval '1 year' end
  from public.vehicles v
  cross join public.document_requirements r
  where v.company_id = 'c8500000-0000-4000-8000-000000000002'
    and r.owner_type = 'vehicle' and r.is_required and r.archived_at is null;
  -- R4 (D45): the units and operators have every required document approved
  -- and current (68_trip_document_gate tests the gate itself).
  insert into public.documents (company_id, requirement_id, owner_type, owner_id, storage_path, status, expires_at)
  select o.company_id, r.id, r.owner_type, o.id,
         o.company_id || '/' || r.owner_type || '/' || o.id || '/' || gen_random_uuid() || '.pdf',
         'approved', now() + interval '1 year'
  from (select company_id, 'vehicle'::public.document_owner_type as kind, id from public.vehicles
        union all select company_id, 'operator', id from public.operators) o
  join public.document_requirements r on r.owner_type = o.kind and r.is_required and r.archived_at is null
  where o.company_id = 'c8500000-0000-4000-8000-000000000002'
    and not exists (select 1 from public.documents d where d.owner_id = o.id and d.requirement_id = r.id
                    and d.status = 'approved' and d.archived_at is null);
$sql$);

insert into tests.vals select 'trip', tests.contract(1, 'e8500000-0000-4000-8000-000000000001');
select tests.as_user('a8500000-0000-4000-8000-000000000002', format(
  'select public.assign_trip(%L, %L, %L)::text', tests.val('trip'), 'e8500000-0000-4000-8000-000000000001',
  'd8500000-0000-4000-8000-000000000001'));

-- The service role stores HERE's trace for V as it is now (committed).
create function tests.store_here()
returns text
language plpgsql
as $$
declare
  v text;
begin
  perform extensions.dblink_exec('setup', $sql$ set request.jwt.claims = '{"role": "service_role"}' $sql$);
  select r into v from extensions.dblink('setup', format($sql$
    select public.store_trip_route_path_service(r.trip_id, r.assigned_at, r.path_polyline, 'here',
                                                public.trip_route_truck(r.trip_id), 74800, now())::text
    from public.trip_routes r where r.trip_id = %L
  $sql$, tests.val('trip'))) as t(r text);
  return v;
end;
$$;

create function tests.trace()
returns text
language sql
as $$
  select tests.peek(format($sql$
    select concat_ws(',', t.status, r.path_source, coalesce(r.path_provider, '-'))
    from public.trips t join public.trip_routes r on r.trip_id = t.id where t.id = %L
  $sql$, tests.val('trip')))
$$;

-- The edit of V's axles by the manager, sent by s2 without waiting for it.
create function tests.send_edit(p_axles integer)
returns void
language sql
as $$
  select extensions.dblink_send_query('s2', format(
    'update public.vehicles set axle_count = %s where id = %L returning axle_count::text',
    p_axles, 'e8500000-0000-4000-8000-000000000001'));
  -- Long enough for it to reach the lock it waits for.
  select pg_sleep(0.3);
$$;

-- What s2 answers, and its transaction committed.
create function tests.finish_s2()
returns text
language plpgsql
as $$
declare
  v text;
begin
  select r into v from extensions.dblink_get_result('s2') as t(r text);
  perform * from extensions.dblink_get_result('s2', false) as t(r text);
  perform extensions.dblink_exec('s2', 'commit');
  return v;
end;
$$;

-- ---------------------------------------------------------------------------
-- 1. The confirmation (s1) vs the edit (s2)
-- ---------------------------------------------------------------------------
select is(tests.store_here(), 'true', 'HERE drew the route for V');
select tests.begin_as('s1', 'a8500000-0000-4000-8000-000000000003');
select ok((select r is not null from extensions.dblink('s1', format(
  'select public.acknowledge_trip_route(%L)::text', tests.val('trip'))) as t(r text)),
  'the operator confirms the route (not committed yet)');
select tests.begin_as('s2', 'a8500000-0000-4000-8000-000000000002');
select tests.send_edit(6);
select is(extensions.dblink_is_busy('s2'), 1, 'the edit waits for the confirmation');
select extensions.dblink_exec('s1', 'commit');
select is(tests.finish_s2(), '6', 'then it is saved');
select is(tests.trace(), 'assigned,approximate,-', 'and the route of the truck as it was goes');

-- ---------------------------------------------------------------------------
-- 2. The edit (s1) vs the departure (s2)
-- ---------------------------------------------------------------------------
select is(tests.store_here(), 'true', 'HERE drew it again, for 6 axles');
select tests.begin_as('s1', 'a8500000-0000-4000-8000-000000000002');
select extensions.dblink_exec('s1',
  $sql$ update public.vehicles set axle_count = 5 where id = 'e8500000-0000-4000-8000-000000000001' $sql$);
select tests.begin_as('s2', 'a8500000-0000-4000-8000-000000000003');
select extensions.dblink_send_query('s2', format(
  'select public.record_trip_event(%L, %L, now(), 25.70, -100.30)::text', tests.val('trip'), 'departed'));
select ok(tests.wait_until_blocked('s2'), 'the departure waits for the edit');
select extensions.dblink_exec('s1', 'commit');
select lives_ok($$ select * from extensions.dblink_get_result('s2') as t(r text) $$, 'then the trip leaves');
select * from extensions.dblink_get_result('s2', false) as t(r text);
-- Not for real: the next races need it assigned.
select extensions.dblink_exec('s2', 'rollback');
select is(tests.trace(), 'assigned,approximate,-', 'with the route already redrawn');

-- ---------------------------------------------------------------------------
-- 3. The trip, then V (s1, the order of assign_trip) vs the edit (s2)
-- ---------------------------------------------------------------------------
select is(tests.store_here(), 'true', 'HERE drew it for 5 axles');
select extensions.dblink_exec('s1', 'begin');
select extensions.dblink_exec('s1', format('do $x$ begin perform 1 from public.trips where id = %L for update; end $x$',
                                           tests.val('trip')));
-- s2 commits by itself, as the app's edit does.
select extensions.dblink_exec('s2', 'set role authenticated');
select extensions.dblink_exec('s2', $sql$
  set request.jwt.claims = '{"sub": "a8500000-0000-4000-8000-000000000002", "role": "authenticated", "aal": "aal2"}' $sql$);
select tests.send_edit(6);
select lives_ok($$ select extensions.dblink_exec('s1', $sql$
    do $x$ begin perform 1 from public.vehicles where id = 'e8500000-0000-4000-8000-000000000001' for update; end $x$ $sql$) $$,
  'who holds the trip gets V once the edit is saved: no deadlock');
select is((select r from extensions.dblink_get_result('s2') as t(r text)), '6', 'and the edit is saved');
select * from extensions.dblink_get_result('s2', false) as t(r text);
select extensions.dblink_exec('s1', 'commit');
select extensions.dblink_exec('s2', 'reset role');
-- The assignment compares the truck too (84_truck_route).
select tests.as_user('a8500000-0000-4000-8000-000000000002', format(
  'select public.assign_trip(%L, %L, %L)::text', tests.val('trip'), 'e8500000-0000-4000-8000-000000000001',
  'd8500000-0000-4000-8000-000000000001'));
select is(tests.trace(), 'assigned,approximate,-', 'and the route is redrawn');

-- ---------------------------------------------------------------------------
-- 4. The departure (s1) vs the edit (s2)
-- ---------------------------------------------------------------------------
select tests.store_here();
select tests.begin_as('s1', 'a8500000-0000-4000-8000-000000000003');
select * from extensions.dblink('s1', format(
  'select public.record_trip_event(%L, %L, now(), 25.70, -100.30)::text', tests.val('trip'), 'departed')) as t(r text);
select tests.begin_as('s2', 'a8500000-0000-4000-8000-000000000002');
select tests.send_edit(5);
select is(extensions.dblink_is_busy('s2'), 1, 'the edit waits for the departure');
select extensions.dblink_exec('s1', 'commit');
select is(tests.finish_s2(), '5', 'then it is saved');
select is(tests.trace(), 'en_route_to_pickup,road,here', 'and the trip keeps the route it left with');

select tests.cleanup();
select extensions.dblink_disconnect('s1');
select extensions.dblink_disconnect('s2');
select extensions.dblink_disconnect('setup');

select * from finish();
rollback;
