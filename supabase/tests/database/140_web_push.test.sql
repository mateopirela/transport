-- M4 · Browser notifications of Logística (M-D2, N-D6), database:
--   * the table: RLS (own rows only), no direct write, the keys are not readable;
--   * register: only Logística with the second factor and a live session; only
--     the push services of the browsers (SSRF); a browser of another account
--     moves only with its own keys; 10 browsers per account;
--   * unregister: one's own, or with the browser's secret;
--   * two accounts in one browser, and the sign-out: the dispatcher sends
--     nothing to the first one's browser afterwards;
--   * the channel: claim, routing by permission, deactivation, at most once,
--     retry, and an older dispatcher that does not know it.
begin;
create extension if not exists pgtap with schema extensions;

select plan(54);

create schema tests;
grant usage on schema tests to authenticated, anon;

create function tests.id(p_n integer)
returns uuid
language sql
immutable
as $$ select ('a1400000-0000-4000-8000-' || lpad(p_n::text, 12, '0'))::uuid $$;

-- The Auth session of user p_n.
create function tests.sid(p_n integer)
returns uuid
language sql
immutable
as $$ select ('51400000-0000-4000-8000-' || lpad(p_n::text, 12, '0'))::uuid $$;

create function tests.new_user(p_n integer, p_role text)
returns void
language sql
as $$
  insert into auth.users (id, aud, role, email, email_confirmed_at, raw_user_meta_data, created_at, updated_at)
  values (tests.id(p_n), 'authenticated', 'authenticated', 'm4-' || p_n || '@m4.test', now(),
          jsonb_build_object('role', p_role, 'phone', '+525500000000', 'full_name', 'Prueba ' || p_n), now(), now());
  insert into auth.sessions (id, user_id, created_at, updated_at) values (tests.sid(p_n), tests.id(p_n), now(), now());
$$;

-- Runs p_sql as user p_n in their session and returns its first value.
create function tests.run(p_n integer, p_sql text, p_aal text default 'aal2')
returns text
language plpgsql
as $$
declare
  v text;
begin
  perform set_config('request.jwt.claims',
    jsonb_build_object('sub', tests.id(p_n), 'role', 'authenticated', 'aal', p_aal, 'session_id', tests.sid(p_n))::text, true);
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

-- The browser p_b: its endpoint, key and secret.
create function tests.endpoint(p_b text)
returns text
language sql
immutable
as $$ select 'https://fcm.googleapis.com/fcm/send/' || p_b $$;
create function tests.key(p_b text)
returns text
language sql
immutable
as $$ select 'B' || rpad(p_b, 86, 'k') $$;
create function tests.secret(p_b text)
returns text
language sql
immutable
as $$ select rpad(p_b, 22, 's') $$;

create function tests.register(p_n integer, p_b text, p_aal text default 'aal2')
returns text
language sql
as $$
  select tests.run(p_n, format('select public.register_web_push_subscription(%L, %L, %L)',
                               tests.endpoint(p_b), tests.key(p_b), tests.secret(p_b)), p_aal)
$$;

-- Whose the browser p_b is (as the owner of the table).
create function tests.owner_of(p_b text)
returns uuid
language sql
as $$ select user_id from public.web_push_subscriptions where endpoint = tests.endpoint(p_b) $$;

create function tests.claim()
returns table (id uuid, user_id uuid, type public.notification_type, attempt integer, web_push_pending boolean, browsers text[])
language plpgsql
as $$
begin
  perform set_config('request.jwt.claims', '{"role": "service_role"}', true);
  set local role service_role;
  return query
  select c.id, c.user_id, c.type, c.attempt, c.web_push_pending,
         array(select replace(b ->> 'endpoint', 'https://fcm.googleapis.com/fcm/send/', '')
               from jsonb_array_elements(c.web_push_subscriptions) b order by 1)
  from public.claim_notifications(500, 60) c;
  reset role;
end;
$$;

create function tests.record(p_results jsonb)
returns integer
language plpgsql
as $$
declare
  v integer;
begin
  perform set_config('request.jwt.claims', '{"role": "service_role"}', true);
  set local role service_role;
  v := public.record_notification_dispatch(p_results);
  reset role;
  return v;
end;
$$;

create function tests.notify(p_n integer, p_type text)
returns void
language sql
as $$ insert into public.notifications (user_id, type, data) values (tests.id(p_n), p_type::public.notification_type, '{}') $$;

