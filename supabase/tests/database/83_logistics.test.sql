-- W2 · Logística: every load of a client goes through JP (D39-E1):
--   * the role: nobody signs up with it; only an admin gives and takes it
--     (audited), only to an account without a company, and taking it gives
--     back the previous role;
--   * everything it can do asks for the second factor (aal2, D46);
--   * the whole flow: the client sends the load, logistics quotes it, the
--     client accepts and the load is published, logistics negotiates and
--     contracts; the notices go to logistics and to the admins;
--   * logistics reads only what is brokered: no direct load, negotiation,
--     offer or trip, no document, company, user, setting of money, audit log,
--     Cobranza or Cartera; nor does it run what is the admin's;
--   * publish_load is closed to the clients (stable detail) unless
--     loads.direct_publishing is on; the loads already published go on;
--   * a client sends its own draft to the platform (request_brokered_draft).
-- The same role against every table and RPC: supabase/seed-tests/security_matrix.
begin;
create extension if not exists pgtap with schema extensions;

select plan(97);

-- ---------------------------------------------------------------------------
-- Helpers (rolled back with the transaction)
-- ---------------------------------------------------------------------------
create schema tests;
grant usage on schema tests to authenticated, anon;

create function tests.id(p_n integer)
returns uuid
language sql
immutable
as $$ select ('a8300000-0000-4000-8000-' || lpad(p_n::text, 12, '0'))::uuid $$;

create function tests.new_user(p_n integer, p_role text)
returns void
language sql
as $$
  insert into auth.users (id, aud, role, email, email_confirmed_at, raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
  values (tests.id(p_n), 'authenticated', 'authenticated', 'w2-' || p_n || '@w2.test', now(),
          case when p_role = 'operator' then '{"provisioned_by": "redeem-invitation"}'::jsonb end,
          jsonb_build_object('role', p_role, 'phone', '+525500000000', 'full_name', 'Prueba ' || p_n), now(), now());
$$;

create table tests.vals (name text primary key, id uuid);
grant select, insert on tests.vals to authenticated;

create function tests.val(p_name text)
returns uuid
language sql
stable
as $$ select id from tests.vals where name = p_name $$;

create function tests.setting(p_on boolean)
returns void
language sql
as $$ update public.platform_settings set value = to_jsonb(p_on) where key = 'loads.direct_publishing'; $$;

create function tests.payload(p_extra jsonb default '{}')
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
    'cargoType', 'palletized', 'description', 'Tarimas W2', 'weightKg', 8000, 'unitType', 'dry_van',
    'specialRequirements', jsonb_build_array(), 'proposedPriceCents', 1150000
  ) || p_extra;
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

-- Runs p_sql as user p_n and keeps the id it returns.
create function tests.keep(p_name text, p_n integer, p_sql text)
returns void
language sql
as $$ insert into tests.vals values (p_name, tests.run(p_n, p_sql)::uuid); $$;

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

create function tests.role_of(p_n integer)
returns text
language sql
as $$ select role::text from public.profiles where id = tests.id(p_n) $$;

grant execute on all functions in schema tests to authenticated, anon;

-- ---------------------------------------------------------------------------
-- Fixtures: 1 S client · 2 M Gerente of the carrier that offers · 3 Z admin ·
-- 4 L logistics (a client account without a company) · 5 J Gerente with a
-- carrier of his own · 6 N Gerente without a company · 7 R client in review ·
-- 8 O operator · 9 T another client · 10 Y another admin · 11 C coordinator
-- without a company
-- ---------------------------------------------------------------------------
select tests.new_user(n, r) from (values
  (1, 'shipper'), (2, 'manager'), (3, 'shipper'), (4, 'shipper'), (5, 'manager'), (6, 'manager'), (7, 'shipper'),
  (8, 'operator'), (9, 'shipper'), (10, 'shipper'), (11, 'coordinator')) u (n, r);
update public.profiles set role = 'admin' where id in (tests.id(3), tests.id(10));

