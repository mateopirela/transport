-- N10 · The client corrects a load before it is contracted (correct_load):
--   * every stage up to the assignment, and closed after it;
--   * which changes withdraw a quoted or accepted price, that they do it only
--     when the person accepted a new quote, and that the price never comes back
--     by itself;
--   * the pending offers, the negotiations, the reach rule, the shared links and
--     the notices of a load that changed;
--   * the revision: nobody quotes, approves, corrects or offers on a version of
--     the load they did not read;
--   * who may: loads.send, never another company, a carrier or Logística; and
--     that the hidden target price does not leak;
--   * the history: what, from what to what, who and when, read by Logística only;
--   * the direct loads from before N4.
begin;
create extension if not exists pgtap with schema extensions;

select plan(138);

create schema tests;
grant usage on schema tests to authenticated, anon;

create function tests.id(p_n integer)
returns uuid
language sql
immutable
as $$ select ('a1410000-0000-4000-8000-' || lpad(p_n::text, 12, '0'))::uuid $$;

create function tests.cid(p_n integer)
returns uuid
language sql
immutable
as $$ select ('c1410000-0000-4000-8000-' || lpad(p_n::text, 12, '0'))::uuid $$;

create function tests.new_user(p_n integer, p_role text)
returns void
language sql
as $$
  insert into auth.users (id, aud, role, email, email_confirmed_at, raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
  values (tests.id(p_n), 'authenticated', 'authenticated', 'n10-' || p_n || '@n10.test', now(), null,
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

create function tests.run_anon(p_sql text)
returns text
language plpgsql
as $$
declare
  v text;
begin
  perform set_config('request.jwt.claims', jsonb_build_object('role', 'anon')::text, true);
  execute 'set local role anon';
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


create function tests.sees(p_n integer, p_sql text)
returns integer
language sql
as $$ select tests.run(p_n, format('select count(*) from (%s) x', p_sql))::integer; $$;

-- The form of a load, with p_changes over it.
create function tests.payload(p_changes jsonb default '{}')
returns jsonb
language sql
stable
as $$
  select jsonb_build_object(
    'origin', jsonb_build_object('address', 'Av. Constitución 100', 'city', 'Monterrey', 'state', 'Nuevo León',
                                 'lat', 25.6866, 'lng', -100.3161),
    'destination', jsonb_build_object('address', 'Blvd. Venustiano Carranza 200', 'city', 'Saltillo',
                                      'state', 'Coahuila', 'lat', 25.4383, 'lng', -100.9737),
    'pickupWindow', jsonb_build_object('start', now() + interval '3 days', 'end', now() + interval '3 days 4 hours'),
    'deliveryWindow', jsonb_build_object('start', now() + interval '4 days', 'end', now() + interval '4 days 6 hours'),
    'cargoType', 'palletized', 'description', E'Tarimas N10\ncon playo', 'weightKg', 8000,
    'truckType', 'fifth_wheel', 'bodyType', 'dry_van', 'bodyLengthFt', 53, 'doubleTrailer', false,
    'axleConfiguration', 'T3-S2', 'unitType', 'dry_van', 'loadingMinutes', 90, 'unloadingMinutes', 120,
    'specialRequirements', jsonb_build_array('liftgate', 'tarp'), 'requirementsText', E'Botas\ny casco',
    'managerNotes', 'Rampa 3', 'tollsCents', 90000, 'declaredValueCents', 77700000,
    'insuranceRequirements', 'Robo total'
  ) || p_changes;
$$;

-- correct_load as p_n, at the current revision unless another is given.
create function tests.correct(
  p_n integer, p_name text, p_changes jsonb, p_accept boolean default false,
  p_target bigint default 1150000, p_revision integer default null
)
returns text
language plpgsql
as $$
begin
  return tests.run(p_n, format('select public.correct_load(%L, %L, %s, %s, %L)',
    tests.val(p_name), tests.payload(p_changes),
    coalesce(p_revision, (select revision from public.load_client_prices where load_id = tests.val(p_name)), 1),
    coalesce(p_target::text, 'null'), p_accept));
end;
$$;

-- status / quote / client price / carriers' rate / revision / published
create function tests.state(p_name text)
returns text
language sql
as $$
  select concat_ws('/', l.status, p.status, coalesce(p.client_price_cents::text, '-'), l.proposed_price_cents, p.revision,
                   case when l.published_at is null then 'closed' else 'open' end)
  from public.loads l join public.load_client_prices p on p.load_id = l.id where l.id = tests.val(p_name);
$$;

create function tests.quote(p_name text, p_client bigint, p_carrier bigint)
returns text
language sql
as $$
  select tests.run(4, format('select public.admin_quote_brokered_load(%L, %s, %s, %s)', tests.val(p_name), p_client, p_carrier,
    (select revision from public.load_client_prices where load_id = tests.val(p_name))));
$$;

create function tests.approve(p_name text, p_client bigint)
returns text
language sql
as $$
  select tests.run(1, format('select public.approve_brokered_quote(%L, %s, %s)', tests.val(p_name), p_client,
    (select revision from public.load_client_prices where load_id = tests.val(p_name))));
$$;

create function tests.new_sent(p_name text, p_changes jsonb default '{}')
returns void
language sql
as $$
  select tests.keep(p_name, 1, format('select public.request_brokered_load(%L, 1150000)', tests.payload(p_changes)));
$$;

create function tests.offer(p_name text, p_n integer, p_load text, p_amount bigint, p_vehicle uuid default null)
returns void
language sql
as $$
  select tests.keep(p_name, p_n, format('select public.make_offer(%L, %s, null, %L, null, %L)', tests.val(p_load), p_amount,
    p_vehicle, (select published_at from public.loads where id = tests.val(p_load))));
$$;

-- The fields of the last change of a load, in order.
create function tests.last_fields(p_name text)
returns text
language sql
as $$
  select string_agg(c ->> 'field', ',' order by n)
  from (select changes from public.load_changes where load_id = tests.val(p_name) order by revision desc limit 1) h,
       jsonb_array_elements(h.changes) with ordinality x (c, n);
$$;

create function tests.told(p_n integer, p_type text, p_name text)
returns integer
language sql
as $$
  select count(*)::integer from public.notifications
  where user_id = tests.id(p_n) and type::text = p_type and data ->> 'loadId' = tests.val(p_name)::text;
$$;

grant execute on all functions in schema tests to authenticated, anon;

-- ---------------------------------------------------------------------------
-- Fixtures: 1 S administrator of the client · 2 employee with loads.view and
-- loads.send · 3 employee with loads.view and quotes.respond · 4 P principal of
-- Logística · 5 employee of Logística with loads.view · 6 employee of Logística
-- without keys · 7 Z admin · 9 T another client · 10 A (carrier, 30 t) · 11 B
-- (carrier, 10 t)
-- ---------------------------------------------------------------------------
select tests.new_user(n, r) from (values
  (1, 'shipper'), (2, 'shipper'), (3, 'shipper'), (4, 'shipper'), (5, 'logistics_employee'), (6, 'logistics_employee'),
  (7, 'shipper'), (9, 'shipper'), (10, 'manager'), (11, 'manager')) u (n, r);
update public.profiles set role = 'logistics', role_before_logistics = 'shipper' where id = tests.id(4);
update public.profiles set role = 'admin' where id = tests.id(7);
insert into public.companies (id, type, legal_name, rfc, status) values
  (tests.cid(1), 'shipper', 'Envíos N10 SA de CV', 'EDZ050505GH5', 'approved'),
  (tests.cid(9), 'shipper', 'Otros N10 SA de CV', 'ODZ050505GH9', 'approved'),
  (tests.cid(10), 'carrier', 'Fletes A SA de CV', 'FAZ040404CD1', 'approved'),
  (tests.cid(11), 'carrier', 'Fletes B SA de CV', 'FBZ040404CD2', 'approved');
-- The first one of the company is its administrator.
update public.profiles set company_id = tests.cid(1) where id = tests.id(1);
update public.profiles set company_id = tests.cid(1) where id in (tests.id(2), tests.id(3));
update public.profiles set company_id = tests.cid(n) from (values (9), (10), (11)) x (n) where id = tests.id(n);
delete from public.client_permissions where user_id in (tests.id(2), tests.id(3));
insert into public.client_permissions (user_id, perm) values
  (tests.id(2), 'loads.view'), (tests.id(2), 'loads.send'),
  (tests.id(3), 'loads.view'), (tests.id(3), 'quotes.respond');
insert into public.logistics_staff (user_id, invited_by, active) values
  (tests.id(5), tests.id(4), true), (tests.id(6), tests.id(4), true);
insert into public.logistics_permissions (user_id, perm, granted_by) values (tests.id(5), 'loads.view', tests.id(4));
insert into public.vehicles (id, company_id, kind, plate, truck_type, body_type, unit_type, body_length_ft, capacity_kg,
                             axle_configuration, double_trailer, features)
select tests.cid(n + 100), tests.cid(n), 'trailer', 'N10' || n, 'fifth_wheel', 'dry_van', 'dry_van', 53, kg, 'T3-S2', false,
       '{liftgate,tarp}'
from (values (10, 30000), (11, 10000)) x (n, kg);
insert into public.documents (company_id, requirement_id, owner_type, owner_id, storage_path, status, expires_at)
select v.company_id, r.id, 'vehicle', v.id, v.company_id || '/vehicle/' || v.id || '/' || gen_random_uuid() || '.pdf',
       'approved', case when r.requires_expiry then now() + interval '1 year' end
from public.vehicles v cross join public.document_requirements r
where v.company_id in (tests.cid(10), tests.cid(11))
  and r.owner_type = 'vehicle' and r.is_required and r.archived_at is null;
insert into public.vehicle_availability (company_id, vehicle_id, available_from, location, city, state, source, created_by)
select v.company_id, v.id, now(), extensions.st_setsrid(extensions.st_makepoint(-100.3161, 25.6866), 4326)::extensions.geography,
       'Monterrey', 'Nuevo León', 'manual', tests.id(10)
from public.vehicles v where v.company_id in (tests.cid(10), tests.cid(11));

-- ---------------------------------------------------------------------------
-- Closed doors
-- ---------------------------------------------------------------------------
select ok(
  not has_function_privilege('anon', 'public.correct_load(uuid, jsonb, integer, bigint, boolean)', 'execute')
  and not has_function_privilege('anon', 'public.logistics_load_changes(uuid)', 'execute'), 'anon runs neither RPC');
select is(
  (select count(*)::int from unnest(array['anon', 'authenticated', 'service_role']) r,
     unnest(array['select', 'insert', 'update', 'delete']) p where has_table_privilege(r, 'public.load_changes', p)),
  0, 'no API role reads or writes the history');
select ok((select relrowsecurity from pg_class where oid = 'public.load_changes'::regclass), 'which has RLS on');
select is(
  (select count(*)::int from pg_proc p where p.pronamespace = 'public'::regnamespace
     and p.proname in ('load_change_list', 'load_changes_need_review', 'keep_unchanged_load_values',
                       'close_offers_of_changed_load', 'log_load_correction')
     and has_function_privilege('authenticated', p.oid, 'execute')),
  0, 'nor runs the helpers');

-- ---------------------------------------------------------------------------
-- Sent and not quoted: corrected freely
-- ---------------------------------------------------------------------------
select tests.new_sent('a');
select is(tests.state('a'), 'draft/requested/-/0/1/closed', 'a load just sent');
select is(tests.correct(1, 'a', '{}'), 'unchanged', 'the same form back changes nothing');
select is(
  tests.correct(1, 'a', jsonb_build_object(
    'description', E'Tarimas N10\r\ncon playo', 'requirementsText', E'Botas\r\ny casco',
    'specialRequirements', jsonb_build_array('tarp', 'liftgate'),
    'pickupWindow', jsonb_build_object('start', date_trunc('minute', now() + interval '3 days'),
                                       'end', date_trunc('minute', now() + interval '3 days 4 hours')))),
  'unchanged', 'nor with the line breaks, the order and the minutes a form gives back');
select is((select count(*)::int from public.load_changes where load_id = tests.val('a')), 0, 'and nothing is recorded');
select is(tests.state('a'), 'draft/requested/-/0/1/closed', 'nor counted');
select is(tests.correct(1, 'a', '{"weightKg": 9000}'), 'review', 'the weight changes');
select is(tests.state('a'), 'draft/requested/-/0/2/closed', 'it waits for its quote as before');
select is((select weight_kg from public.loads where id = tests.val('a')), 9000::numeric, 'with the new weight');
select is(tests.told(4, 'brokered_load_changed', 'a'), 1, 'the principal is told');
select is(tests.told(5, 'brokered_load_changed', 'a'), 1, 'and the employee with loads.view');
select is(tests.told(6, 'brokered_load_changed', 'a'), 0, 'not the one without it');
select is(tests.told(7, 'brokered_load_changed', 'a'), 1, 'and the admin');
select ok(
  (select data - array['loadId', 'originCity', 'destinationCity'] = '{"brokered": true, "priceWithdrawn": false}'
   from public.notifications where user_id = tests.id(4) and type::text = 'brokered_load_changed'),
  'without amounts');
select is(tests.correct(1, 'a', '{"weightKg": 9000, "managerNotes": "Rampa 4"}'), 'saved', 'the notes are no review');
select is(tests.told(4, 'brokered_load_changed', 'a'), 1, 'and nobody is told');
select is(tests.correct(1, 'a', '{"weightKg": 9000, "managerNotes": "Rampa 4"}', false, 1000000), 'saved', 'nor is the target');
select is(tests.last_fields('a'), 'target_price_cents', 'which is recorded');
select throws_ok(
  $$ select tests.correct(1, 'a', '{"tollsCents": 1000000}', false, 1000000) $$, '22023', null, 'the tolls stay under it');
select throws_ok(
  $$ select tests.correct(1, 'a', '{"weightKg": 0}') $$, '22023', null, 'a load that is not valid is not saved');
select throws_ok(
  $$ select tests.correct(1, 'a', jsonb_build_object('pickupWindow',
       jsonb_build_object('start', now() - interval '3 hours', 'end', now() - interval '1 hour'))) $$,
  '22023', 'invalid load: pickup window already ended', 'nor one whose pickup passed');

-- ---------------------------------------------------------------------------
-- Every field: what Logística reviews and what it does not
-- ---------------------------------------------------------------------------
select is(tests.correct(1, 'a', f.change || '{"weightKg": 9000, "managerNotes": "Rampa 4"}'::jsonb, false, 1000000), f.outcome,
          f.field || ' → ' || f.outcome)
from (values
  ('tolls_cents', 'saved', '{"tollsCents": 80000}'::jsonb),
  ('origin', 'review', '{"origin": {"address": "Otra 1", "city": "Apodaca", "state": "Nuevo León", "lat": 25.78, "lng": -100.18}}'::jsonb),
  ('destination', 'review', '{"destination": {"address": "Otra 2", "city": "Ramos Arizpe", "state": "Coahuila", "lat": 25.54, "lng": -100.94}}'),
  ('pickup_window', 'review', jsonb_build_object('pickupWindow', jsonb_build_object('start', now() + interval '2 days', 'end', now() + interval '2 days 4 hours'))),
  ('delivery_window', 'review', jsonb_build_object('deliveryWindow', jsonb_build_object('start', now() + interval '5 days', 'end', now() + interval '5 days 4 hours'))),
  ('cargo_type', 'review', '{"cargoType": "general"}'),
  ('description', 'review', '{"description": "Otra mercancía"}'),
  ('volume_m3', 'review', '{"volumeM3": 40}'),
  ('unit', 'review', '{"bodyLengthFt": 48}'),
  ('loading_minutes', 'review', '{"loadingMinutes": 30}'),
  ('unloading_minutes', 'review', '{"unloadingMinutes": 30}'),
  ('special_requirements', 'review', '{"specialRequirements": ["liftgate"]}'),
  ('requirements_text', 'review', '{"requirementsText": "Solo botas"}'),
  ('declared_value_cents', 'review', '{"declaredValueCents": 100}'),
  ('insurance_requirements', 'review', '{"insuranceRequirements": "Daños"}')
) f (field, outcome, change);
select is(
  (select count(distinct c ->> 'field')::int from public.load_changes h, jsonb_array_elements(h.changes) c
   where h.load_id = tests.val('a')), 18, 'each of the 18 fields is recorded under its name');
-- Twenty a minute: the script stops, a person does not get there.
select throws_ok(
  $$ do $d$ begin for i in 1..20 loop perform tests.correct(1, 'a', jsonb_build_object('weightKg', 100 + i)); end loop; end $d$ $$,
  'PT429', 'rate limit exceeded', 'the corrections of one person have a limit');
delete from public.rate_limit_counters where bucket = 'correct_load';
-- A column added to loads or to load_private_details has to be placed: in the
-- list of what a correction may change, or here.
select is(
  (select string_agg(attname, ',' order by attname) from pg_attribute
   where attrelid = 'public.loads'::regclass and attnum > 0 and not attisdropped
     and attname !~ '^(origin|destination)_' and attname not in (
       'pickup_window_start', 'pickup_window_end', 'delivery_window_start', 'delivery_window_end', 'cargo_type', 'description',
       'weight_kg', 'volume_m3', 'unit_type', 'truck_type', 'body_type', 'body_length_ft', 'double_trailer',
       'axle_configuration', 'loading_minutes', 'unloading_minutes', 'special_requirements')),
  'accepted_offer_id,agreed_price_cents,archived_at,brokered,cancellation_reason,cancelled_at,carrier_company_id,contracted_at,'
  || 'created_at,created_by,id,notes,proposed_price_cents,published_at,shipper_company_id,status,updated_at',
  'every column of a load is either compared or not of the client');

-- ---------------------------------------------------------------------------
-- Quoted: an important change needs a new quote, and the person says so first
-- ---------------------------------------------------------------------------
select tests.new_sent('q');
select tests.quote('q', 1200000, 1080000);
select is(tests.correct(1, 'q', '{"managerNotes": "Rampa 9"}'), 'saved', 'the notes leave the quote as it is');
select is(tests.state('q'), 'draft/quoted/1200000/1080000/2/closed', 'with its price');
select throws_ok($$ select tests.correct(1, 'q', '{"tollsCents": 1200000, "managerNotes": "Rampa 9"}', false, null) $$,
  '22023', null, 'the tolls stay under the price that stands');
select throws_ok($$ select tests.correct(1, 'q', '{"weightKg": 9000}') $$, '55000', 'the change needs a new quote',
  'the weight does not change without accepting a new quote');
select is(
  (select l.weight_kg || '/' || tests.state('q') from public.loads l where id = tests.val('q')),
  '8000.00/draft/quoted/1200000/1080000/2/closed', 'and nothing was written');
select is(tests.correct(1, 'q', '{"weightKg": 9000}', true), 'withdrawn', 'accepted, it changes');
select is(tests.state('q'), 'draft/requested/-/0/3/closed', 'both prices fell');
select is((select target_price_cents from public.load_client_prices where load_id = tests.val('q')), 1150000::bigint,
  'the target of the client stays');
select throws_ok($$ select tests.run(1, format('select public.approve_brokered_quote(%L, 1200000, 3)', tests.val('q'))) $$,
  '55000', 'there is no quote to approve', 'the fallen price cannot be accepted');
-- The same amount quoted again for the new work.
select tests.quote('q', 1200000, 1080000);
select throws_ok(
  format($q$ select tests.run(1, format('select public.approve_brokered_quote(%%L, 1200000%s)', tests.val('q'))) $q$, r),
  '55000', 'the load changed since it was read', 'who read the load before does not accept the new quote: ' || w)
from (values (', 1', 'old revision'), ('', 'a page from before N10'), (', null', 'null')) x (r, w);
select throws_ok(
  format($q$ select tests.run(1, format('select public.reject_brokered_quote(%%L, 1200000, null%s)', tests.val('q'))) $q$, r),
  '55000', 'the load changed since it was read', 'nor rejects it: ' || w)
from (values (', 1', 'old revision'), ('', 'a page from before N10')) x (r, w);
select lives_ok($$ select tests.approve('q', 1200000) $$, 'who reads the new one does');
select is(tests.state('q'), 'published/approved/1200000/1080000/3/open', 'and it is published');

-- Turned down by the client: it is already waiting for a quote.
select tests.new_sent('r');
select tests.quote('r', 1200000, 1080000);
select tests.run(1, 'select public.reject_brokered_quote(tests.val(''r''), 1200000, ''Caro'')');
select is(tests.correct(1, 'r', '{"weightKg": 7000}'), 'review', 'a rejected quote needs no confirmation');
select is(tests.state('r'), 'draft/rejected/1200000/1080000/2/closed', 'it stays rejected, with its reason');
select throws_ok($$ select tests.run(4, format('select public.admin_quote_brokered_load(%L, 1100000, 1000000)', tests.val('r'))) $$,
  '55000', 'the load changed since it was read', 'Logística does not quote the load it read before');
select throws_ok($$ select tests.run(4, format('select public.admin_quote_brokered_load(%L, 1100000, 1000000, 1)', tests.val('r'))) $$,
  '55000', 'the load changed since it was read', 'nor naming the old revision');
select lives_ok($$ select tests.quote('r', 1100000, 1000000) $$, 'it quotes the one it reads now');

-- ---------------------------------------------------------------------------
-- Accepted, published and with offers
-- ---------------------------------------------------------------------------
select tests.new_sent('p');
select tests.quote('p', 1200000, 1080000);
select tests.approve('p', 1200000);
select is(array[tests.told(10, 'load_match', 'p'), tests.told(11, 'load_match', 'p')], array[1, 1], 'both carriers are told of it');
select tests.offer('pa', 10, 'p', 1100000, tests.cid(110));
select tests.offer('pb0', 11, 'p', 1090000, tests.cid(111));
select tests.keep('pb', 4, 'select public.counter_offer(tests.val(''pb0''), 1070000)');
select tests.keep('share_a', 10, format('select id from public.create_share_link(''load_internal'', %L)', tests.val('p')));
create table tests.tokens (name text primary key, token text);
insert into tests.tokens select 'internal', tests.run(10, format('select token from public.create_share_link(''load_internal'', %L)', tests.val('p')));
insert into tests.tokens select 'public', tests.run(1, format('select token from public.create_share_link(''load_public'', %L)', tests.val('p')));
create function tests.opens(p_name text)
returns text
language plpgsql
as $$
begin
  if p_name = 'public' then
    return tests.run_anon(format('select public.public_shared_load(%L) ->> ''status''', (select token from tests.tokens where name = p_name)));
  end if;
  return tests.run(10, format('select public.open_internal_share(%L) ->> ''status''', (select token from tests.tokens where name = p_name)));
exception when others then
  return sqlerrm;
end;
$$;
select is(array[tests.opens('internal'), tests.opens('public')], array['negotiating', 'negotiating'], 'its links open');
select is(tests.state('p'), 'negotiating/approved/1200000/1080000/1/open', 'accepted, published and with two offers');

select is(tests.correct(1, 'p', '{"tollsCents": 1170000}', false, 1), 'saved',
  'the tolls, over the old target and under the price, change nothing of it');
select is(tests.state('p'), 'negotiating/approved/1200000/1080000/2/open', 'the price and the offers stand');
select is((select target_price_cents from public.load_client_prices where load_id = tests.val('p')), 1150000::bigint,
  'and an accepted price has no target to change');
select throws_ok($$ select tests.correct(1, 'p', '{"tollsCents": 1200000}') $$, '22023', null, 'the tolls fit in the accepted price');
select throws_ok($$ select tests.correct(1, 'p', '{"weightKg": 20000}') $$, '55000', 'the change needs a new quote',
  'the weight asks first');
select is((select count(*)::int from public.offers where load_id = tests.val('p') and status = 'pending'), 2, 'and closes no offer');
select is(
  tests.correct(1, 'p', '{"weightKg": 20000, "destination": {"address": "Otra 2", "city": "Ramos Arizpe", "state": "Coahuila", "lat": 25.54, "lng": -100.94}}', true),
  'withdrawn', 'accepted, the load goes back to Logística');
select is(tests.state('p'), 'draft/requested/-/0/3/closed', 'unpublished and without a price');
select is(
  (select concat_ws('/', approved_at is null, approved_by is null, quoted_at is null, quoted_by is null, target_price_cents is null,
                    reopened_at is not null) from public.load_client_prices where load_id = tests.val('p')),
  't/t/t/t/t/t', 'nothing of the accepted price is left');
select results_eq(
  $$ select status::text, status_reason from public.offers where id in (tests.val('pa'), tests.val('pb')) $$,
  $$ values ('rejected', 'load_changed'), ('rejected', 'load_changed') $$,
  'the offers of both sides are closed with the reason');
select is(array[tests.told(10, 'load_changed', 'p'), tests.told(11, 'load_changed', 'p')], array[1, 1], 'their carriers are told');
select is(
  (select data from public.notifications where user_id = tests.id(10) and type::text = 'load_changed'),
  jsonb_build_object('loadId', tests.val('p'), 'originCity', 'Monterrey', 'destinationCity', 'Saltillo', 'negotiationId',
                     (select negotiation_id from public.offers where id = tests.val('pa'))),
  'with the route they offered for, and no amount');
select is(tests.told(1, 'load_changed', 'p') + tests.told(3, 'load_changed', 'p'), 0, 'the client is not');
select is(array[tests.sees(10, 'select 1 from public.loads where id = tests.val(''p'')'),
                tests.sees(11, 'select 1 from public.loads where id = tests.val(''p'')')], array[0, 0],
  'under review no carrier sees the load, though it negotiated it');
select is(tests.sees(10, 'select 1 from public.offers where load_id = tests.val(''p'')'), 1, 'its own offers stay in its history');
select is(array[tests.opens('internal'), tests.opens('public')], array['share link not found', 'share link not found'],
  'nor do the links open');
select throws_ok(
  format($q$ select tests.run(%s, 'select public.accept_offer(tests.val(''%s''))') $q$, n, o), '55000', null, 'nobody accepts ' || o)
from (values (4, 'pa'), (11, 'pb')) x (n, o);
select throws_ok($$ select tests.run(10, 'select public.make_offer(tests.val(''p''), 1000000)') $$, '42501', 'load not found',
  'nor offers on it');
select throws_ok($$ select tests.run(3, format('select public.approve_brokered_quote(%L, 1200000, 3)', tests.val('p'))) $$,
  '55000', 'there is no quote to approve', 'nor accepts the old price');

-- Quoted and accepted again: 20 t, which B does not carry.
select tests.quote('p', 1500000, 1350000);
select tests.approve('p', 1500000);
select is(tests.state('p'), 'published/approved/1500000/1350000/3/open', 'a new quote publishes it again');
select is(tests.sees(10, 'select 1 from public.loads where id = tests.val(''p'')'), 1, 'A, which still fits, sees it');
select is(tests.sees(11, 'select 1 from public.loads where id = tests.val(''p'')'), 0, 'B, which no longer does, does not');
select is(array[tests.told(10, 'load_match', 'p'), tests.told(11, 'load_match', 'p')], array[2, 1], 'and only A is told again');
select is(array[tests.opens('internal'), tests.opens('public')], array['published', 'published'], 'the links open again');
select throws_ok(
  $$ select tests.run(11, format('select public.make_offer(%L, 1000000, null, null, null, %L)', tests.val('p'),
       (select published_at from public.loads where id = tests.val('p')))) $$,
  '42501', 'load not found', 'B cannot offer, though it negotiated the load before');
select throws_ok($$ select tests.run(10, 'select public.make_offer(tests.val(''p''), 1100000)') $$,
  '55000', 'the load changed since it was read', 'an app that does not say which load it read does not offer');
select throws_ok(
  $$ select tests.run(10, format('select public.make_offer(%L, 1100000, null, null, null, %L)', tests.val('p'), now() - interval '1 day')) $$,
  '55000', 'the load changed since it was read', 'nor one that read the load before');
select throws_ok($$ select tests.run(7, format('select public.admin_create_offer(%L, %L, 1100000)', tests.val('p'), tests.cid(10))) $$,
  '55000', 'the load changed since it was read', 'nor does the admin in the name of a carrier');
select throws_ok(
  $$ select tests.run(7, format('select public.admin_create_offer(%L, %L, 1100000, null, null, true, %L)', tests.val('p'),
       tests.cid(10), now() - interval '1 day')) $$,
  '55000', 'the load changed since it was read', 'nor contracts it with a screen from before');
select lives_ok($$ select tests.offer('pa2', 10, 'p', 1340000, tests.cid(110)) $$, 'one that read this one does');
select is((select load_changed_at from public.negotiations where load_id = tests.val('p') and carrier_company_id = tests.cid(10)),
  null, 'and negotiates it again');

-- Lighter again: B fits.
select is(tests.correct(1, 'p', '{"weightKg": 6000}', true), 'withdrawn', 'it changes a second time');
select tests.quote('p', 1100000, 1000000);
select tests.approve('p', 1100000);
select is(tests.sees(11, 'select 1 from public.loads where id = tests.val(''p'')'), 1, 'a change also brings a carrier in');

-- ---------------------------------------------------------------------------
-- Contracted: closed
-- ---------------------------------------------------------------------------
select tests.offer('pa3', 10, 'p', 990000, tests.cid(110));
select tests.run(4, 'select public.accept_offer(tests.val(''pa3''))');
select throws_ok(
  format($q$ select tests.correct(1, 'p', %L, true) $q$, c), '55000', 'cannot edit a load in status contracted',
  'once contracted nothing changes: ' || c)
from (values ('{"weightKg": 5000}'), ('{"managerNotes": "x"}')) x (c);
select is(
  (select concat_ws('/', l.agreed_price_cents, p.client_price_cents, l.weight_kg) from public.loads l
   join public.load_client_prices p on p.load_id = l.id where l.id = tests.val('p')),
  '990000/1100000/6000.00', 'the contract is of the last quote and the last weight');

-- ---------------------------------------------------------------------------
-- Who may, and what the hidden target gives away
-- ---------------------------------------------------------------------------
select tests.new_sent('w');
select throws_ok(
  format($q$ select tests.correct(%s, 'w', '{"weightKg": 9000}') $q$, n), '42501', 'load not found', who || ' does not correct it')
from (values (3, 'an employee without loads.send'), (9, 'another client'), (10, 'a carrier'), (4, 'Logística'), (7, 'an admin')) x (n, who);
select throws_ok(
  $$ select tests.run_anon(format('select public.correct_load(%L, %L, 1)', tests.val('w'), tests.payload())) $$, '42501', null, 'nor anon');
select throws_ok($$ select tests.correct(1, 'w', '{"weightKg": 9000}', false, 1150000, 7) $$,
  '55000', 'the load changed since it was read', 'two people do not write over each other');
select throws_ok(
  $$ select tests.run(1, format('select public.correct_load(%L, %L, null)', tests.val('w'), tests.payload('{"weightKg": 9000}'))) $$,
  '55000', 'the load changed since it was read', 'and the revision is not optional');
select is(tests.correct(2, 'w', '{"managerNotes": "Del empleado"}'), 'saved', 'an employee with loads.send does');
select is(tests.correct(2, 'w', '{"managerNotes": "Del empleado"}', false, 1160000), 'saved', 'the target too, which it reads');
select tests.correct(1, 'w', '{"managerNotes": "Del empleado"}');
delete from public.client_permissions where user_id = tests.id(2) and perm = 'loads.view';
select is(tests.correct(2, 'w', '{"managerNotes": "Sin leer"}', false, null), 'saved', 'without loads.view it still may');
select is((select target_price_cents from public.load_client_prices where load_id = tests.val('w')), 1150000::bigint,
  'without erasing the target it does not see');
select is(tests.correct(2, 'w', '{"managerNotes": "Sin leer", "tollsCents": 1150000}', false, 5), 'saved',
  'nor learning it from the tolls');
select is(tests.last_fields('w'), 'tolls_cents', 'nor writing one');
update public.companies set status = 'suspended' where id = tests.cid(1);
select throws_ok($$ select tests.correct(1, 'w', '{"weightKg": 9500}') $$, '42501', 'company is not approved', 'nor a suspended company');
update public.companies set status = 'approved' where id = tests.cid(1);
select tests.keep('own', 1, 'select public.create_load(tests.payload())');
select throws_ok($$ select tests.run(1, format('select public.correct_load(%L, %L, 1)', tests.val('own'), tests.payload())) $$,
  '55000', 'the load was not sent to the platform', 'a draft not sent is edited as before');
select lives_ok($$ select tests.run(1, format('select public.update_load(%L, %L)', tests.val('own'), tests.payload('{"weightKg": 5000}'))) $$,
  'with update_load');
select is((select count(*)::int from public.load_changes where load_id = tests.val('own')), 0, 'and without history');
select throws_ok($$ select tests.run(1, format('select public.update_load(%L, %L)', tests.val('w'), tests.payload())) $$,
  '55000', 'a brokered load cannot be edited', 'which never edits a load of Logística');

-- ---------------------------------------------------------------------------
-- The history
-- ---------------------------------------------------------------------------
create function tests.history(p_n integer)
returns text
language sql
as $$
  select tests.run(p_n, 'select string_agg(concat_ws(''/'', changed_by_name, price_withdrawn, coalesce(client_price_before_cents::text, ''-''),
    coalesce(carrier_price_before_cents::text, ''-''), offers_closed), '' '') from public.logistics_load_changes(tests.val(''p''))');
$$;
select is(tests.history(4),
  'Prueba 1/t/1500000/1350000/1 Prueba 1/t/1200000/1080000/2 Prueba 1/f/-/-/0', 'Logística reads who, the price that fell and the offers closed');
select is(array[tests.history(5), tests.history(7)], array[tests.history(4), tests.history(4)], 'as do its employee with loads.view and the admin');
select throws_ok(
  format($q$ select tests.history(%s) $q$, n), '42501', 'only Logística reads the changes of a load', who || ' does not')
from (values (6, 'an employee without keys'), (1, 'the client'), (10, 'a carrier')) x (n, who);
select is(
  (select c -> 'from' || jsonb_build_array(c -> 'to') from public.load_changes h, jsonb_array_elements(h.changes) c
   where h.load_id = tests.val('p') and h.revision = 3 and c ->> 'field' = 'weight_kg'),
  '[8000, 20000]', 'from what to what');
select is(
  tests.sees(1, 'select 1 from public.client_team_history(100) where event = ''load_corrected'' and load_id = tests.val(''p'')'), 3,
  'and the administrator of the client reads that it was corrected');
select is(
  tests.run(1, 'select concat_ws(''/'', revision, reopened_at is not null) from public.client_loads() where id = tests.val(''p'')'),
  '4/t', 'the client reads the revision');
select is(
  tests.run(5, 'select concat_ws(''/'', revision, reopened_at is not null) from public.logistics_loads(p_load_id => tests.val(''p''))'),
  '4/t', 'and so does Logística');
select is(
  tests.run(7, 'select concat_ws(''/'', revision, reopened_at is not null) from public.admin_brokered_loads() where load_id = tests.val(''p'')'),
  '4/t', 'and the admin');

-- ---------------------------------------------------------------------------
-- A direct load from before N4
-- ---------------------------------------------------------------------------
select tests.keep('d', 1, 'select public.create_load(tests.payload(''{"proposedPriceCents": 1150000}''))');
update public.loads set status = 'published', published_at = now() where id = tests.val('d');
select tests.offer('da', 10, 'd', 1100000, tests.cid(110));
select tests.offer('db', 11, 'd', 1100000, tests.cid(111));
select lives_ok($$ select tests.run(1, format('select public.update_load(%L, %L)', tests.val('d'),
  tests.payload('{"proposedPriceCents": 1200000}'))) $$, 'its price changes');
select is((select count(*)::int from public.offers where load_id = tests.val('d') and status = 'pending'), 2, 'and the offers stand');
select lives_ok($$ select tests.run(1, format('select public.update_load(%L, %L)', tests.val('d'),
  tests.payload('{"proposedPriceCents": 1200000, "weightKg": 20000}'))) $$, 'its weight changes');
select is(
  (select l.status || '/' || count(o.*) filter (where o.status_reason = 'load_changed') from public.loads l
   join public.offers o on o.load_id = l.id where l.id = tests.val('d') group by l.status),
  'published/2', 'and the offers made for the other weight are closed');
select throws_ok($$ select tests.run(1, 'select public.accept_offer(tests.val(''da''))') $$, '55000', null, 'so the client cannot accept them');
select is(array[tests.sees(10, 'select 1 from public.loads where id = tests.val(''d'')'),
                tests.sees(11, 'select 1 from public.loads where id = tests.val(''d'')')], array[1, 0],
  'and the load reaches who carries it');

select * from finish();
rollback;