grant execute on all functions in schema tests to authenticated, anon;

-- 1 P principal · 2 L employee with loads.view · 3 D employee with
-- directory.view · 4 X deactivated employee · 5 S client · 6 G Gerente · 7 admin
select tests.new_user(n, r) from (values
  (1, 'shipper'), (2, 'logistics_employee'), (3, 'logistics_employee'), (4, 'logistics_employee'),
  (5, 'shipper'), (6, 'manager'), (7, 'shipper')) u (n, r);
update public.profiles set role = 'logistics', role_before_logistics = 'shipper' where id = tests.id(1);
update public.profiles set role = 'admin' where id = tests.id(7);
insert into public.logistics_staff (user_id, active, deactivated_at) values
  (tests.id(2), true, null), (tests.id(3), true, null), (tests.id(4), false, now());
insert into public.logistics_permissions (user_id, perm) values
  (tests.id(2), 'loads.view'), (tests.id(3), 'directory.view');
delete from public.notifications;

-- ---------------------------------------------------------------------------
-- The endpoint (SSRF)
-- ---------------------------------------------------------------------------
select ok(public.is_web_push_endpoint(e), 'accepted: ' || e)
from (values
  ('https://fcm.googleapis.com/fcm/send/abc:APA91b_x-1'),
  ('https://updates.push.services.mozilla.com/wpush/v2/gAAAA_x-1'),
  ('https://web.push.apple.com/QGuQ_x-1'),
  ('https://wns2-par02p.notify.windows.com/w/?token=BQY%2fAA%3d')) v(e);
select ok(not public.is_web_push_endpoint(e), 'refused: ' || coalesce(e, 'null'))
from (values
  (null),
  ('http://fcm.googleapis.com/fcm/send/x'),
  ('https://169.254.169.254/latest/meta-data'),
  ('https://localhost/x'),
  ('https://fcm.googleapis.com.evil.test/x'),
  ('https://fcm.googleapis.com@evil.test/x'),
  ('https://fcm.googleapis.com:8443/x'),
  ('https://evil.test/?https://fcm.googleapis.com/x'),
  ('https://evil.test/a.notify.windows.com/x'),
  ('https://fcm.googleapis.com/x' || chr(10) || 'y')) v(e);

-- ---------------------------------------------------------------------------
-- Who registers
-- ---------------------------------------------------------------------------
select lives_ok($$ select tests.register(1, 'P1') $$, 'the principal registers a browser');
select lives_ok($$ select tests.register(2, 'L1') $$, 'and so does an active employee');
select throws_ok($$ select tests.register(1, 'P2', 'aal1') $$, '42501', null, 'not without the second factor (principal)');
select throws_ok($$ select tests.register(2, 'L2', 'aal1') $$, '42501', null, 'not without the second factor (employee)');
select throws_ok($$ select tests.register(4, 'X1') $$, '42501', null, 'not a deactivated employee');
select throws_ok($$ select tests.register(5, 'S1') $$, '42501', null, 'not a client (N-D6)');
select throws_ok($$ select tests.register(6, 'G1') $$, '42501', null, 'not a carrier');
select throws_ok($$ select tests.register(7, 'A1') $$, '42501', null, 'not the admin');
select throws_ok(
  format('select tests.run(1, %L)', format('select public.register_web_push_subscription(%L, %L, %L)',
    'https://internal.test/x', tests.key('P3'), tests.secret('P3'))),
  '22023', null, 'an address that is not a push service is refused');
select throws_ok(
  format('select tests.run(1, %L)', format('select public.register_web_push_subscription(%L, %L, %L)',
    tests.endpoint('P3'), 'short', tests.secret('P3'))),
  '22023', null, 'a malformed key is refused');

-- ---------------------------------------------------------------------------
-- The table
-- ---------------------------------------------------------------------------
select is(tests.run(1, 'select count(*) from public.web_push_subscriptions'), '1', 'each account reads its own browsers');
select is(tests.run(5, 'select count(*) from public.web_push_subscriptions'), '0', 'and nobody else''s');
select throws_ok($$ select tests.run(1, 'select auth_secret from public.web_push_subscriptions') $$, '42501', null,
  'the keys are never read back');