insert into public.companies (id, type, legal_name, rfc, status) values
  ('c8300000-0000-4000-8000-000000000001', 'shipper', 'Envíos W2 SA de CV', 'EWD050505GH5', 'approved'),
  ('c8300000-0000-4000-8000-000000000002', 'carrier', 'Fletes W2 SA de CV', 'FWD040404CD4', 'approved'),
  ('c8300000-0000-4000-8000-000000000005', 'carrier', 'Fletes de JP SA de CV', 'FJP040404CD5', 'approved'),
  ('c8300000-0000-4000-8000-000000000007', 'shipper', 'Envíos en Revisión SA de CV', 'ERE050505GH7', 'pending_review'),
  ('c8300000-0000-4000-8000-000000000009', 'shipper', 'Otros Envíos SA de CV', 'OEN050505GH9', 'approved');
update public.profiles p set company_id = ('c8300000-0000-4000-8000-' || right(p.id::text, 12))::uuid
where p.id in (tests.id(1), tests.id(2), tests.id(5), tests.id(7), tests.id(9));
insert into public.vehicles (id, company_id, kind, plate, unit_type, capacity_kg) values
  ('e8300000-0000-4000-8000-000000000001', 'c8300000-0000-4000-8000-000000000002', 'rigid', 'HWD8301', 'dry_van', 30000);
insert into public.documents (company_id, requirement_id, owner_type, owner_id, storage_path, status, expires_at)
select v.company_id, r.id, 'vehicle', v.id, v.company_id || '/vehicle/' || v.id || '/' || gen_random_uuid() || '.pdf',
       'approved', case when r.requires_expiry then now() + interval '1 year' end
from public.vehicles v cross join public.document_requirements r
where v.id = 'e8300000-0000-4000-8000-000000000001'
  and r.owner_type = 'vehicle' and r.is_required and r.archived_at is null;

-- ---------------------------------------------------------------------------
-- The role
-- ---------------------------------------------------------------------------
select throws_ok($$ select tests.new_user(99, 'logistics') $$, '22023', null, 'nobody signs up as logistics');
select ok(
  not has_function_privilege('anon', 'public.admin_set_logistics(uuid, boolean)', 'execute')
  and not has_function_privilege('anon', 'public.is_logistics()', 'execute')
  and not has_function_privilege('anon', 'public.request_brokered_draft(uuid, bigint)', 'execute')
  and not has_function_privilege('authenticated', 'public.notify_brokered_staff(public.notification_type, jsonb)', 'execute')
  and not has_function_privilege('authenticated', 'public.direct_publishing_open()', 'execute'),
  'anon runs nothing of W2 and the helpers are internal'
);
select ok(
  not has_column_privilege('authenticated', 'public.profiles', 'role', 'update')
  and not has_column_privilege('authenticated', 'public.profiles', 'role_before_logistics', 'update'),
  'no client writes its own role'
);
select throws_ok(
  format($q$ select tests.run(%s, 'select public.admin_set_logistics(tests.id(4), true)') $q$, n),
  '42501', 'only admins set the logistics role', label || ' cannot give the role'
)
from (values (1, 'a client'), (2, 'a Gerente'), (4, 'the account itself'), (8, 'an operator')) x (n, label);
select throws_ok(
  $$ select tests.run(3, 'select public.admin_set_logistics(tests.id(4), true)', 'aal1') $$,
  '42501', null, 'nor an admin without the second factor'
);
select throws_ok(
  $$ select tests.run(3, 'select public.admin_set_logistics(tests.id(5), true)') $$,
  '55000', 'logistics is only for an account without a company',
  'the Gerente of a carrier cannot be logistics too: JP needs another account'
);
select throws_ok($$ select tests.run(3, 'select public.admin_set_logistics(tests.id(1), true)') $$,
  '55000', null, 'nor the account of a client with a company');
select throws_ok($$ select tests.run(3, 'select public.admin_set_logistics(tests.id(8), true)') $$,
  '55000', null, 'nor an operator');
select throws_ok($$ select tests.run(3, 'select public.admin_set_logistics(tests.id(10), true)') $$,
  '55000', null, 'nor an admin');
select throws_ok($$ select tests.run(3, 'select public.admin_set_logistics(gen_random_uuid(), true)') $$,
  'P0002', 'user not found', 'an unknown account');
