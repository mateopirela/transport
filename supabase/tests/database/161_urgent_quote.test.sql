-- Q5 · The client asks for an urgent quote (request_urgent_quote):
--   * who: the administrator of the client that owns the load or its employee
--     with loads.send; never another company, a carrier, Logística or an admin;
--   * how: only through the function, not with an update nor in the payload of
--     the form;
--   * when: while Logística owes a quote, once; a quote answers it, and a price
--     turned down or withdrawn later does not come back as urgent by itself;
--   * the notice: the one of a new request, marked, once per person;
--   * the order and the filter of Logística and of the admins, and that the
--     loads picked up within 48 hours are still counted as before;
--   * that no carrier learns it.
begin;
create extension if not exists pgtap with schema extensions;

select plan(65);

create schema tests;
grant usage on schema tests to authenticated, anon;

create function tests.id(p_n integer)
returns uuid
language sql
immutable
as $$ select ('a1610000-0000-4000-8000-' || lpad(p_n::text, 12, '0'))::uuid $$;

create function tests.cid(p_n integer)
returns uuid
language sql
immutable
as $$ select ('c1610000-0000-4000-8000-' || lpad(p_n::text, 12, '0'))::uuid $$;

create function tests.new_user(p_n integer, p_role text)
returns void
language sql
as $$
  insert into auth.users (id, aud, role, email, email_confirmed_at, raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
  values (tests.id(p_n), 'authenticated', 'authenticated', 'q5-' || p_n || '@q5.test', now(), null,
          jsonb_build_object('role', p_role, 'phone', '+525500000000', 'full_name', 'Prueba ' || p_n), now(), now());
$$;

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

create table tests.vals (name text primary key, id uuid);
grant select, insert on tests.vals to authenticated, anon;

create function tests.val(p_name text)
returns uuid
language sql
stable
as $$ select id from tests.vals where name = p_name $$;

create function tests.keep(p_name text, p_n integer, p_sql text)
returns void
language sql
as $$ insert into tests.vals values (p_name, tests.run(p_n, p_sql)::uuid); $$;

-- The form of a load picked up in p_days, with p_changes over it.
create function tests.payload(p_days integer default 5, p_changes jsonb default '{}')
returns jsonb
language sql
stable
as $$
  select jsonb_build_object(
    'origin', jsonb_build_object('address', 'Av. Constitución 100', 'city', 'Monterrey', 'state', 'Nuevo León',
                                 'lat', 25.6866, 'lng', -100.3161),
    'destination', jsonb_build_object('address', 'Blvd. Venustiano Carranza 200', 'city', 'Saltillo',
                                      'state', 'Coahuila', 'lat', 25.4383, 'lng', -100.9737),
    'pickupWindow', jsonb_build_object('start', now() + make_interval(days => p_days),
                                       'end', now() + make_interval(days => p_days, hours => 4)),
    'deliveryWindow', jsonb_build_object('start', now() + make_interval(days => p_days + 1),
                                         'end', now() + make_interval(days => p_days + 1, hours => 6)),
    'cargoType', 'palletized', 'description', 'Tarimas Q5', 'weightKg', 8000, 'unitType', 'dry_van',
    'specialRequirements', jsonb_build_array()
  ) || p_changes;
$$;

create function tests.new_sent(p_name text, p_days integer default 5, p_changes jsonb default '{}')
returns void
language sql
as $$
  select tests.keep(p_name, 1, format('select public.request_brokered_load(%L, 1150000)', tests.payload(p_days, p_changes)));
$$;

create function tests.mark(p_n integer, p_name text)
returns text
language sql
as $$ select tests.run(p_n, format('select public.request_urgent_quote(%L)', tests.val(p_name))); $$;

create function tests.revision(p_name text)
returns integer
language sql
stable
as $$ select revision from public.load_client_prices where load_id = tests.val(p_name) $$;

create function tests.quote(p_name text, p_client bigint default 1200000)
returns text
language sql
as $$
  select tests.run(4, format('select public.admin_quote_brokered_load(%L, %s, 1000000, %s)',
    tests.val(p_name), p_client, tests.revision(p_name)));
$$;

-- load status / quote status / urgent
create function tests.state(p_name text)
returns text
language sql
stable
as $$
  select concat_ws('/', l.status, p.status, case when p.urgent_requested_at is null then 'normal' else 'urgent' end)
  from public.loads l join public.load_client_prices p on p.load_id = l.id where l.id = tests.val(p_name);
$$;

-- "all/urgent": the notices of a new request that p_n has of a load, and how many are marked.
create function tests.told(p_n integer, p_name text)
returns text
language sql
stable
as $$
  select count(*) || '/' || count(*) filter (where data -> 'urgent' = 'true'::jsonb)
  from public.notifications
  where user_id = tests.id(p_n) and type = 'brokered_load_requested' and data ->> 'loadId' = tests.val(p_name)::text;
$$;

-- The names of these loads in the order a list returns them.
create function tests.listed(p_n integer, p_from text)
returns text
language sql
as $$
  select tests.run(p_n, format(
    'select string_agg(v.name, '','' order by x.ordinality) from %s with ordinality as x join tests.vals v on v.id = x.load_id',
    p_from));
$$;

grant execute on all functions in schema tests to authenticated, anon;

-- ---------------------------------------------------------------------------
-- Fixtures: 1 S administrator of the client · 2 employee with loads.view and
-- loads.send · 3 employee with loads.view and quotes.respond · 4 P principal of
-- Logística · 5 employee of Logística with loads.view · 6 employee of Logística
-- with home.view only · 7 Z admin · 9 T another client · 10 M carrier (Gerente)
-- ---------------------------------------------------------------------------
select tests.new_user(n, r) from (values
  (1, 'shipper'), (2, 'shipper'), (3, 'shipper'), (4, 'shipper'), (5, 'logistics_employee'), (6, 'logistics_employee'),
  (7, 'shipper'), (9, 'shipper'), (10, 'manager')) u (n, r);
update public.profiles set role = 'logistics', role_before_logistics = 'shipper' where id = tests.id(4);
update public.profiles set role = 'admin' where id = tests.id(7);
insert into public.companies (id, type, legal_name, rfc, status) values
  (tests.cid(1), 'shipper', 'Envíos Q5 SA de CV', 'EQZ050505GH5', 'approved'),
  (tests.cid(9), 'shipper', 'Otros Q5 SA de CV', 'OQZ050505GH9', 'approved'),
  (tests.cid(10), 'carrier', 'Fletes Q5 SA de CV', 'FQZ040404CD1', 'approved');
-- The first one of the company is its administrator.
update public.profiles set company_id = tests.cid(1) where id = tests.id(1);
update public.profiles set company_id = tests.cid(1) where id in (tests.id(2), tests.id(3));
update public.profiles set company_id = tests.cid(9) where id = tests.id(9);
update public.profiles set company_id = tests.cid(10) where id = tests.id(10);
delete from public.client_permissions where user_id in (tests.id(2), tests.id(3));
insert into public.client_permissions (user_id, perm) values
  (tests.id(2), 'loads.view'), (tests.id(2), 'loads.send'),
  (tests.id(3), 'loads.view'), (tests.id(3), 'quotes.respond');
insert into public.logistics_staff (user_id, invited_by, active) values
  (tests.id(5), tests.id(4), true), (tests.id(6), tests.id(4), true);
insert into public.logistics_permissions (user_id, perm, granted_by) values
  (tests.id(5), 'loads.view', tests.id(4)), (tests.id(6), 'home.view', tests.id(4));

-- ---------------------------------------------------------------------------
-- Only the function writes it
-- ---------------------------------------------------------------------------
select ok(not has_function_privilege('anon', 'public.request_urgent_quote(uuid)', 'execute'), 'anon does not run it');
select is(
  (select count(*)::int from unnest(array['anon', 'authenticated']) r, unnest(array['insert', 'update']) p
   where has_any_column_privilege(r, 'public.load_client_prices', p)),
  0, 'nobody writes a column of load_client_prices directly');
-- Under every name a payload could try.
select tests.new_sent('a', 5, jsonb_build_object(
  'urgent', true, 'urgente', 1, 'urgentRequestedAt', now(), 'urgent_requested_at', now(), 'urgent_requested_by', tests.id(1)));
select is(tests.state('a'), 'draft/requested/normal', 'the payload of the form does not mark it');
select throws_ok(
  $$ select tests.run(1, format('update public.load_client_prices set urgent_requested_at = now() where load_id = %L returning load_id',
       tests.val('a'))) $$,
  '42501', null, 'nor does its client with an update');
select is(tests.told(4, 'a'), '1/0', 'the principal was told of a normal request');

-- ---------------------------------------------------------------------------
-- Who
-- ---------------------------------------------------------------------------
select throws_ok(format('select tests.mark(%s, ''a'')', n), '42501', 'load not found', label || ' cannot ask for it')
from (values (3, 'an employee of the client without loads.send'), (9, 'another client'), (10, 'a carrier'),
             (4, 'the principal of Logística'), (5, 'an employee of Logística'), (7, 'an admin')) x (n, label);
select is(tests.state('a') || ' ' || tests.told(4, 'a'), 'draft/requested/normal 1/0', 'and nothing changed');

select lives_ok($$ select tests.mark(2, 'a') $$, 'an employee with loads.send asks for it');
select is(tests.state('a'), 'draft/requested/urgent', 'the request is urgent');
select is(
  (select urgent_requested_by from public.load_client_prices where load_id = tests.val('a')), tests.id(2), 'with who asked');

-- ---------------------------------------------------------------------------
-- The notice: one per person, the marked one
-- ---------------------------------------------------------------------------
select is(tests.told(n, 'a'), e, label)
from (values (4, '1/1', 'the principal has one notice, the urgent one'), (5, '1/1', 'so does the employee with loads.view'),
             (7, '1/1', 'and the admin'), (6, '0/0', 'not the employee without loads.view')) x (n, e, label);
select is(
  (select count(*)::int from public.notifications n join public.profiles p on p.id = n.user_id
   where n.data ->> 'loadId' = tests.val('a')::text and p.role not in ('admin', 'logistics', 'logistics_employee')),
  0, 'nobody of a client or a carrier is told');
select is(
  (select data - array['loadId', 'originCity', 'destinationCity'] from public.notifications
   where user_id = tests.id(4) and data ->> 'loadId' = tests.val('a')::text),
  '{"urgent": true}'::jsonb, 'it carries the route and the mark, no amount nor who asked');

-- Again: the same date, the same person, no other notice.
update public.load_client_prices set urgent_requested_at = now() - interval '1 hour' where load_id = tests.val('a');
select lives_ok($$ select tests.mark(1, 'a') $$, 'asking again is not an error');
select ok(
  (select urgent_requested_at = now() - interval '1 hour' and urgent_requested_by = tests.id(2)
   from public.load_client_prices where load_id = tests.val('a')),
  'and changes neither the date nor who asked');
select is(tests.told(4, 'a'), '1/1', 'nor tells again');

-- Whoever was already told of the normal request is told of the urgent one too.
select tests.new_sent('b');
update public.notifications set read_at = now()
where user_id = tests.id(4) and data ->> 'loadId' = tests.val('b')::text;
update public.notifications set dispatch_attempts = 1, dispatch_retry_at = now() + interval '5 minutes'
where user_id = tests.id(5) and data ->> 'loadId' = tests.val('b')::text;
select lives_ok($$ select tests.mark(1, 'b') $$, 'the administrator of the client asks for a load it sent before');
select is(tests.told(4, 'b'), '2/1', 'who had read the first notice gets another one');
select is(tests.told(5, 'b'), '2/1', 'and who was being sent it');
select is(tests.told(7, 'b'), '1/1', 'for who had it still queued it takes its place');

-- ---------------------------------------------------------------------------
-- When: while Logística owes a quote
-- ---------------------------------------------------------------------------
select tests.quote('a');
select is(tests.state('a'), 'draft/quoted/normal', 'a quote answers the request');
select is(
  (select urgent_requested_by from public.load_client_prices where load_id = tests.val('a')), null, 'and clears who asked');
select throws_ok($$ select tests.mark(1, 'a') $$, '55000', 'there is no quote pending', 'a quoted load has nothing to ask for');
select throws_ok(
  $$ update public.load_client_prices set urgent_requested_at = now() where load_id = tests.val('a') $$,
  '23514', null, 'nor can the row say otherwise');

select tests.run(1, format('select public.reject_brokered_quote(%L, 1200000, null, %s)', tests.val('a'), tests.revision('a')));
select is(tests.state('a'), 'draft/rejected/normal', 'a price turned down does not come back as urgent');
select lives_ok($$ select tests.mark(1, 'a') $$, 'but its client can ask again');
select is(tests.state('a'), 'draft/rejected/urgent', 'for the next price');
select tests.quote('a', 1100000);
select tests.run(1, format('select public.approve_brokered_quote(%L, 1100000, %s)', tests.val('a'), tests.revision('a')));
select is(tests.state('a'), 'published/approved/normal', 'the next quote answers it too');
select throws_ok($$ select tests.mark(1, 'a') $$, '55000', 'there is no quote pending', 'a published load has nothing to ask for');

-- A correction before the quote is still the same request; one that withdraws a price, another one.
select tests.new_sent('c');
select tests.mark(1, 'c');
select is(
  tests.run(1, format('select public.correct_load(%L, %L, 1, 1150000)', tests.val('c'), tests.payload(5, '{"weightKg": 9000}'))),
  'review', 'its client corrects a load that waits');
select is(tests.state('c'), 'draft/requested/urgent', 'which stays urgent');
select tests.quote('c');
select is(
  tests.run(1, format('select public.correct_load(%L, %L, 2, 1150000, true)', tests.val('c'), tests.payload(5, '{"weightKg": 9500}'))),
  'withdrawn', 'and corrects it again with a price');
select is(tests.state('c'), 'draft/requested/normal', 'the new request is not urgent by itself');

select tests.new_sent('d');
select tests.mark(1, 'd');
select tests.run(1, format('select public.cancel_load(%L, null)', tests.val('d')));
select throws_ok($$ select tests.mark(1, 'd') $$, '55000', 'there is no quote pending', 'nor does a cancelled load');

select tests.new_sent('e');
update public.loads set pickup_window_start = now() - interval '3 hours', pickup_window_end = now() - interval '1 hour'
where id = tests.val('e');
select throws_ok($$ select tests.mark(1, 'e') $$, '55000', 'pickup window already ended',
  'nor one Logística could not quote any more');

select tests.keep('draft', 1, format('select public.create_load(%L)', tests.payload()));
select throws_ok($$ select tests.mark(1, 'draft') $$, '42501', 'load not found', 'nor a draft it has not sent');
select throws_ok(
  $$ select tests.run(1, 'select public.request_urgent_quote(null)') $$, '42501', 'load not found', 'nor no load');

select tests.new_sent('f', 2);
update public.companies set status = 'pending_review' where id = tests.cid(1);
select throws_ok($$ select tests.mark(1, 'f') $$, '42501', 'company is not approved', 'nor a company that is not approved');
update public.companies set status = 'approved' where id = tests.cid(1);

-- ---------------------------------------------------------------------------
-- What Logística reads: f is picked up in 2 days, b (urgent) in 5, g in 9
-- ---------------------------------------------------------------------------
-- One marked in time whose pickup window ended without a price.
select tests.new_sent('h', 1);
select tests.mark(1, 'h');
update public.loads set pickup_window_start = now() - interval '3 hours', pickup_window_end = now() - interval '1 hour'
where id = tests.val('h');
select tests.new_sent('g', 9);
create temp table before_mark as select tests.run(4, 'select urgent_loads::text from public.logistics_home()') as urgent_loads;
select ok(tests.listed(4, 'public.logistics_loads(p_limit => 100)') ~ '^b,.*f,.*g',
  'without a mark the pickup decides the order; b, asked for before, is first');
select tests.mark(1, 'g');
select ok(tests.listed(4, 'public.logistics_loads(p_limit => 100)') ~ '^b,g,.*f',
  'the urgent requests go first, over an earlier pickup, and by pickup between them');
select ok(tests.listed(5, 'public.logistics_loads(p_limit => 100)') ~ '^b,g,.*f', 'also for the employee');
select ok(tests.listed(7, 'public.admin_brokered_loads()') ~ '^b,g,.*f', 'and for the admins');
update public.load_client_prices set status = 'rejected', client_price_cents = 1200000, rejected_at = now()
where load_id = tests.val('b');
select ok(tests.listed(7, 'public.admin_brokered_loads()') ~ '^b,g,.*f',
  'by pickup between them, also when one of them waits after a price turned down');
select ok(tests.listed(4, 'public.logistics_loads(p_limit => 100)') ~ '^b,g,',
  'one whose pickup window ended is no longer before the ones that can be quoted');
select ok(tests.listed(7, 'public.admin_brokered_loads()') ~ '^b,g,', 'nor for the admins');
select is(
  tests.run(4, $$ select bool_and(waits = (place <= total))::text
    from (select x.ordinality as place, x.load_status = 'draft' and x.urgent_requested_at is not null and x.pickup_window_end > now() as waits,
                 count(*) filter (where x.load_status = 'draft' and x.urgent_requested_at is not null and x.pickup_window_end > now()) over () as total
          from public.logistics_loads(p_limit => 100) with ordinality as x) y $$),
  'true', 'no request goes between the urgent ones');
select is(tests.listed(4, 'public.logistics_loads(p_urgent => true)'), 'b,g',
  'the filter leaves the ones that wait, without the quoted, the cancelled, the published nor the late');
select is(
  tests.run(4, 'select max(total_count)::text from public.logistics_loads(p_urgent => true, p_limit => 1)'),
  (select count(*)::text from public.loads l join public.load_client_prices p on p.load_id = l.id
   where l.status = 'draft' and p.urgent_requested_at is not null
     and l.pickup_window_end > now() and l.archived_at is null), 'and counts them for the pager');
select is(
  tests.run(4, 'select count(*)::text from public.logistics_loads(p_urgent => null, p_limit => 100)'),
  tests.run(4, 'select count(*)::text from public.logistics_loads(p_limit => 100)'), 'no filter is the whole list');
select throws_ok($$ select tests.run(6, 'select * from public.logistics_loads(p_urgent => true)') $$,
  '42501', 'only Logística reads the loads', 'who does not read loads does not read these');
select is(tests.run(4, 'select urgent_loads::text from public.logistics_home()'), (select urgent_loads from before_mark),
  'the loads picked up within 48 hours are counted as before');
select is(
  tests.run(4, 'select count(*)::text from public.logistics_home_urgent_loads(20) where load_id = tests.val(''g'')'),
  '0', 'and a pickup 9 days away is not one of them');

-- ---------------------------------------------------------------------------
-- The other sides
-- ---------------------------------------------------------------------------
select is(
  tests.run(3, 'select (urgent_requested_at is not null)::text from public.client_loads() where id = tests.val(''g'')'),
  'true', 'the client reads that it asked, also who only sees the loads');
select is(tests.run(9, 'select count(*)::text from public.client_loads() where urgent_requested_at is not null'), '0',
  'another client reads none');
select is(tests.run(10, 'select count(*)::text from public.load_client_prices'), '0', 'nor does a carrier read the table');
select is(
  (select string_agg(table_name || '.' || column_name, ', ') from information_schema.columns
   where table_schema = 'public' and column_name like '%urgent%' and table_name <> 'load_client_prices'),
  null, 'no other table or view has the mark, the loads the carriers read included');
select is(
  (select count(*)::int from pg_publication_tables where tablename = 'load_client_prices'), 0, 'nor does Realtime send it');

select * from finish();
rollback;
