-- N4 · A client deals only with Logística (N-D4, N-D5): publish_load is closed
-- for good, whatever the retired setting says; a draft that is not brokered
-- takes no offer and has no negotiation; the client neither reads nor answers
-- the offers of what it sent; Logística and the carrier still negotiate in the
-- same tables; a direct load from before is still readable and goes on; and
-- client_loads() tells the client where the trip of its load is.
begin;
create extension if not exists pgtap with schema extensions;
select plan(35);


-- ---------------------------------------------------------------------------
-- Helpers (rolled back with the transaction)
-- ---------------------------------------------------------------------------
create schema tests;
grant usage on schema tests to authenticated, anon;

create function tests.id(p_n integer)
returns uuid
language sql
immutable
as $$ select ('aa300000-0000-4000-8000-' || lpad(p_n::text, 12, '0'))::uuid $$;

create function tests.new_user(p_n integer, p_role text)
returns void
language sql
as $$
  insert into auth.users (id, aud, role, email, email_confirmed_at, raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
  values (tests.id(p_n), 'authenticated', 'authenticated', 'w2-' || p_n || '@n4.test', now(),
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
  ('ca300000-0000-4000-8000-000000000001', 'shipper', 'Envíos W2 SA de CV', 'EWD050505GH5', 'approved'),
  ('ca300000-0000-4000-8000-000000000002', 'carrier', 'Fletes W2 SA de CV', 'FWD040404CD4', 'approved'),
  ('ca300000-0000-4000-8000-000000000005', 'carrier', 'Fletes de JP SA de CV', 'FJP040404CD5', 'approved'),
  ('ca300000-0000-4000-8000-000000000007', 'shipper', 'Envíos en Revisión SA de CV', 'ERE050505GH7', 'pending_review'),
  ('ca300000-0000-4000-8000-000000000009', 'shipper', 'Otros Envíos SA de CV', 'OEN050505GH9', 'approved');
update public.profiles p set company_id = ('ca300000-0000-4000-8000-' || right(p.id::text, 12))::uuid
where p.id in (tests.id(1), tests.id(2), tests.id(5), tests.id(7), tests.id(9));
insert into public.vehicles (id, company_id, kind, plate, unit_type, capacity_kg) values
  ('ea300000-0000-4000-8000-000000000001', 'ca300000-0000-4000-8000-000000000002', 'rigid', 'HWD8301', 'dry_van', 30000);
insert into public.documents (company_id, requirement_id, owner_type, owner_id, storage_path, status, expires_at)
select v.company_id, r.id, 'vehicle', v.id, v.company_id || '/vehicle/' || v.id || '/' || gen_random_uuid() || '.pdf',
       'approved', case when r.requires_expiry then now() + interval '1 year' end
from public.vehicles v cross join public.document_requirements r
where v.id = 'ea300000-0000-4000-8000-000000000001'
  and r.owner_type = 'vehicle' and r.is_required and r.archived_at is null;

select tests.run(3, 'select public.admin_set_logistics(tests.id(4), true)');

-- The detail of the error of p_sql run as user p_n (null when it works).
create function tests.detail_of(p_n integer, p_sql text)
returns text
language plpgsql
as $$
declare
  v text;
begin
  perform tests.run(p_n, p_sql);
  return null;
exception when others then
  get stacked diagnostics v = pg_exception_detail;
  return v;
end;
$$;

-- ---------------------------------------------------------------------------
-- Nobody publishes a client's load directly
-- ---------------------------------------------------------------------------
select tests.keep('draft', 1, 'select public.create_load(tests.payload())');
select throws_ok($$ select tests.run(1, 'select public.publish_load(tests.val(''draft''))') $$,
  '55000', 'direct publishing is closed', 'the client does not publish its draft');
select is(tests.detail_of(1, 'select public.publish_load(tests.val(''draft''))'), 'direct_publishing_closed',
  'with the stable detail');
select throws_ok($$ select tests.run(9, 'select public.publish_load(tests.val(''draft''))') $$,
  '42501', 'load not found', 'another client learns nothing of it');
select throws_ok(
  format($q$ select tests.run(3, 'select public.admin_set_platform_setting(''loads.direct_publishing'', ''%s'')') $q$, v),
  '22023', 'unknown setting', 'an admin cannot change the retired setting to ' || v)
from (values ('true'), ('false')) x (v);
select is((select value from public.platform_settings where key = 'loads.direct_publishing'), 'false'::jsonb,
  'which stays, off');
update public.platform_settings set value = 'true' where key = 'loads.direct_publishing';
select is(tests.detail_of(1, 'select public.publish_load(tests.val(''draft''))'), 'direct_publishing_closed',
  'and nothing reads it: with the row on, publishing is still closed');
update public.platform_settings set value = 'false' where key = 'loads.direct_publishing';
select hasnt_function('public', 'direct_publishing_open', 'the helper that read it is gone');
select is(
  (select string_agg(p.proname::text, ', ') from pg_proc p
   where p.pronamespace = 'public'::regnamespace and p.prosrc ~* 'set\s+status\s*=\s*''published'''),
  'approve_brokered_quote',
  'the only function that publishes a draft is the approval of a quote of Logística');
select throws_ok($$ select tests.run(1, 'update public.loads set status = ''published'' where id = tests.val(''draft'')') $$,
  '42501', null, 'the client does not write the status of its load');

-- ---------------------------------------------------------------------------
-- So a new load has no negotiation between the client and a carrier
-- ---------------------------------------------------------------------------
select throws_ok(
  $$ select tests.run(2, 'select public.make_offer(tests.val(''draft''), 1000000, null, ''ea300000-0000-4000-8000-000000000001'')') $$,
  '42501', 'load not found', 'a carrier makes no offer on a draft');
select throws_ok(
  $$ select tests.run(3, 'select public.admin_create_offer(tests.val(''draft''), ''ca300000-0000-4000-8000-000000000002'', 1000000)') $$,
  '55000', 'cannot offer on a load in status draft', 'nor does an admin in its name');
select throws_ok(
  format($q$ select tests.run(%s, 'insert into public.negotiations (load_id, shipper_company_id, carrier_company_id)
    values (tests.val(''draft''), ''ca300000-0000-4000-8000-000000000001'', ''ca300000-0000-4000-8000-000000000002'')') $q$, n),
  '42501', null, 'nobody opens a negotiation by hand: ' || who)
from (values (1, 'the client'), (2, 'the carrier')) x (n, who);
select is((select count(*)::int from public.negotiations where load_id = tests.val('draft')), 0,
  'the draft has no negotiation');

-- ---------------------------------------------------------------------------
-- The one way: Logística quotes, the client approves, Logística negotiates
-- ---------------------------------------------------------------------------
create function tests.client_sees(p_name text)
returns text
language sql
as $$
  select tests.run(1, format(
    'select concat_ws(''/'', status, coalesce(brokered_status::text, ''-''), coalesce(trip_status::text, ''-''))
     from public.client_loads() where id = %L', tests.val(p_name)));
$$;

select is(tests.client_sees('draft'), 'draft/-/-', 'a draft: no quote and no trip');
select lives_ok($$ select tests.run(1, 'select public.request_brokered_draft(tests.val(''draft''), 1200000)') $$,
  'the client sends its draft to Logística');
select is(tests.client_sees('draft'), 'draft/requested/-', 'sent');
select throws_ok($$ select tests.run(1, 'select public.publish_load(tests.val(''draft''))') $$,
  '55000', 'a brokered load is published when its quote is approved', 'which it does not publish either');
select tests.run(4, 'select public.admin_quote_brokered_load(tests.val(''draft''), 1300000, 1100000)');
select is(tests.client_sees('draft'), 'draft/quoted/-', 'quoted');
select tests.run(1, 'select public.approve_brokered_quote(tests.val(''draft''), 1300000)');
select is(tests.client_sees('draft'), 'published/approved/-', 'approved, and with the carriers');
select tests.keep('offer', 2,
  'select public.make_offer(tests.val(''draft''), 1150000, null, ''ea300000-0000-4000-8000-000000000001'')');
select is(
  array[tests.sees(1, 'select 1 from public.offers where load_id = tests.val(''draft'')'),
        tests.sees(1, 'select 1 from public.negotiations where load_id = tests.val(''draft'')'),
        tests.sees(1, 'select 1 from public.load_negotiation_carriers(tests.val(''draft''))')],
  array[0, 0, 0], 'the client reads neither the offer, the negotiation nor who offers');
select throws_ok(
  format($q$ select tests.run(1, 'select public.%s') $q$, call), '42501', 'offer not found',
  'nor does it answer the offer: ' || call)
from (values ('accept_offer(tests.val(''''offer''''))'), ('reject_offer(tests.val(''''offer''''))'),
             ('counter_offer(tests.val(''''offer''''), 1000000)')) x (call);
select tests.keep('counter', 4, 'select public.counter_offer(tests.val(''offer''), 1120000)');
select lives_ok($$ select tests.keep('trip', 2, 'select public.accept_offer(tests.val(''counter''))') $$,
  'Logística counters and the carrier accepts: they negotiate as before');
select is(tests.client_sees('draft'), 'contracted/approved/pending_assignment', 'and the client sees its trip');

-- ---------------------------------------------------------------------------
-- A direct load published before this goes on, and is still readable
-- ---------------------------------------------------------------------------
select tests.keep('old', 1, 'select public.create_load(tests.payload())');
update public.loads set status = 'published', published_at = now() where id = tests.val('old');
select tests.keep('old_offer', 2,
  'select public.make_offer(tests.val(''old''), 1140000, null, ''ea300000-0000-4000-8000-000000000001'')');
select is(
  array[tests.sees(1, 'select 1 from public.offers where load_id = tests.val(''old'')'),
        tests.sees(1, 'select 1 from public.negotiations where load_id = tests.val(''old'')'),
        tests.sees(1, 'select 1 from public.load_negotiation_carriers(tests.val(''old''))')],
  array[1, 1, 1], 'the client still reads the offer, the negotiation and the carrier of its old load');
select is(tests.client_sees('old'), 'negotiating/-/-', 'and the load itself');
select lives_ok($$ select tests.keep('old_trip', 1, 'select public.accept_offer(tests.val(''old_offer''))') $$,
  'it finishes the negotiation it had');

-- ---------------------------------------------------------------------------
-- client_loads(): the trip of the caller's loads, and of no one else's
-- ---------------------------------------------------------------------------
select is(tests.client_sees('old'), 'contracted/-/pending_assignment', 'the trip of the old load too');
select is(tests.sees(9, 'select 1 from public.client_loads()'), 0, 'another client gets none of them');
select is(tests.sees(2, 'select 1 from public.client_loads()'), 0, 'nor does the carrier');
select is(tests.sees(4, 'select 1 from public.client_loads()'), 0, 'nor Logística');
select ok(
  not has_function_privilege('anon', 'public.client_loads()', 'execute')
  and not has_function_privilege('anon', 'public.publish_load(uuid)', 'execute'),
  'anon runs neither');

select * from finish();
rollback;