select throws_ok($$ select tests.run(3, 'select public.admin_set_logistics(tests.id(4), null)') $$,
  '22023', null, 'on or off has to be said');

select lives_ok($$ select tests.run(3, 'select public.admin_set_logistics(tests.id(4), true)') $$,
  'the admin makes an account without a company logistics');
select is(tests.role_of(4), 'logistics', 'the account has the role');
select results_eq(
  $$ select actor_id, action, old_data ->> 'role', new_data ->> 'role' from public.audit_log
     where table_name = 'profiles' and record_id = tests.id(4) $$,
  $$ values (tests.id(3), 'update', 'shipper', 'logistics') $$,
  'and it is in the audit log'
);
select lives_ok($$ select tests.run(3, 'select public.admin_set_logistics(tests.id(4), true)') $$, 'giving it twice is fine');
select is((select count(*)::int from public.audit_log where table_name = 'profiles' and record_id = tests.id(4)), 1,
  'and changes nothing');
select throws_ok(
  $$ update public.profiles set company_id = 'c8300000-0000-4000-8000-000000000002' where id = tests.id(4) $$,
  '23514', null, 'a logistics account never gets a company'
);
select ok(not tests.run(4, 'select public.is_admin()')::boolean and tests.run(4, 'select public.is_logistics()')::boolean,
  'logistics is logistics, not an admin');
select ok(not tests.run(4, 'select public.is_logistics()', 'aal1')::boolean, 'and only with the second factor');
select ok(not tests.run(3, 'select public.is_logistics()')::boolean, 'an admin is not logistics');

-- The role goes back to what it was, a Gerente or a coordinator too.
select tests.run(3, format('select public.admin_set_logistics(tests.id(%s), true)', n)) from (values (6), (11)) x (n);
insert into public.notifications (user_id, type, data) values
  (tests.id(6), 'brokered_load_requested', '{}'),
  (tests.id(6), 'offer_received', '{"brokered": true, "amountCents": 1080000}'),
  (tests.id(6), 'company_approved', '{}');
select tests.run(3, format('select public.admin_set_logistics(tests.id(%s), false)', n)) from (values (6), (11)) x (n);
select is(array[tests.role_of(6), tests.role_of(11)], array['manager', 'coordinator'],
  'taking the role gives back the previous one');
select is((select array_agg(type::text) from public.notifications where user_id = tests.id(6)), array['company_approved'],
  'and the account does not keep the notices of the brokered loads');
select lives_ok($$ select tests.run(3, 'select public.admin_set_logistics(tests.id(1), false)') $$,
  'taking it from who does not have it changes nothing');
select is(tests.role_of(1), 'shipper', 'the client is still a client');

-- ---------------------------------------------------------------------------
-- The client no longer publishes directly
-- ---------------------------------------------------------------------------
select is((select value from public.platform_settings where key = 'loads.direct_publishing'), 'false'::jsonb,
  'direct publishing is off by default');
select tests.keep('direct', 1, 'select public.create_load(tests.payload())');
select throws_ok($$ select tests.run(1, 'select public.publish_load(tests.val(''direct''))') $$,
  '55000', 'direct publishing is closed', 'the client cannot publish its draft');
create function tests.publish_detail()
returns text
language plpgsql
as $$
declare
  v text;
begin
  perform tests.run(1, 'select public.publish_load(tests.val(''direct''))');
  return null;
exception when others then
  get stacked diagnostics v = pg_exception_detail;
  return v;
end;
$$;
select is(tests.publish_detail(), 'direct_publishing_closed', 'with the stable code the web maps');
select throws_ok($$ select tests.run(4, 'select public.admin_set_platform_setting(''loads.direct_publishing'', ''true'')') $$,
  '42501', null, 'logistics cannot open it');
select throws_ok($$ select tests.run(3, 'select public.admin_set_platform_setting(''loads.direct_publishing'', ''1'')') $$,
  '22023', null, 'it is a boolean');
select lives_ok($$ select tests.run(3, 'select public.admin_set_platform_setting(''loads.direct_publishing'', ''true'')') $$,
  'an admin opens it without a migration');
select lives_ok($$ select tests.run(1, 'select public.publish_load(tests.val(''direct''))') $$, 'and the client publishes again');
select tests.run(3, 'select public.admin_set_platform_setting(''loads.direct_publishing'', ''false'')');