select throws_ok(
  format('select tests.run(1, %L)', format('insert into public.web_push_subscriptions (user_id, endpoint, p256dh, auth_secret) values (%L, %L, %L, %L)',
    tests.id(1), tests.endpoint('P9'), tests.key('P9'), tests.secret('P9'))),
  '42501', null, 'no direct insert');
select ok(
  not has_any_column_privilege('authenticated', 'public.web_push_subscriptions', 'insert, update')
  and not has_table_privilege('authenticated', 'public.web_push_subscriptions', 'delete')
  and not has_any_column_privilege('anon', 'public.web_push_subscriptions', 'select, insert, update'),
  'no client writes the table, anon does not read it');
select ok(
  not has_function_privilege('anon', 'public.register_web_push_subscription(text, text, text)', 'execute')
  and not has_function_privilege('anon', 'public.unregister_web_push_subscription(text, text)', 'execute')
  and not has_function_privilege('authenticated', 'public.delete_web_push_subscriptions(uuid[])', 'execute')
  and not has_function_privilege('authenticated', 'public.claim_notifications(integer, integer)', 'execute')
  and has_function_privilege('service_role', 'public.claim_notifications(integer, integer)', 'execute'),
  'the RPCs keep their grants');

-- ---------------------------------------------------------------------------
-- Two accounts in one browser
-- ---------------------------------------------------------------------------
select throws_ok(
  format('select tests.run(2, %L)', format('select public.register_web_push_subscription(%L, %L, %L)',
    tests.endpoint('P1'), tests.key('zz'), tests.secret('zz'))),
  '42501', null, 'knowing an endpoint does not take the browser of another account');
select tests.run(2, format('select public.unregister_web_push_subscription(%L, %L)', tests.endpoint('P1'), tests.secret('zz')));
select is(tests.owner_of('P1'), tests.id(1), 'nor does it turn its notices off');

-- L signs in where P was: the web removes P's subscription with the secret of the browser.
select tests.run(2, format('select public.unregister_web_push_subscription(%L, %L)', tests.endpoint('P1'), tests.secret('P1')));
select is(tests.owner_of('P1'), null, 'the next account of the browser removes the subscription left in it');
select tests.notify(1, 'brokered_load_requested'), tests.notify(2, 'brokered_load_requested');
select results_eq(
  $$ select user_id, browsers from tests.claim() order by user_id $$,
  $$ values (tests.id(1), '{}'::text[]), (tests.id(2), '{L1}'::text[]) $$,
  'so the notices of the first account go to no browser, and the second gets only its own');
delete from public.notifications;

-- The same browser turned on by the second account while the first row is still there.
select tests.register(1, 'P1');
select tests.register(2, 'P1');
select is(tests.owner_of('P1'), tests.id(2), 'with its own keys, the browser moves to the account that turned it on');
select is((select count(*)::integer from public.web_push_subscriptions where endpoint = tests.endpoint('P1')), 1,
  'and is never in two accounts');

-- ---------------------------------------------------------------------------
-- Signing out: the session is gone even if the web could not delete the row
-- ---------------------------------------------------------------------------
select tests.register(1, 'P1');
select tests.notify(1, 'brokered_load_requested');
delete from auth.sessions where id = tests.sid(1);
select results_eq($$ select browsers from tests.claim() $$, $$ values ('{}'::text[]) $$, 'after the sign-out nothing is sent');
select is(tests.owner_of('P1'), null, 'and the browser is forgotten');
select throws_ok($$ select tests.register(1, 'P1') $$, '42501', 'the session ended', 'a token that outlives its session registers nothing');
select set_config('request.jwt.claims', jsonb_build_object('sub', tests.id(1), 'role', 'authenticated', 'aal', 'aal2')::text, true);
select throws_ok(
  $$ select public.register_web_push_subscription('https://fcm.googleapis.com/fcm/send/no-session', 'B' || repeat('A', 86), repeat('A', 22)) $$,
  '42501', 'the session ended', 'a token that names no session registers nothing'
);
select set_config('request.jwt.claims', '', true);
insert into auth.sessions (id, user_id, created_at, updated_at) values (tests.sid(1), tests.id(1), now(), now());
select tests.register(1, 'P1');
delete from public.notifications;

