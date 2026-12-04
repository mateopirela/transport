-- T1 · Own business units under concurrency (D19-E1), with two real sessions
-- (dblink) and committed fixtures, as 35_manager_company_concurrency:
--   1. the Gerente gives two coordinators the company's INTERNAL unit at
--      once (two tabs): the second call waits for the first on the unit's
--      row and both go through. No deadlock: set_coordinator_units turns the
--      unit into a regular one before it takes its shared lock;
--   2. the Gerente registers the first two business units at once: the first
--      call absorbs the internal unit, the second waits for it and inserts
--      its own row. One unit each, no internal unit left, nothing lost.
begin;
create extension if not exists pgtap with schema extensions;
create extension if not exists dblink with schema extensions;

select plan(11);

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

create table tests.pids (conn text primary key, pid integer not null);

create function tests.connect(p_conn text)
returns void
language sql
as $$
  select extensions.dblink_connect(p_conn, tests.conninfo());
  insert into tests.pids
  select p_conn, pid from extensions.dblink(p_conn, 'select pg_backend_pid()') as t(pid integer);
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

create function tests.peek(p_sql text)
returns text
language sql
as $$ select v from extensions.dblink('setup', p_sql) as t(v text) $$;

create function tests.cleanup()
returns void
language sql
as $$
  select extensions.dblink_exec('setup', $sql$
    delete from public.vehicles where company_id::text like 'c7800000-%';
    delete from public.business_unit_coordinators where company_id::text like 'c7800000-%';
    delete from auth.users where id::text like 'a7800000-%';
    delete from public.companies where id::text like 'c7800000-%';
  $sql$);
$$;

select tests.connect('setup');
select tests.connect('s1');
select tests.connect('s2');
select tests.cleanup();

-- Fixtures: two carriers that registered no business unit. F: manager M
-- (...02), coordinators A (...03) and B (...04), a unit in the internal
-- unit. G: manager N (...05), a unit in the internal unit.
select extensions.dblink_exec('setup', $sql$
  insert into auth.users (id, aud, role, email, email_confirmed_at, raw_user_meta_data, created_at, updated_at)
  select id, 'authenticated', 'authenticated', id::text || '@t1buc.test', now(),
         jsonb_build_object('role', role, 'phone', '+525500000000'), now(), now()
  from (values
    ('a7800000-0000-4000-8000-000000000002'::uuid, 'manager'),
    ('a7800000-0000-4000-8000-000000000003', 'coordinator'),
    ('a7800000-0000-4000-8000-000000000004', 'coordinator'),
    ('a7800000-0000-4000-8000-000000000005', 'manager')) as u(id, role);
  insert into public.companies (id, type, legal_name, rfc, status) values
    ('c7800000-0000-4000-8000-000000000002', 'carrier', 'Fletes Tau SA de CV', 'FTA080808AA8', 'approved'),
    ('c7800000-0000-4000-8000-000000000003', 'carrier', 'Fletes Ípsilon SA de CV', 'FIP080808AA8', 'approved');
  update public.profiles set company_id = 'c7800000-0000-4000-8000-000000000002'
  where id in ('a7800000-0000-4000-8000-000000000002', 'a7800000-0000-4000-8000-000000000003',
               'a7800000-0000-4000-8000-000000000004');
  update public.profiles set company_id = 'c7800000-0000-4000-8000-000000000003'
  where id = 'a7800000-0000-4000-8000-000000000005';
  insert into public.vehicles (id, company_id, kind, plate, unit_type, capacity_kg) values
    ('e7800000-0000-4000-8000-000000000001', 'c7800000-0000-4000-8000-000000000002', 'rigid', 'TBC7801', 'dry_van', 30000),
    ('e7800000-0000-4000-8000-000000000002', 'c7800000-0000-4000-8000-000000000003', 'rigid', 'TBC7802', 'dry_van', 30000);
$sql$);

create table tests.vals as
select 'f_internal' as name, tests.peek($sql$
  select id::text from public.business_units where company_id = 'c7800000-0000-4000-8000-000000000002' and is_default
$sql$)::uuid as id
union all
select 'g_internal', tests.peek($sql$
  select id::text from public.business_units where company_id = 'c7800000-0000-4000-8000-000000000003' and is_default
$sql$)::uuid;