-- The load published before goes on: an offer, the client's answer, a trip.
select lives_ok($$ select tests.run(1, 'select public.update_load(tests.val(''direct''), tests.payload(''{"proposedPriceCents": 1160000}''))') $$,
  'a load already published can still be edited');
select tests.keep('direct_offer', 2,
  'select public.make_offer(tests.val(''direct''), 1140000, null, ''e8300000-0000-4000-8000-000000000001'')');
select throws_ok(
  format($q$ select tests.run(4, 'select public.%s') $q$, call), '42501', 'offer not found',
  'logistics does not answer an offer of a direct load: ' || call
)
from (values ('accept_offer(tests.val(''''direct_offer''''))'), ('reject_offer(tests.val(''''direct_offer''''))'),
             ('counter_offer(tests.val(''''direct_offer''''), 1000000)')) x (call);
select is(
  array[tests.sees(4, $$ select 1 from public.loads where id = tests.val('direct') $$),
        tests.sees(4, $$ select 1 from public.negotiations where load_id = tests.val('direct') $$),
        tests.sees(4, $$ select 1 from public.offers where load_id = tests.val('direct') $$),
        tests.sees(4, $$ select 1 from public.load_negotiation_carriers(tests.val('direct')) $$),
        tests.sees(4, $$ select 1 from public.load_offer_vehicles(tests.val('direct')) $$)],
  array[0, 0, 0, 0, 0], 'nor reads a direct load, its negotiations, offers, carriers or units'
);
select tests.keep('direct_trip', 1, 'select public.accept_offer(tests.val(''direct_offer''))');
select isnt(tests.val('direct_trip'), null, 'the client contracts the load it had published');

-- ---------------------------------------------------------------------------
-- A draft is sent to the platform
-- ---------------------------------------------------------------------------
select tests.keep('bl', 1, 'select public.create_load(tests.payload())');
select throws_ok(
  format($q$ select tests.run(%s, 'select public.request_brokered_draft(tests.val(''bl''), 1150000)') $q$, n),
  '42501', null, label || ' cannot send the draft of a client'
)
from (values (9, 'another client'), (2, 'a carrier'), (3, 'an admin'), (4, 'logistics')) x (n, label);
select throws_ok($$ select tests.run(1, 'select public.request_brokered_draft(tests.val(''bl''), 0)') $$,
  '22023', null, 'the target price is positive');
select throws_ok($$ select tests.run(1, 'select public.request_brokered_draft(tests.val(''direct''), null)') $$,
  '55000', null, 'only a draft is sent');
update public.loads set pickup_window_start = now() - interval '6 hours', pickup_window_end = now() - interval '1 hour'
where id = tests.val('bl');
select throws_ok($$ select tests.run(1, 'select public.request_brokered_draft(tests.val(''bl''), null)') $$,
  '22023', 'invalid load: pickup window already ended', 'with its pickup window ahead');
update public.loads set pickup_window_start = now() + interval '1 day', pickup_window_end = now() + interval '28 hours'
where id = tests.val('bl');
select tests.keep('review_draft', 7, 'select public.create_load(tests.payload())');
select throws_ok($$ select tests.run(7, 'select public.request_brokered_draft(tests.val(''review_draft''), null)') $$,
  '42501', 'company is not approved', 'and an approved company (D48)');
select lives_ok($$ select tests.run(1, 'select public.request_brokered_draft(tests.val(''bl''), 1150000)') $$,
  'the client sends its draft to the platform');
select results_eq(
  $$ select l.status::text, l.brokered, l.proposed_price_cents, p.status::text, p.target_price_cents
     from public.loads l join public.load_client_prices p on p.load_id = l.id where l.id = tests.val('bl') $$,
  $$ values ('draft', true, 0::bigint, 'requested', 1150000::bigint) $$,
  'it is a brokered load by quote, without a rate'
);
select throws_ok($$ select tests.run(1, 'select public.request_brokered_draft(tests.val(''bl''), null)') $$,
  '55000', 'the load was already sent to the platform', 'once');