-- ---------------------------------------------------------------------------
-- Permissions and deactivation
-- ---------------------------------------------------------------------------
select tests.register(3, 'D1');
select tests.notify(2, 'brokered_load_requested'), tests.notify(3, 'brokered_load_requested'), tests.notify(3, 'document_expiring'),
       tests.notify(1, 'freight_overdue');
select results_eq(
  $$ select user_id, type::text, browsers from tests.claim() order by user_id, type::text $$,
  $$ values (tests.id(1), 'freight_overdue', '{P1}'::text[]), (tests.id(2), 'brokered_load_requested', '{L1}'::text[]),
            (tests.id(3), 'document_expiring', '{D1}'::text[]) $$,
  'each employee gets only the notices their permissions open');
delete from public.notifications;

select tests.notify(3, 'document_expiring');
select tests.run(1, format('select public.deactivate_logistics_employee(%L)', tests.id(3)));
select is((select count(*)::integer from public.web_push_subscriptions where user_id = tests.id(3)), 0,
  'deactivating an employee forgets their browsers');
select is_empty($$ select * from tests.claim() $$, 'and the notice that waited is not sent');
delete from public.notifications;

-- A client: even with a row of its own (never through the RPC), nothing.
insert into public.web_push_subscriptions (user_id, session_id, endpoint, p256dh, auth_secret)
values (tests.id(5), tests.sid(5), tests.endpoint('S1'), tests.key('S1'), tests.secret('S1')),
       (tests.id(7), tests.sid(7), tests.endpoint('A1'), tests.key('A1'), tests.secret('A1'));
select tests.notify(5, 'brokered_load_quoted'), tests.notify(7, 'brokered_load_requested');
select results_eq($$ select distinct browsers from tests.claim() $$, $$ values ('{}'::text[]) $$, 'a client or an admin never gets one');
delete from public.notifications;

-- ---------------------------------------------------------------------------
-- The channel: at most once, retried on its own
-- ---------------------------------------------------------------------------
select tests.notify(1, 'brokered_load_requested');
create temp table c1 as select * from tests.claim();
select is(tests.record((select jsonb_build_array(jsonb_build_object('id', id, 'attempt', attempt, 'push', 'skipped', 'email', 'sent', 'web_push', 'retry')) from c1)),
  1, 'a temporary failure of the channel is recorded');
select results_eq(
  $$ select push_state, email_state, web_push_state, dispatched_at is null, dispatch_retry_at > now() from public.notifications $$,
  $$ values ('skipped', 'sent', null::text, true, true) $$, 'only that channel waits for the retry');
update public.notifications set dispatch_retry_at = null;
create temp table c2 as select * from tests.claim();
select results_eq($$ select web_push_pending, browsers from c2 $$, $$ values (true, '{P1}'::text[]) $$, 'the retry sends it again');
-- The run dies here: the next claim does not repeat it.
update public.notifications set dispatch_retry_at = null;
create temp table c3 as select * from tests.claim();
select results_eq($$ select web_push_pending, browsers from c3 $$, $$ values (false, '{}'::text[]) $$, 'a run that died does not send it twice');
select is((select web_push_state from public.notifications), 'unknown', 'its result stays unknown');
delete from public.notifications;

select tests.notify(1, 'brokered_load_requested');
select is(
  tests.record((select jsonb_build_array(jsonb_build_object('id', id, 'attempt', attempt, 'push', 'skipped', 'email', 'sent')) from tests.claim())),
  1, 'a dispatcher that does not know the channel still records');
select results_eq($$ select web_push_state, dispatched_at is not null from public.notifications $$, $$ values ('skipped', true) $$,
  'and the notification is closed');
select throws_ok(
  $$ select tests.record('[{"id": "a1400000-0000-4000-8000-000000000001", "attempt": 1, "push": "sent", "email": "sent", "web_push": "x"}]') $$,
  '22023', null, 'an unknown outcome is refused');

-- ---------------------------------------------------------------------------
-- Limits and roles
-- ---------------------------------------------------------------------------
reset role;
select tests.register(1, 'many' || n) from generate_series(1, 12) n;
select is((select count(*)::integer from public.web_push_subscriptions where user_id = tests.id(1)), 10, 'an account keeps its 10 most recent browsers');
select tests.run(7, format('select public.admin_set_logistics(%L, false)', tests.id(1)));
select is((select count(*)::integer from public.web_push_subscriptions where user_id = tests.id(1)), 0,
  'the former principal keeps none');

select * from finish();
rollback;
