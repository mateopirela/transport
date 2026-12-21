-- L12 · Inicio de Logística (L-D1): the counts and the urgent loads of the board,
-- each only for who holds the key (home.view, loads.view, trips.view).
begin;
create extension if not exists pgtap with schema extensions;

select plan(28);

create schema tests;
grant usage on schema tests to authenticated, anon;

create function tests.id(p_n integer)
returns uuid
language sql
immutable
as $$ select ('a1020000-0000-4000-8000-' || lpad(p_n::text, 12, '0'))::uuid $$;

create function tests.new_user(p_n integer, p_role text)
returns void
language sql
as $$
  insert into auth.users (id, aud, role, email, email_confirmed_at, raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
  values (tests.id(p_n), 'authenticated', 'authenticated', 'l12-' || p_n || '@l12.test', now(),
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

-- How many rows of p_sql user p_n sees.
create function tests.sees(p_n integer, p_sql text, p_aal text default 'aal2')
returns integer
language sql
as $$ select tests.run(p_n, format('select count(*) from (%s) x', p_sql), p_aal)::integer; $$;

-- Everything p_sql returns to user p_n, as one text (to look for amounts).
create function tests.dump(p_n integer, p_sql text)
returns text
language sql
as $$ select tests.run(p_n, format('select coalesce(string_agg(row_to_json(x)::text, '' ''), '''') from (%s) x', p_sql)); $$;

create table tests.vals (name text primary key, id uuid);
grant select, insert on tests.vals to authenticated;

create function tests.val(p_name text)
returns uuid
language sql
stable
as $$ select id from tests.vals where name = p_name $$;

create function tests.keep(p_name text, p_n integer, p_sql text)
returns void
language sql
as $$ insert into tests.vals values (p_name, tests.run(p_n, p_sql)::uuid); $$;

create function tests.payload(p_city text default 'Monterrey', p_dest text default 'Saltillo', p_days integer default 1)
returns jsonb
language sql
stable
as $$
  select jsonb_build_object(
    'origin', jsonb_build_object('address', 'Av. Constitución 100', 'city', p_city, 'state', 'Nuevo León',
                                 'lat', 25.6866, 'lng', -100.3161),
    'destination', jsonb_build_object('address', 'Blvd. Venustiano Carranza 200', 'city', p_dest,
                                      'state', 'Coahuila', 'lat', 25.4383, 'lng', -100.9737),
    'pickupWindow', jsonb_build_object('start', now() + make_interval(days => p_days),
                                       'end', now() + make_interval(days => p_days, hours => 4)),
    'deliveryWindow', jsonb_build_object('start', now() + make_interval(days => p_days + 1),
                                         'end', now() + make_interval(days => p_days + 1, hours => 6)),
    'cargoType', 'palletized', 'description', 'Tarimas L12', 'weightKg', 8000, 'unitType', 'dry_van',
    'specialRequirements', jsonb_build_array(), 'proposedPriceCents', 1150000
  );
$$;

grant execute on all functions in schema tests to authenticated, anon;

-- ---------------------------------------------------------------------------
-- Fixtures: 1 P principal · 2 A employee with home.view, loads.view and trips.view ·
-- 3 B employee with home.view only · 4 C employee with loads.view (no home.view) ·
-- 5 S client · 6 M carrier (Gerente) · 7 E deactivated employee with the keys
-- ---------------------------------------------------------------------------
select tests.new_user(n, r) from (values
  (1, 'shipper'), (2, 'logistics_employee'), (3, 'logistics_employee'), (4, 'logistics_employee'),
  (5, 'shipper'), (6, 'manager'), (7, 'logistics_employee')) u (n, r);
update public.profiles set role = 'logistics', role_before_logistics = 'shipper' where id = tests.id(1);

insert into public.companies (id, type, legal_name, rfc, status) values
  ('c1020000-0000-4000-8000-000000000005', 'shipper', 'Envíos Inicio SA de CV', 'EIN050505GH5', 'approved'),
  ('c1020000-0000-4000-8000-000000000006', 'carrier', 'Fletes Inicio SA de CV', 'FIN040404CD6', 'approved');
update public.profiles p set company_id = ('c1020000-0000-4000-8000-' || right(p.id::text, 12))::uuid
where p.id in (tests.id(5), tests.id(6));
insert into public.vehicles (id, company_id, kind, plate, unit_type, capacity_kg) values
  ('e1020000-0000-4000-8000-000000000001', 'c1020000-0000-4000-8000-000000000006', 'rigid', 'HL12001', 'dry_van', 30000);
insert into public.documents (company_id, requirement_id, owner_type, owner_id, storage_path, status, expires_at)
select v.company_id, r.id, 'vehicle', v.id, v.company_id || '/vehicle/' || v.id || '/' || gen_random_uuid() || '.pdf',
       'approved', case when r.requires_expiry then now() + interval '1 year' end
from public.vehicles v cross join public.document_requirements r
where v.id = 'e1020000-0000-4000-8000-000000000001'
  and r.owner_type = 'vehicle' and r.is_required and r.archived_at is null;

insert into public.logistics_staff (user_id, invited_by) values
  (tests.id(2), tests.id(1)), (tests.id(3), tests.id(1)), (tests.id(4), tests.id(1)), (tests.id(7), tests.id(1));
insert into public.logistics_permissions (user_id, perm, granted_by) values
  (tests.id(2), 'home.view', tests.id(1)), (tests.id(2), 'loads.view', tests.id(1)), (tests.id(2), 'trips.view', tests.id(1)),
  (tests.id(3), 'home.view', tests.id(1)),
  (tests.id(4), 'loads.view', tests.id(1)),
  (tests.id(7), 'home.view', tests.id(1)), (tests.id(7), 'loads.view', tests.id(1));
update public.logistics_staff set active = false, deactivated_at = now() where user_id = tests.id(7);

-- The numbers the board must show, read straight from the tables.
create function tests.expected(p_what text)
returns bigint
language plpgsql
as $$
declare v bigint;
begin
  v := case p_what
    when 'to_quote' then (select count(*) from public.loads l join public.load_client_prices p on p.load_id = l.id
      where l.brokered and l.archived_at is null and l.status = 'draft' and p.status in ('requested', 'rejected'))
    when 'quotes_waiting' then (select count(*) from public.loads l join public.load_client_prices p on p.load_id = l.id
      where l.brokered and l.archived_at is null and l.status = 'draft' and p.status = 'quoted')
    when 'pending_offers' then (select count(*) from public.offers o join public.loads l on l.id = o.load_id
      where l.brokered and l.archived_at is null and l.status in ('published', 'negotiating')
        and o.status = 'pending' and o.side = 'carrier')
    when 'urgent_loads' then (select count(*) from public.loads l
      where l.brokered and l.archived_at is null and l.status in ('draft', 'published', 'negotiating')
        and l.pickup_window_start < now() + interval '48 hours')
    when 'active_trips' then (select count(*) from public.trips t join public.loads l on l.id = t.load_id and l.brokered
      where t.status not in ('closed', 'cancelled'))
    when 'open_incidents' then (select count(*) from public.incidents i join public.trips t on t.id = i.trip_id
      join public.loads l on l.id = t.load_id and l.brokered where i.status = 'open')
  end;
  return v;
end;
$$;
create temp table before_counts as
select 'to_quote' k, tests.expected('to_quote') v union all
select 'quotes_waiting', tests.expected('quotes_waiting') union all
select 'pending_offers', tests.expected('pending_offers') union all
select 'urgent_loads', tests.expected('urgent_loads');
grant select on before_counts to authenticated;

-- A load to quote (picked up tomorrow: urgent), another one waiting for the
-- client, and a published one with an offer (picked up in five days).
select tests.keep('quote', 5, 'select public.request_brokered_load(tests.payload(), null)');
select tests.keep('waiting', 5, 'select public.request_brokered_load(tests.payload(''Monterrey'', ''Saltillo'', 5), null)');
select tests.run(1, 'select public.admin_quote_brokered_load(tests.val(''waiting''), 1200000, 1080000)');
select tests.keep('pub', 5, 'select public.request_brokered_load(tests.payload(''Monterrey'', ''Saltillo'', 6), null)');
select tests.run(1, 'select public.admin_quote_brokered_load(tests.val(''pub''), 1200000, 1080000)');
select tests.run(5, 'select public.approve_brokered_quote(tests.val(''pub''), 1200000)');
select tests.run(6, 'select public.make_offer(tests.val(''pub''), 1110000, null, ''e1020000-0000-4000-8000-000000000001'')');

-- ---------------------------------------------------------------------------
-- The principal reads every count
-- ---------------------------------------------------------------------------
select is(tests.run(1, 'select to_quote::text from public.logistics_home()'),
  ((select v from before_counts where k = 'to_quote') + 1)::text, 'the principal counts the load to quote');
select is(tests.run(1, 'select quotes_waiting::text from public.logistics_home()'),
  ((select v from before_counts where k = 'quotes_waiting') + 1)::text, 'and the quote waiting for the client');
select is(tests.run(1, 'select pending_offers::text from public.logistics_home()'),
  ((select v from before_counts where k = 'pending_offers') + 1)::text, 'and the pending offer');
select is(tests.run(1, 'select urgent_loads::text from public.logistics_home()'),
  ((select v from before_counts where k = 'urgent_loads') + 1)::text, 'and the urgent load (the others are days away)');
select is(tests.run(1, 'select active_trips::text from public.logistics_home()'), tests.expected('active_trips')::text,
  'the principal counts the active trips');
select is(tests.run(1, 'select open_incidents::text from public.logistics_home()'), tests.expected('open_incidents')::text,
  'and the open incidents');
select is(tests.run(1, 'select count(*)::text from public.logistics_home_urgent_loads(20) where load_id = tests.val(''quote'')'),
  '1', 'the urgent list names the load picked up tomorrow');
select is(tests.run(1, 'select count(*)::text from public.logistics_home_urgent_loads(20) where load_id = tests.val(''pub'')'),
  '0', 'and not the one picked up in six days');

-- ---------------------------------------------------------------------------
-- An employee reads only what their keys open
-- ---------------------------------------------------------------------------
select is(tests.run(2, 'select to_quote::text from public.logistics_home()'),
  tests.expected('to_quote')::text, 'an employee with home.view and loads.view counts the loads');
select is(tests.run(2, 'select active_trips::text from public.logistics_home()'), tests.expected('active_trips')::text,
  'and, with trips.view, the trips');
select is(tests.run(3, 'select (to_quote is null and quotes_waiting is null and pending_offers is null and urgent_loads is null)::text from public.logistics_home()'),
  'true', 'with home.view alone the loads come back null, not zero');
select is(tests.run(3, 'select (active_trips is null and delayed_trips is null and open_incidents is null)::text from public.logistics_home()'),
  'true', 'and so do the trips');
select throws_ok($$ select tests.run(3, 'select * from public.logistics_home_urgent_loads(5)') $$,
  '42501', 'only Logística reads the loads', 'the urgent list needs loads.view too');
select throws_ok($$ select tests.run(4, 'select * from public.logistics_home()') $$,
  '42501', 'only Logística reads the board', 'loads.view without home.view does not open the board');
select throws_ok($$ select tests.run(4, 'select * from public.logistics_home_urgent_loads(5)') $$,
  '42501', 'only Logística reads the loads', 'nor the urgent list');

-- ---------------------------------------------------------------------------
-- Nobody else
-- ---------------------------------------------------------------------------
select throws_ok(format($q$ select tests.run(%s, 'select * from public.logistics_home()') $q$, n),
  '42501', 'only Logística reads the board', label || ' does not read the board')
from (values (5, 'a client'), (6, 'a carrier'), (7, 'a deactivated employee')) x (n, label);
select throws_ok($$ select tests.run(1, 'select * from public.logistics_home()', 'aal1') $$,
  '42501', 'only Logística reads the board', 'the principal needs the second factor');
select throws_ok($$ select tests.run(2, 'select * from public.logistics_home()', 'aal1') $$,
  '42501', 'only Logística reads the board', 'and so does the employee');
select throws_ok($$ select tests.run(1, 'select * from public.logistics_home_urgent_loads(0)') $$,
  '22023', 'invalid page', 'the urgent list has a page size');
select throws_ok($$ select tests.run(1, 'select * from public.logistics_home_urgent_loads(21)') $$,
  '22023', 'invalid page', 'with a limit');
select ok(
  not has_function_privilege('anon', 'public.logistics_home()', 'execute')
  and not has_function_privilege('anon', 'public.logistics_home_urgent_loads(integer)', 'execute')
  and not has_function_privilege('anon', 'public.logistics_home_allowed()', 'execute')
  and has_function_privilege('authenticated', 'public.logistics_home()', 'execute'),
  'anon runs nothing of L12'
);

-- Nothing opened: the tables stay closed to the employee, and the board gives no price.
select is(tests.sees(2, 'select 1 from public.load_client_prices'), 0, 'the board opens no table to an employee');
select is(
  (select count(*)::int from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'public' and p.proname in ('logistics_home', 'logistics_home_urgent_loads')
     and pg_get_function_result(p.oid) ~* 'price|cents|margin'),
  0, 'no price or margin in what the board returns'
);
select ok(
  tests.dump(1, 'select * from public.logistics_home_urgent_loads(20)') !~ '1200000|1080000',
  'the urgent list carries no amount'
);
select is(tests.sees(5, 'select 1 from public.loads where brokered'), 0, 'the client still sees no brokered load but through its own screens');
select is(tests.run(5, 'select count(*)::text from public.client_loads() where id = tests.val(''quote'')'), '1', 'and its own load');

select * from finish();
rollback;