select is(
  (select array_agg(user_id order by user_id) from public.notifications
   where type = 'brokered_load_requested' and data ->> 'loadId' = tests.val('bl')::text and user_id::text like 'a8300000%'),
  array[tests.id(3), tests.id(4), tests.id(10)], 'logistics and the admins are told'
);
select tests.keep('bl2', 1, 'select public.request_brokered_load(tests.payload(), null)');
select is(
  (select count(*)::int from public.notifications
   where type = 'brokered_load_requested' and data ->> 'loadId' = tests.val('bl2')::text and user_id = tests.id(4)),
  1, 'and of a new load too'
);

-- ---------------------------------------------------------------------------
-- Logistics quotes, the client accepts, the carriers see the rate
-- ---------------------------------------------------------------------------
select is(
  tests.run(4, 'select row(quote_status, target_price_cents)::text from public.admin_brokered_loads() where load_id = tests.val(''bl'')'),
  '(requested,1150000)', 'logistics reads its inbox'
);
select is(tests.sees(4, $$ select 1 from public.loads $$), (select count(*)::int from public.loads where brokered),
  'and the row of the brokered loads, only of those');
select throws_ok($$ select tests.run(4, 'select * from public.admin_brokered_loads()', 'aal1') $$,
  '42501', null, 'not without the second factor');
select is(
  array[tests.sees(4, 'select 1 from public.loads', 'aal1'), tests.sees(4, 'select 1 from public.load_client_prices', 'aal1')],
  array[0, 0], 'which hides the rows too'
);
select throws_ok(
  $$ select tests.run(4, 'select public.admin_quote_brokered_load(tests.val(''bl''), 1200000, 1080000)', 'aal1') $$,
  '42501', null, 'nor quotes without it'
);
select throws_ok(
  $$ select tests.run(4, 'select public.admin_quote_brokered_load(tests.val(''direct''), 1200000, 1080000)') $$,
  'P0002', null, 'logistics does not quote a direct load'
);
select throws_ok(
  $$ select tests.run(4, 'select public.admin_quote_brokered_load(tests.val(''bl''), 1000000, 1080000)') $$,
  '22023', null, 'nor a rate over the client''s price'
);
select lives_ok(
  $$ select tests.run(4, 'select public.admin_quote_brokered_load(tests.val(''bl''), 1200000, 1080000)') $$,
  'logistics quotes $12,000 to the client and $10,800 to the carriers'
);
select is((select quoted_by from public.load_client_prices where load_id = tests.val('bl')), tests.id(4), 'by its account');
select ok(
  exists (select 1 from public.audit_log where table_name = 'load_client_prices' and actor_id = tests.id(4)),
  'what logistics changes is audited'
);
select lives_ok($$ select tests.run(1, 'select public.approve_brokered_quote(tests.val(''bl''), 1200000)') $$,
  'the client accepts its price');
select is((select status::text from public.loads where id = tests.val('bl')), 'published', 'which publishes the load');
select is(
  (select array_agg(user_id order by user_id) from public.notifications
   where type = 'brokered_quote_approved' and data ->> 'loadId' = tests.val('bl')::text
     and data ->> 'amountCents' = '1200000' and user_id::text like 'a8300000%'),
  array[tests.id(3), tests.id(4), tests.id(10)], 'logistics and the admins are told that it accepted'
);
select ok(
  tests.run(2, 'select proposed_price_cents from public.loads where id = tests.val(''bl'')') = '1080000'
  and tests.dump(2, 'select * from public.loads where id = tests.val(''bl'')') !~ '1200000'
  and tests.dump(2, 'select * from public.notifications') !~ '1200000'
  and tests.sees(2, 'select 1 from public.load_client_prices') = 0,
  'the carrier reads its rate, never the client''s price'
);

-- The notices carry those amounts: the staff needs the second factor for them.
select ok(
  tests.sees(4, $$ select 1 from public.notifications where data ->> 'amountCents' = '1200000' $$) = 1
  and tests.sees(3, $$ select 1 from public.notifications where data ->> 'amountCents' = '1200000' $$) = 1,
  'logistics and the admin read the notice with the client''s price'
);
select is(
  array[tests.sees(4, 'select 1 from public.notifications', 'aal1'), tests.sees(3, 'select 1 from public.notifications', 'aal1')],
  array[0, 0], 'neither does with only the password'
);
select ok(tests.sees(1, 'select 1 from public.notifications', 'aal1') > 0, 'everybody else reads theirs as before');