-- ---------------------------------------------------------------------------
-- 1. Two coordinators are given the internal unit at once
-- ---------------------------------------------------------------------------
select tests.begin_as('s1', 'a7800000-0000-4000-8000-000000000002');
select lives_ok(
  format($$ select * from extensions.dblink('s1', %L) as t(r text) $$, format(
    'select public.set_coordinator_units(%L, array[%L]::uuid[])::text',
    'a7800000-0000-4000-8000-000000000003', (select id from tests.vals where name = 'f_internal'))),
  'the Gerente gives the Coordinador A the internal unit (not committed yet)'
);
select tests.begin_as('s2', 'a7800000-0000-4000-8000-000000000002');
select extensions.dblink_send_query('s2', format(
  'select public.set_coordinator_units(%L, array[%L]::uuid[])::text',
  'a7800000-0000-4000-8000-000000000004', (select id from tests.vals where name = 'f_internal')));
select ok(tests.wait_until_blocked('s2'),
  'giving it to the Coordinador B from another tab waits for the first on the unit''s row');
select extensions.dblink_exec('s1', 'commit');
select lives_ok(
  $$ select * from extensions.dblink_get_result('s2') as t(r text) $$,
  'then it goes through: no deadlock'
);
select * from extensions.dblink_get_result('s2', false) as t(r text);
select extensions.dblink_exec('s2', 'commit');
select is(
  tests.peek($sql$
    select concat_ws(',', b.name, b.is_default, (select count(*) from public.business_unit_coordinators bc
                                                 where bc.business_unit_id = b.id))
    from public.business_units b where b.company_id = 'c7800000-0000-4000-8000-000000000002'
  $sql$),
  'Principal,f,2', 'the unit is a regular one now and both coordinators run it'
);
select is(
  tests.peek($sql$
    select count(*)::text from public.vehicles v
    join public.business_units b on b.id = v.business_unit_id and b.archived_at is null
    where v.company_id = 'c7800000-0000-4000-8000-000000000002'
  $sql$),
  '1', 'and its unit is still in it'
);

-- ---------------------------------------------------------------------------
-- 2. The first two business units are registered at once
-- ---------------------------------------------------------------------------
select tests.begin_as('s1', 'a7800000-0000-4000-8000-000000000005');
select is(
  (select r from extensions.dblink('s1', $sql$ select public.create_business_unit('Norte')::text $sql$) as t(r text))::uuid,
  (select id from tests.vals where name = 'g_internal'),
  'the first call absorbs the internal unit (not committed yet)'
);
select tests.begin_as('s2', 'a7800000-0000-4000-8000-000000000005');
select extensions.dblink_send_query('s2', $sql$ select public.create_business_unit('Sur')::text $sql$);
select ok(tests.wait_until_blocked('s2'), 'the second call waits for it on the internal unit''s row');
select extensions.dblink_exec('s1', 'commit');
select isnt(
  (select r from extensions.dblink_get_result('s2') as t(r text))::uuid,
  (select id from tests.vals where name = 'g_internal'),
  'then it finds no internal unit left and inserts its own row'
);
select * from extensions.dblink_get_result('s2', false) as t(r text);
select extensions.dblink_exec('s2', 'commit');
select is(
  tests.peek($sql$
    select string_agg(b.name || ':' || b.is_default, ',' order by b.name)
    from public.business_units b
    where b.company_id = 'c7800000-0000-4000-8000-000000000003' and b.archived_at is null
  $sql$),
  'Norte:false,Sur:false', 'the company has its two units and no internal one'
);
select is(
  tests.peek($sql$
    select b.name from public.vehicles v join public.business_units b on b.id = v.business_unit_id
    where v.company_id = 'c7800000-0000-4000-8000-000000000003'
  $sql$),
  'Norte', 'the unit that was in the internal unit is in the one that absorbed it'
);

select tests.cleanup();
select is(
  tests.peek($sql$ select count(*)::text from public.companies where id::text like 'c7800000-%' $sql$),
  '0', 'the committed fixtures are gone'
);

select extensions.dblink_disconnect('s1');
select extensions.dblink_disconnect('s2');
select extensions.dblink_disconnect('setup');

select * from finish();
rollback;
