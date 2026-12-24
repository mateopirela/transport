begin;

create extension if not exists pgtap with schema extensions;

select plan(16);

-- Fixtures (created as the migration/superuser role, bypassing RLS).
-- Users:
--   client_a    -> owns the load
--   client_b    -> unrelated client
--   carrier     -> carrier user
--   logistics   -> logistics team member
insert into auth.users (id, instance_id, aud, role, email)
values
  ('00000000-0000-0000-0000-0000000000a1', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'client_a@urgent.test'),
  ('00000000-0000-0000-0000-0000000000b1', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'client_b@urgent.test'),
  ('00000000-0000-0000-0000-0000000000c1', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'carrier@urgent.test'),
  ('00000000-0000-0000-0000-0000000000d1', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'logistics@urgent.test')
on conflict (id) do nothing;

insert into public.profiles (id, role)
values
  ('00000000-0000-0000-0000-0000000000a1', 'client'),
  ('00000000-0000-0000-0000-0000000000b1', 'client'),
  ('00000000-0000-0000-0000-0000000000c1', 'carrier'),
  ('00000000-0000-0000-0000-0000000000d1', 'logistics')
on conflict (id) do update set role = excluded.role;

insert into public.loads (id, client_id, status)
values ('00000000-0000-0000-0000-00000000f001', '00000000-0000-0000-0000-0000000000a1', 'published');

-- Helper to impersonate an authenticated user.
create or replace function pg_temp.act_as(p_user uuid)
returns void
language plpgsql
as $$
begin
  perform set_config(
    'request.jwt.claims',
    json_build_object('sub', p_user, 'role', 'authenticated')::text,
    true
  );
  perform set_config('request.jwt.claim.sub', p_user::text, true);
  execute 'set local role authenticated';
end;
$$;

grant execute on function pg_temp.act_as(uuid) to public;

-- 1. The RPC exists.
select has_function(
  'public',
  'request_urgent_quote',
  array['uuid'],
  'request_urgent_quote(uuid) exists'
);

-- 2. Anonymous callers are denied.
set local role anon;
select throws_ok(
  $$select public.request_urgent_quote('00000000-0000-0000-0000-00000000f001')$$,
  null::char(5),
  null::text,
  'anonymous caller cannot request an urgent quote'
);
reset role;

-- 3. A different client is denied.
select pg_temp.act_as('00000000-0000-0000-0000-0000000000b1');
select throws_ok(
  $$select public.request_urgent_quote('00000000-0000-0000-0000-00000000f001')$$,
  null::char(5),
  null::text,
  'a client that does not own the load is denied'
);
reset role;

-- 4. A carrier is denied.
select pg_temp.act_as('00000000-0000-0000-0000-0000000000c1');
select throws_ok(
  $$select public.request_urgent_quote('00000000-0000-0000-0000-00000000f001')$$,
  null::char(5),
  null::text,
  'a carrier cannot request an urgent quote'
);
reset role;

-- 5. Logistics is denied (only the owning client may request).
select pg_temp.act_as('00000000-0000-0000-0000-0000000000d1');
select throws_ok(
  $$select public.request_urgent_quote('00000000-0000-0000-0000-00000000f001')$$,
  null::char(5),
  null::text,
  'logistics cannot request an urgent quote on behalf of the client'
);
reset role;

-- 6. Denied calls left no trace on the load.
select is(
  (select urgent_quote_requested_at from public.loads where id = '00000000-0000-0000-0000-00000000f001'),
  null::timestamptz,
  'denied calls do not set urgent_quote_requested_at'
);

-- 7. Denied calls created no notifications.
select is(
  (select count(*)::int from public.notifications where type = 'urgent_quote_requested'),
  0,
  'denied calls do not create notifications'
);

-- 8. The owning client can request an urgent quote.
select pg_temp.act_as('00000000-0000-0000-0000-0000000000a1');
select lives_ok(
  $$select public.request_urgent_quote('00000000-0000-0000-0000-00000000f001')$$,
  'the owning client can request an urgent quote'
);
reset role;

-- 9. The request is recorded on the load.
select isnt(
  (select urgent_quote_requested_at from public.loads where id = '00000000-0000-0000-0000-00000000f001'),
  null::timestamptz,
  'urgent_quote_requested_at is set'
);

-- 10. The requester is recorded.
select is(
  (select urgent_quote_requested_by from public.loads where id = '00000000-0000-0000-0000-00000000f001'),
  '00000000-0000-0000-0000-0000000000a1'::uuid,
  'urgent_quote_requested_by is the owning client'
);

-- 11. Logistics receives the priority notification.
select is(
  (select count(*)::int
     from public.notifications
    where user_id = '00000000-0000-0000-0000-0000000000d1'
      and type = 'urgent_quote_requested'),
  1,
  'logistics user receives one urgent_quote_requested notification'
);

-- 12. Carriers and clients do not receive the logistics notification.
select is(
  (select count(*)::int
     from public.notifications
    where user_id in (
      '00000000-0000-0000-0000-0000000000a1',
      '00000000-0000-0000-0000-0000000000b1',
      '00000000-0000-0000-0000-0000000000c1'
    )
      and type = 'urgent_quote_requested'),
  0,
  'non-logistics users do not receive urgent_quote_requested notifications'
);

-- Snapshot the state before the second call.
create temp table urgent_before as
select urgent_quote_requested_at as requested_at,
       urgent_quote_requested_by as requested_by
  from public.loads
 where id = '00000000-0000-0000-0000-00000000f001';
grant select on urgent_before to public;

-- 13. A second call by the owner is a no-op and does not fail.
select pg_temp.act_as('00000000-0000-0000-0000-0000000000a1');
select lives_ok(
  $$select public.request_urgent_quote('00000000-0000-0000-0000-00000000f001')$$,
  'a second request is idempotent and does not raise'
);
reset role;

-- 14. The original timestamp is preserved.
select is(
  (select urgent_quote_requested_at from public.loads where id = '00000000-0000-0000-0000-00000000f001'),
  (select requested_at from urgent_before),
  'second call does not change urgent_quote_requested_at'
);

-- 15. The original requester is preserved.
select is(
  (select urgent_quote_requested_by from public.loads where id = '00000000-0000-0000-0000-00000000f001'),
  (select requested_by from urgent_before),
  'second call does not change urgent_quote_requested_by'
);

-- 16. No duplicate notification is created.
select is(
  (select count(*)::int
     from public.notifications
    where user_id = '00000000-0000-0000-0000-0000000000d1'
      and type = 'urgent_quote_requested'),
  1,
  'second call does not create a duplicate notification'
);

select * from finish();

rollback;