-- ---------------------------------------------------------------------------
-- Logistics negotiates and contracts
-- ---------------------------------------------------------------------------
select tests.keep('offer1', 2,
  'select public.make_offer(tests.val(''bl''), 1110000, null, ''e8300000-0000-4000-8000-000000000001'')');
select is(
  (select array_agg(user_id order by user_id) from public.notifications
   where type = 'offer_received' and data ->> 'offerId' = tests.val('offer1')::text and (data ->> 'brokered')::boolean
     and user_id::text like 'a8300000%'),
  array[tests.id(3), tests.id(4), tests.id(10)], 'the offer goes to logistics and the admins, not to the client'
);
select is(tests.run(4, $$ select carrier_legal_name from public.load_negotiation_carriers(tests.val('bl')) $$),
  'Fletes W2 SA de CV', 'logistics reads who offers');
select is(tests.sees(4, $$ select 1 from public.load_offer_vehicles(tests.val('bl')) $$), 1, 'and with which unit');
select is(
  array[tests.sees(4, $$ select 1 from public.negotiations $$), tests.sees(4, $$ select 1 from public.offers $$)],
  array[(select count(*)::int from public.negotiations n join public.loads l on l.id = n.load_id where l.brokered),
        (select count(*)::int from public.offers o join public.loads l on l.id = o.load_id where l.brokered)],
  'its negotiations and offers are the brokered ones'
);
select throws_ok($$ select tests.run(4, 'select public.accept_offer(tests.val(''offer1''))', 'aal1') $$,
  '42501', null, 'it answers nothing without the second factor');
select throws_ok($$ select tests.run(4, 'select public.counter_offer(tests.val(''offer1''), 1300000)') $$,
  '22023', null, 'it does not counter over the client''s price');
select tests.keep('counter', 4, 'select public.counter_offer(tests.val(''offer1''), 1080000)');
select is((select side::text from public.offers where id = tests.val('counter')), 'shipper',
  'logistics counters in the name of Transport');
select lives_ok($$ select tests.run(4, 'select public.withdraw_offer(tests.val(''counter''))') $$, 'and withdraws its own offer');
select tests.keep('offer2', 2,
  'select public.make_offer(tests.val(''bl''), 1080000, null, ''e8300000-0000-4000-8000-000000000001'')');
select tests.keep('trip', 4, 'select public.accept_offer(tests.val(''offer2''))');
select results_eq(
  $$ select l.status::text, l.agreed_price_cents, f.client_amount_cents, f.carrier_net_cents, f.margin_cents
     from public.loads l join public.trips t on t.load_id = l.id join public.freight_ledgers f on f.trip_id = t.id
     where t.id = tests.val('trip') $$,
  $$ values ('contracted', 1080000::bigint, 1200000::bigint, 1080000::bigint, 120000::bigint) $$,
  'logistics accepts at $10,800: the load is contracted, with its trip and $1,200 of margin'
);
select is(
  array[tests.sees(4, $$ select 1 from public.trips where id = tests.val('trip') $$), tests.sees(4, $$ select 1 from public.trips $$)],
  array[1, (select count(*)::int from public.trips t join public.loads l on l.id = t.load_id where l.brokered)],
  'it follows that trip and no direct one'
);
select is((select count(*)::int from public.conversations where trip_id = tests.val('trip')), 2,
  'the trip opened its chats as any other');

-- ---------------------------------------------------------------------------
-- Nothing else
-- ---------------------------------------------------------------------------
-- The contracted trip has events, a photo, an incident, documents and files.
insert into public.trip_evidence (trip_id, stage, storage_path, sha256, captured_at, uploaded_by)
values (tests.val('trip'), 'pickup', tests.val('trip') || '/pickup/a8300000-0000-4000-8000-0000000000f1.jpg',
        repeat('ab', 32), now(), tests.id(8));
