-- Operator invitations with Cognito (AWS22), concurrency with dblink as in
-- supabase/tests/database/30_invitations_concurrency.test.sql:
--   1. cancelling an attempt whose redemption is still running waits for it:
--      committed, the account stays; rolled back, it may go;
--   2. two phones redeem the same link at once: one account, never two.
-- The sessions need committed fixtures: created and deleted here.
begin;
create extension if not exists pgtap with schema extensions;
create extension if not exists dblink with schema extensions;

select plan(10);

create schema tests;
create function tests.connect(p_conn text) returns integer language plpgsql as $$
declare v_pid integer;
begin
  perform extensions.dblink_connect(p_conn, format(
    'host=%s port=%s dbname=%s user=postgres password=postgres',
    host(inet_server_addr()), inet_server_port(), current_database()));
  select pid into v_pid from extensions.dblink(p_conn, 'select pg_backend_pid()') as t(pid integer);
  return v_pid;
end;
$$;
create function tests.begin_service(p_conn text) returns void language plpgsql as $$
begin
  perform extensions.dblink_exec(p_conn, 'begin');
  perform extensions.dblink_exec(p_conn, 'set local lock_timeout = ''15s''');
  perform extensions.dblink_exec(p_conn, 'set local role service_role');
  perform extensions.dblink_exec(p_conn, 'set local request.jwt.claims = ''{"role": "service_role"}''');
end;
$$;
create function tests.wait_until_blocked(p_pid integer) returns boolean language plpgsql as $$
begin
  for i in 1..200 loop
    if cardinality(pg_blocking_pids(p_pid)) > 0 then return true; end if;
    perform pg_sleep(0.05);
  end loop;
  return false;
end;
$$;
create function tests.user_id(n integer) returns uuid language sql immutable as $$
  select ('b2230000-0000-4000-8000-00000000000' || n)::uuid
$$;
create function tests.email(n integer) returns text language sql immutable as $$
  select '52812300000' || n || '@tel.transport.invalid'
$$;
-- The redemption of attempt n with a link, as a statement.
create function tests.redeem(n integer, p_link text) returns text language sql immutable as $$
  select format(
    'select public.redeem_operator_invitation_cognito_service(%L, %L, %L, %L, %L)::text',
    rpad(p_link, 43, 'y'), tests.user_id(n), repeat(n::text, 64), 'Operador', '+52812300000' || n)
$$;
create function tests.cancel(n integer) returns text language sql immutable as $$
  select format('select public.cancel_cognito_operator_service(%L, %L, %L)',
    tests.user_id(n), tests.email(n), repeat(n::text, 64))
$$;
create function tests.cleanup() returns void language sql as $$
  select extensions.dblink_exec('setup', $sql$
    delete from public.invitations where company_id = 'b2230000-0000-4000-8000-0000000000c1';
    delete from public.operators where company_id = 'b2230000-0000-4000-8000-0000000000c1';
    delete from public.operator_provisioning_tickets where email like '52812300000%';
    delete from auth.users where id::text like 'b2230000-0000-4000-8000-00000000000%';
    delete from public.companies where id = 'b2230000-0000-4000-8000-0000000000c1';
  $sql$);
$$;

create temporary table pids as
select tests.connect('setup') as setup, tests.connect('s1') as s1, tests.connect('s2') as s2;
select tests.cleanup();
select extensions.dblink_exec('setup', $sql$
  insert into public.companies (id, type, legal_name, rfc)
  values ('b2230000-0000-4000-8000-0000000000c1', 'carrier', 'AWS22 Concurrencia', 'AWC221201AB2');
  insert into public.invitations (company_id, kind, business_unit_ids, token_hash, expires_at)
  select b.company_id, 'operator', array[b.id], extensions.digest(rpad(l, 43, 'y'), 'sha256'), now() + interval '1 day'
  from public.business_units b, unnest(array['a', 'b', 'c']) l
  where b.company_id = 'b2230000-0000-4000-8000-0000000000c1';
$sql$);
select extensions.dblink_exec('setup', format(
  $sql$ insert into public.operator_provisioning_tickets (email, nonce_hash, expires_at)
        values (%L, extensions.digest(%L, 'sha256'), now() + interval '5 minutes') $sql$,
  tests.email(n), repeat(n::text, 64))) from generate_series(1, 4) n;

-- 1a. The redemption commits while the cancellation waits.
select tests.begin_service('s1');
select lives_ok($$ select * from extensions.dblink('s1', tests.redeem(1, 'a')) as t(r text) $$, 'redeemed, not committed yet');
select tests.begin_service('s2');
select extensions.dblink_send_query('s2', tests.cancel(1));
select ok(tests.wait_until_blocked((select s2 from pids)), 'cancelling waits for the redemption');
select extensions.dblink_exec('s1', 'commit');
select is((select r from extensions.dblink_get_result('s2') as t(r boolean)), false, 'it committed: the account stays');
select * from extensions.dblink_get_result('s2') as t(r boolean);
select extensions.dblink_exec('s2', 'commit');

-- 1b. It rolls back.
select tests.begin_service('s1');
select * from extensions.dblink('s1', tests.redeem(2, 'b')) as t(r text);
select tests.begin_service('s2');
select extensions.dblink_send_query('s2', tests.cancel(2));
select ok(tests.wait_until_blocked((select s2 from pids)), 'cancelling waits again');
select extensions.dblink_exec('s1', 'rollback');
select is((select r from extensions.dblink_get_result('s2') as t(r boolean)), true, 'it did not: the account may go');
select * from extensions.dblink_get_result('s2') as t(r boolean);
select extensions.dblink_exec('s2', 'commit');
select tests.begin_service('s1');
select throws_ok($$ select * from extensions.dblink('s1', tests.redeem(2, 'b')) as t(r text) $$, '42501', null,
  'and a redemption that arrives after that is refused');
select extensions.dblink_exec('s1', 'rollback');

-- 2. One link, two phones.
select tests.begin_service('s1');
select * from extensions.dblink('s1', tests.redeem(3, 'c')) as t(r text);
select tests.begin_service('s2');
select extensions.dblink_send_query('s2', tests.redeem(4, 'c'));
select ok(tests.wait_until_blocked((select s2 from pids)), 'the second redemption of a link waits for the first');
select extensions.dblink_exec('s1', 'commit');
select throws_ok($$ select * from extensions.dblink_get_result('s2') as t(r text) $$, '22023', null,
  'and is refused: single use');
select * from extensions.dblink_get_result('s2', false) as t(r text);
select extensions.dblink_exec('s2', 'rollback');
select is((select n from extensions.dblink('setup', 'select count(*) from public.operators where company_id = ''b2230000-0000-4000-8000-0000000000c1''') as t(n bigint)),
  2::bigint, 'one operator per link');
select is((select n from extensions.dblink('setup', format('select count(*) from auth.users where id = %L', tests.user_id(4))) as t(n bigint)),
  0::bigint, 'the one refused left no account');

select tests.cleanup();
select extensions.dblink_disconnect(c) from unnest(array['s1', 's2', 'setup']) c;
select * from finish();
rollback;