insert into public.trip_documents (trip_id, kind, storage_path, file_name, uploaded_by)
values (tests.val('trip'), 'carta_porte', tests.val('trip') || '/a8300000-0000-4000-8000-0000000000f2.pdf', 'cp.pdf', tests.id(2));
insert into public.incidents (trip_id, kind, description, occurred_at, reported_by, reporter_role)
values (tests.val('trip'), 'delay', 'Tráfico', now(), tests.id(8), 'operator');
insert into storage.objects (bucket_id, name, owner_id, metadata) values
  ('evidence', tests.val('trip') || '/pickup/a8300000-0000-4000-8000-0000000000f1.jpg', tests.id(8), '{"size": 1}'),
  ('trip-documents', tests.val('trip') || '/a8300000-0000-4000-8000-0000000000f2.pdf', tests.id(2), '{"size": 1}');
select ok(
  tests.sees(2, 'select 1 from public.trip_events') > 0 and tests.sees(2, 'select 1 from public.trip_evidence') = 1
  and tests.sees(2, 'select 1 from public.incidents') = 1
  and tests.sees(2, 'select 1 from storage.objects where bucket_id in (''evidence'', ''trip-documents'')') = 2
  and tests.sees(3, 'select 1 from public.trip_evidence') >= 1,
  'the carrier of the trip and the admin still read them'
);
create table tests.closed (tbl text);
insert into tests.closed values
  ('documents'), ('companies'), ('vehicles'), ('operators'), ('business_units'), ('audit_log'),
  ('freight_ledgers'), ('freight_payments'), ('freight_invoices'), ('trip_routes'),
  ('invitations'), ('product_events'),
  ('share_links'), ('document_shares');
select is(tests.sees(4, 'select 1 from storage.objects'), 2,
  'logistics opens only the photo and the document of the trip it follows (L7)');
select results_eq(
  $$ select tests.run(4, 'select string_agg(distinct kind::text, '','') from public.conversations') $$,
  $$ values ('trip') $$,
  'of the chats, logistics reads only the one of the trip with the client (L7): no negotiation, no internal one'
);
select is(tests.sees(4, $$ select 1 from public.conversations where kind <> 'trip' $$), 0,
  'and none of another kind');
select is(
  array[tests.sees(4, 'select 1 from public.shipper_freight_ledger()'), tests.sees(4, 'select 1 from public.carrier_freight_ledger()')],
  array[0, 0], 'nor anyone''s Cartera or Cobranza'
);
select is_empty(
  $$ select tbl from tests.closed where tests.sees(4, 'select 1 from public.' || tbl) <> 0 $$,
  'logistics reads no document, company, unit, operator, audit log, money, nor the route of a trip'
);
select results_eq($$ select tests.run(4, 'select string_agg(id::text, '','') from public.profiles') $$,
  $$ values (tests.id(4)::text) $$, 'of the users, only itself');
select is(tests.sees(4, $$ select 1 from public.platform_settings where key like 'freight.%' $$), 0,
  'nor the settings of the money');
select throws_ok(format($q$ select tests.run(4, %L) $q$, 'select ' || call), '42501', null, 'logistics cannot run ' || call)
from (values
  ('count(*) from public.admin_list_users(null, 50, 0)'),
  ('count(*) from public.admin_freight_ledger()'),
  ('public.review_company(''c8300000-0000-4000-8000-000000000007'', ''approve'', null)'),
  ('public.admin_create_offer(tests.val(''bl2''), ''c8300000-0000-4000-8000-000000000002'', 900000, null, null, true)'),
  ('public.admin_accept_offer(tests.val(''offer2''))'),
  ('public.cancel_load(tests.val(''bl2''), ''x'')'),
  ('public.cancel_trip(tests.val(''trip''), ''mechanical_failure'', null)')
) x (call);

-- Once the role is taken, nothing is left of it.
select tests.run(3, 'select public.admin_set_logistics(tests.id(4), false)');
select ok(
  tests.role_of(4) = 'shipper' and tests.sees(4, 'select 1 from public.loads') = 0
  and tests.sees(4, 'select 1 from public.load_client_prices') = 0 and tests.sees(4, 'select 1 from public.notifications') = 0,
  'without the role, the same session reads nothing of the brokered loads'
);

select * from finish();
rollback;
