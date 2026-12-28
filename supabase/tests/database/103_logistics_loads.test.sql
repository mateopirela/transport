-- L4 · Cargas: operación (L-D1, L-D3, L-D6):
--   * reject_brokered_quote: only the client of the load, only a quoted draft,
--     only the price it saw; the reason is optional; Logística and the admins
--     are told (brokered_quote_rejected), the client and the carriers are not;
--     the load can be quoted again, which clears the rejection;
--   * logistics_cancel_load: the principal or an employee with loads.cancel,
--     with a mandatory reason, only a brokered load that is not contracted;
--     the pending offers are rejected; audited; nobody else;
--   * logistics_loads, logistics_load_facts, logistics_load_offers: the
--     principal and an employee with loads.view, with the filters; nobody else;
--   * confidentiality (§1.2, I6): the client still reads only its price and the
--     carrier only its rate.
begin;
create extension if not exists pgtap with schema extensions;

select plan(104);

create schema tests;
grant usage on schema tests to authenticated, anon;

create function tests.id(p_n integer)
returns uuid
language sql
immutable
as $$ select ('a1010000-0000-4000-8000-' || lpad(p_n::text, 12, '0'))::uuid $$;

create function tests.new_user(p_n integer, p_role text)
returns void
language sql
as $$
  insert into auth.users (id, aud, role, email, email_confirmed_at, raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
  values (tests.id(p_n), 'authenticated', 'authenticated', 'l4-' || p_n || '@l4.test', now(),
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
    'cargoType', 'palletized', 'description', 'Tarimas L4', 'weightKg', 8000, 'unitType', 'dry_van',
    'specialRequirements', jsonb_build_array(), 'proposedPriceCents', 1150000
  );
$$;

grant execute on all functions in schema tests to authenticated, anon;

-- ---------------------------------------------------------------------------
-- Fixtures: 1 P principal · 2 A employee with loads.view and loads.cancel ·
-- 3 B employee with loads.view only · 4 C employee with loads.cancel only ·
-- 5 D employee without permissions · 6 S client · 7 T another client ·
-- 8 M carrier (Gerente) · 9 Z admin · 10 E deactivated employee with the keys
-- ---------------------------------------------------------------------------
select tests.new_user(n, r) from (values
  (1, 'shipper'), (2, 'logistics_employee'), (3, 'logistics_employee'), (4, 'logistics_employee'),
  (5, 'logistics_employee'), (6, 'shipper'), (7, 'shipper'), (8, 'manager'), (9, 'shipper'),
  (10, 'logistics_employee')) u (n, r);
update public.profiles set role = 'logistics', role_before_logistics = 'shipper' where id = tests.id(1);
update public.profiles set role = 'admin' where id = tests.id(9);
update public.profiles set full_name = 'Ana Empleada' where id = tests.id(2);

insert into public.companies (id, type, legal_name, rfc, status) values
  ('c1010000-0000-4000-8000-000000000006', 'shipper', 'Envíos Alfa SA de CV', 'EAL050505GH6', 'approved'),
  ('c1010000-0000-4000-8000-000000000007', 'shipper', 'Otros Envíos Beta SA de CV', 'OEB050505GH7', 'approved'),
  ('c1010000-0000-4000-8000-000000000008', 'carrier', 'Fletes L4 SA de CV', 'FLC040404CD8', 'approved');
update public.profiles p set company_id = ('c1010000-0000-4000-8000-' || right(p.id::text, 12))::uuid
where p.id in (tests.id(6), tests.id(7), tests.id(8));
insert into public.vehicles (id, company_id, kind, plate, unit_type, capacity_kg) values
  ('e1010000-0000-4000-8000-000000000001', 'c1010000-0000-4000-8000-000000000008', 'rigid', 'HL40001', 'dry_van', 30000);
insert into public.documents (company_id, requirement_id, owner_type, owner_id, storage_path, status, expires_at)
select v.company_id, r.id, 'vehicle', v.id, v.company_id || '/vehicle/' || v.id || '/' || gen_random_uuid() || '.pdf',
       'approved', case when r.requires_expiry then now() + interval '1 year' end
from public.vehicles v cross join public.document_requirements r
where v.id = 'e1010000-0000-4000-8000-000000000001'
  and r.owner_type = 'vehicle' and r.is_required and r.archived_at is null;

insert into public.logistics_staff (user_id, invited_by) values
  (tests.id(2), tests.id(1)), (tests.id(3), tests.id(1)), (tests.id(4), tests.id(1)),
  (tests.id(5), tests.id(1)), (tests.id(10), tests.id(1));
insert into public.logistics_permissions (user_id, perm, granted_by) values
  (tests.id(2), 'loads.view', tests.id(1)), (tests.id(2), 'loads.cancel', tests.id(1)),
  (tests.id(3), 'loads.view', tests.id(1)),
  (tests.id(4), 'loads.cancel', tests.id(1));
update public.logistics_staff set active = false, deactivated_at = now() where user_id = tests.id(10);

-- ---------------------------------------------------------------------------
-- The quote: requested, quoted, rejected, quoted again
-- ---------------------------------------------------------------------------
select tests.keep('q', 6, 'select public.request_brokered_load(tests.payload(), null)');
select throws_ok($$ select tests.run(6, 'select public.reject_brokered_quote(tests.val(''q''), 1200000)') $$,
  '55000', 'there is no quote to reject', 'a quote that was not made cannot be rejected');
select tests.run(1, 'select public.admin_quote_brokered_load(tests.val(''q''), 1200000, 1080000)');

select throws_ok(
  format($q$ select tests.run(%s, 'select public.reject_brokered_quote(tests.val(''q''), 1200000)') $q$, n),
  '42501', 'load not found', label || ' cannot reject the quote of a client'
)
from (values (7, 'another client'), (8, 'a carrier'), (1, 'the principal'), (2, 'an employee'), (9, 'an admin')) x (n, label);
select ok(
  not has_function_privilege('anon', 'public.reject_brokered_quote(uuid, bigint, text, integer)', 'execute')
  and not has_function_privilege('anon', 'public.logistics_cancel_load(uuid, text)', 'execute')
  and not has_function_privilege('anon', 'public.logistics_loads(public.load_status[], public.brokered_quote_status[], text, uuid, boolean, text, text, date, date, uuid, integer, integer, boolean)', 'execute')
  and not has_function_privilege('anon', 'public.logistics_load_facts(uuid)', 'execute')
  and not has_function_privilege('anon', 'public.logistics_load_offers(uuid)', 'execute'),
  'anon runs nothing of L4'
);
select throws_ok($$ select tests.run(6, 'select public.reject_brokered_quote(tests.val(''q''), 1100000)') $$,
  '55000', 'the quote changed', 'the client rejects the price it saw, not another');
select throws_ok(
  $$ select tests.run(6, format('select public.reject_brokered_quote(tests.val(''q''), 1200000, %L)', repeat('x', 1001))) $$,
  '22023', 'reason is too long', 'the reason has a limit');
select lives_ok($$ select tests.run(6, 'select public.reject_brokered_quote(tests.val(''q''), 1200000, ''  Muy caro para esta ruta  '')') $$,
  'the client rejects the price');
select results_eq(
  $$ select p.status::text, p.rejection_reason, p.rejected_at is not null, l.status::text
     from public.load_client_prices p join public.loads l on l.id = p.load_id where p.load_id = tests.val('q') $$,
  $$ values ('rejected', 'Muy caro para esta ruta', true, 'draft') $$,
  'the quote is rejected with the reason, and the load stays a draft'
);
select throws_ok($$ select tests.run(6, 'select public.reject_brokered_quote(tests.val(''q''), 1200000)') $$,
  '55000', 'there is no quote to reject', 'a rejected quote is not rejected twice');
select throws_ok($$ select tests.run(6, 'select public.approve_brokered_quote(tests.val(''q''), 1200000)') $$,
  '55000', 'there is no quote to approve', 'nor accepted: it waits for a new price');
select is(
  (select array_agg(user_id order by user_id) from public.notifications
   where type = 'brokered_quote_rejected' and data ->> 'loadId' = tests.val('q')::text and user_id::text like 'a1010000%'),
  array[tests.id(1), tests.id(2), tests.id(3), tests.id(9)],
  'the principal, the employees who read loads and the admin are told'
);
select is(
  (select data ->> 'reason' from public.notifications
   where type = 'brokered_quote_rejected' and user_id = tests.id(1) and data ->> 'loadId' = tests.val('q')::text),
  'Muy caro para esta ruta', 'with the reason'
);
select is(
  (select (data ->> 'brokered')::boolean from public.notifications
   where type = 'brokered_quote_rejected' and user_id = tests.id(1) and data ->> 'loadId' = tests.val('q')::text),
  true, 'marked as brokered (it is removed with the role)'
);
select is(
  (select count(*)::int from public.notifications where type = 'brokered_quote_rejected'
   and user_id in (tests.id(4), tests.id(5), tests.id(6), tests.id(7), tests.id(8), tests.id(10))),
  0, 'not the employees without loads.view, nor a deactivated one, nor the client, nor a carrier'
);
select is(tests.sees(2, $$ select 1 from public.notifications where type = 'brokered_quote_rejected' $$), 1,
  'an employee reads the notice with the second factor');
select is(tests.sees(2, $$ select 1 from public.notifications where type = 'brokered_quote_rejected' $$, 'aal1'), 0,
  'and not without it');
select is(
  tests.run(6, 'select brokered_status::text from public.client_loads() where id = tests.val(''q'')'),
  'rejected', 'the client sees its quote as rejected'
);

-- Quoted again: the rejection is cleared and the client is told, even for the same price.
select throws_ok($$ select tests.run(2, 'select public.admin_quote_brokered_load(tests.val(''q''), 1250000, 1080000)') $$,
  '42501', null, 'an employee does not quote (the principal does)');
select lives_ok($$ select tests.run(1, 'select public.admin_quote_brokered_load(tests.val(''q''), 1200000, 1080000)') $$,
  'the principal quotes it again, even at the same price');
select results_eq(
  $$ select status::text, rejected_at is null, rejection_reason is null from public.load_client_prices where load_id = tests.val('q') $$,
  $$ values ('quoted', true, true) $$,
  'which clears the rejection'
);
select is(
  (select count(*)::int from public.notifications where user_id = tests.id(6) and type = 'brokered_load_quoted'
   and data ->> 'loadId' = tests.val('q')::text),
  2, 'and the client is told of the new quote'
);
select lives_ok($$ select tests.run(6, 'select public.reject_brokered_quote(tests.val(''q''), 1200000)') $$,
  'the client can reject it again, with no reason');
select is((select rejection_reason from public.load_client_prices where load_id = tests.val('q')), null, 'the reason is optional');
select tests.run(1, 'select public.admin_quote_brokered_load(tests.val(''q''), 1200000, 1080000)');
select lives_ok($$ select tests.run(6, 'select public.approve_brokered_quote(tests.val(''q''), 1200000)') $$,
  'and accepts the next price');
select is((select status::text from public.loads where id = tests.val('q')), 'published', 'which publishes the load');
select throws_ok($$ select tests.run(6, 'select public.reject_brokered_quote(tests.val(''q''), 1200000)') $$,
  '55000', 'there is no quote to reject', 'what the client already accepted cannot be rejected');

-- A rejection needs the quote and the timestamp together.
select throws_ok(
  $$ update public.load_client_prices set status = 'rejected' where load_id = tests.val('q') $$,
  '23514', null, 'a rejected quote carries its date'
);

-- ---------------------------------------------------------------------------
-- Confidentiality: the client reads its price, the carrier its rate
-- ---------------------------------------------------------------------------
select tests.keep('offer1', 8,
  'select public.make_offer(tests.val(''q''), 1110000, null, ''e1010000-0000-4000-8000-000000000001'')');
select ok(
  tests.dump(6, 'select * from public.client_loads()') !~ '1080000'
  and tests.dump(6, 'select * from public.load_client_prices') ~ '1200000'
  and tests.sees(6, 'select 1 from public.loads where brokered') = 0
  and tests.sees(6, 'select 1 from public.offers') = 0,
  'the client reads its price, never the carrier''s rate nor an offer'
);
select ok(
  tests.run(8, 'select proposed_price_cents from public.loads where id = tests.val(''q'')') = '1080000'
  and tests.dump(8, 'select * from public.loads where id = tests.val(''q'')') !~ '1200000'
  and tests.sees(8, 'select 1 from public.load_client_prices') = 0,
  'the carrier reads its rate, never the client''s price'
);
select ok(
  tests.dump(6, 'select * from public.notifications') !~ 'Muy caro',
  'the client''s own reason does not come back as someone else''s notice'
);
select throws_ok(
  format($q$ select tests.run(%s, 'select * from public.%s') $q$, n, call), '42501', null,
  label || ' cannot call ' || call
)
from (values
  (6, 'the client', 'logistics_load_facts(tests.val(''''q''''))'),
  (6, 'the client', 'logistics_load_offers(tests.val(''''q''''))'),
  (8, 'a carrier', 'logistics_load_facts(tests.val(''''q''''))'),
  (8, 'a carrier', 'logistics_load_offers(tests.val(''''q''''))'),
  (9, 'the admin', 'logistics_load_offers(tests.val(''''q''''))'),
  (4, 'an employee without loads.view', 'logistics_load_facts(tests.val(''''q''''))'),
  (5, 'an employee without permissions', 'logistics_load_offers(tests.val(''''q''''))'),
  (10, 'a deactivated employee', 'logistics_load_offers(tests.val(''''q''''))')
) x (n, label, call);
select throws_ok(
  format($q$ select tests.run(%s, 'select * from public.logistics_loads()') $q$, n), '42501', 'only Logística reads the loads',
  label || ' cannot list the loads'
)
from (values (6, 'the client'), (7, 'another client'), (8, 'a carrier'), (9, 'the admin'), (4, 'an employee without loads.view'),
             (5, 'an employee without permissions'), (10, 'a deactivated employee')) x (n, label);
select throws_ok($$ select tests.run(1, 'select * from public.logistics_loads()', 'aal1') $$, '42501', null,
  'the principal needs the second factor');
select throws_ok($$ select tests.run(2, 'select * from public.logistics_loads()', 'aal1') $$, '42501', null,
  'and so does an employee');

-- ---------------------------------------------------------------------------
-- The reads of Cargas
-- ---------------------------------------------------------------------------
select tests.keep('q2', 7, 'select public.request_brokered_load(tests.payload(''Guadalajara'', ''Puebla'', 5), 900000)');
select tests.keep('q3', 6, 'select public.request_brokered_load(tests.payload(''Monterrey'', ''Guadalajara'', 9), null)');
select tests.keep('plain', 6, 'select public.create_load(tests.payload())');
select tests.run(1, 'select public.assign_load_responsible(tests.val(''q''), tests.id(2))');
select tests.run(1, 'select public.assign_load_responsible(tests.val(''q2''), tests.id(1))');

select is(tests.sees(1, 'select 1 from public.logistics_loads()'), (select count(*)::int from public.loads where brokered),
  'the principal reads the brokered loads, not the direct one');
select is(tests.sees(2, 'select 1 from public.logistics_loads()'), (select count(*)::int from public.loads where brokered),
  'an employee with loads.view too');
select is(tests.sees(3, 'select 1 from public.logistics_loads()'), (select count(*)::int from public.loads where brokered),
  'with loads.view only');
select is(
  tests.run(1, $$ select (select total_count from public.logistics_loads(p_limit => 2) limit 1)::text || '/' || (select count(*) from public.logistics_loads(p_limit => 2))::text $$),
  (select count(*)::text from public.loads where brokered) || '/2', 'the page holds its limit and the total is the whole list'
);
select is(tests.sees(1, 'select 1 from public.logistics_loads(p_limit => 2, p_offset => 2)'),
  (select count(*)::int - 2 from public.loads where brokered), 'the next page');
select is(tests.sees(1, 'select 1 from public.logistics_loads(p_limit => 0)'), 1, 'a limit below one is one');
select is(
  tests.run(1, $$ select array_agg(x.load_id)::text from (
    select load_id from public.logistics_loads()
    where load_id in (tests.val('q'), tests.val('q2'), tests.val('q3'))) x $$),
  array[tests.val('q2'), tests.val('q3'), tests.val('q')]::text,
  'the requests to quote come first, then by pickup date'
);
select is(tests.run(1, 'select load_id::text from public.logistics_loads(p_shipper => ''beta'')'), tests.val('q2')::text,
  'filters by the name of the client, whatever the case');
select is(tests.sees(1, 'select 1 from public.logistics_loads(p_shipper => ''%'')'), 0, 'the wildcards of LIKE are plain text');
select is(tests.sees(1, 'select 1 from public.logistics_loads(p_origin => ''guadalajara'')'), 1, 'by origin city');
select is(tests.sees(1, 'select 1 from public.logistics_loads(p_origin => ''nuevo león'')'),
  (select count(*)::int from public.loads where brokered and (origin_city || ' ' || origin_state) ilike '%nuevo león%'), 'or state');
select is(tests.sees(1, 'select 1 from public.logistics_loads(p_destination => ''puebla'')'), 1, 'by destination');
select is(tests.sees(1, 'select 1 from public.logistics_loads(p_origin => ''Monterrey'', p_destination => ''Puebla'')'), 0,
  'the filters add up');
select is(tests.run(1, 'select load_id::text from public.logistics_loads(p_responsible_id => tests.id(2))'), tests.val('q')::text,
  'by the person in charge');
select is(tests.sees(1, 'select 1 from public.logistics_loads(p_unassigned => true) where load_id = tests.val(''q3'')'), 1,
  'or the loads nobody is in charge of');
select is(tests.sees(1, 'select 1 from public.logistics_loads(p_unassigned => true) where load_id = tests.val(''q'')'), 0,
  'which leaves out the one that has a person');
select is(tests.run(1, 'select responsible_id::text from public.logistics_loads(p_load_id => tests.val(''q2''))'), tests.id(1)::text,
  'the row says who is in charge');
select is(
  tests.sees(1, $$ select 1 from public.logistics_loads(p_pickup_from => (now() + interval '4 days')::date, p_pickup_to => (now() + interval '6 days')::date) $$),
  1, 'by pickup date range');
select is(tests.sees(1, $$ select 1 from public.logistics_loads(p_pickup_from => (now() + interval '30 days')::date) $$), 0,
  'a range with nothing in it');
select is(
  tests.sees(1, 'select 1 from public.logistics_loads(p_load_statuses => array[''draft'']::public.load_status[], p_quote_statuses => array[''requested'']::public.brokered_quote_status[]) where load_id in (tests.val(''q2''), tests.val(''q3''), tests.val(''q''))'),
  2, 'by status of the load and of the quote');
select is(tests.sees(1, 'select 1 from public.logistics_loads(p_load_id => tests.val(''plain''))'), 0, 'a direct load is not in the list');
select throws_ok(
  $$ select tests.run(1, 'select * from public.logistics_loads(p_shipper => repeat(''x'', 101))') $$,
  '22023', 'filter is too long', 'a filter has a limit');
select is(
  tests.run(1, 'select quote_status::text || client_price_cents::text || carrier_price_cents::text from public.logistics_loads(p_load_id => tests.val(''q''))'),
  'approved12000001080000', 'both prices come with each load (matrix 1.2: loads.view sees them)'
);

select is(tests.run(3, 'select count(*)::text from public.logistics_load_facts(tests.val(''q''))'), '1', 'the facts of a load');
select is(tests.run(3, 'select origin_city from public.logistics_load_facts(tests.val(''q''))'), 'Monterrey', 'with its route');
select is(tests.sees(3, 'select 1 from public.logistics_load_facts(tests.val(''plain''))'), 0, 'not of a direct load');
select is(
  tests.run(3, 'select carrier_name || amount_cents::text || side::text from public.logistics_load_offers(tests.val(''q''))'),
  'Fletes L4 SA de CV1110000carrier', 'the offers with the carrier');
select is(tests.sees(3, 'select 1 from public.logistics_load_offers(tests.val(''plain''))'), 0, 'none of a direct load');

-- ---------------------------------------------------------------------------
-- Cancel with a reason
-- ---------------------------------------------------------------------------
select throws_ok($$ select tests.run(1, 'select public.logistics_cancel_load(tests.val(''q''), null)') $$,
  '22023', 'a reason is required', 'a reason is mandatory');
select throws_ok($$ select tests.run(1, 'select public.logistics_cancel_load(tests.val(''q''), ''   '')') $$,
  '22023', 'a reason is required', 'a blank one does not count');
select throws_ok(
  $$ select tests.run(1, format('select public.logistics_cancel_load(tests.val(''q''), %L)', repeat('x', 1001))) $$,
  '22023', 'reason is too long', 'and it has a limit');
select throws_ok(
  format($q$ select tests.run(%s, 'select public.logistics_cancel_load(tests.val(''q''), ''Motivo'')') $q$, n),
  '42501', 'not allowed to cancel a load', label || ' cannot cancel'
)
from (values (3, 'an employee with loads.view only'), (5, 'an employee without permissions'),
             (10, 'a deactivated employee'), (6, 'the client (it has cancel_load)'), (7, 'another client'),
             (8, 'a carrier'), (9, 'the admin (it has cancel_load)')) x (n, label);
select throws_ok($$ select tests.run(2, 'select public.logistics_cancel_load(tests.val(''q''), ''Motivo'')', 'aal1') $$,
  '42501', null, 'an employee needs the second factor');
select throws_ok($$ select tests.run(1, 'select public.logistics_cancel_load(tests.val(''q''), ''Motivo'')', 'aal1') $$,
  '42501', null, 'and so does the principal');
select throws_ok($$ select tests.run(1, 'select public.logistics_cancel_load(tests.val(''plain''), ''Motivo'')') $$,
  'P0002', 'load not found', 'a direct load is not Logística''s to cancel');
select throws_ok($$ select tests.run(1, 'select public.logistics_cancel_load(gen_random_uuid(), ''Motivo'')') $$,
  'P0002', 'load not found', 'nor one that does not exist');
select is((select status::text from public.loads where id = tests.val('q')), 'negotiating', 'nothing was cancelled by the refusals');

-- A published load with a pending offer: an employee with loads.cancel cancels it.
select lives_ok(
  $$ select tests.run(2, 'select public.logistics_cancel_load(tests.val(''q''), ''  El cliente ya no la necesita  '')') $$,
  'an employee with loads.cancel cancels a published load');
select results_eq(
  $$ select status::text, cancellation_reason, cancelled_at is not null from public.loads where id = tests.val('q') $$,
  $$ values ('cancelled', 'El cliente ya no la necesita', true) $$,
  'with its reason'
);
select results_eq(
  $$ select status::text, status_reason from public.offers where id = tests.val('offer1') $$,
  $$ values ('rejected', 'load_cancelled') $$,
  'and the pending offers are rejected, as cancel_load does'
);
select ok(
  exists (select 1 from public.audit_log where table_name = 'loads' and record_id = tests.val('q')
          and actor_id = tests.id(2) and new_data ->> 'status' = 'cancelled'),
  'the cancellation is in the audit log, by who did it'
);
select throws_ok($$ select tests.run(1, 'select public.logistics_cancel_load(tests.val(''q''), ''Otra vez'')') $$,
  '55000', null, 'a cancelled load is not cancelled again');
select is(
  tests.run(6, 'select cancellation_reason from public.client_loads() where id = tests.val(''q'')'),
  'El cliente ya no la necesita', 'the client reads the reason');

-- The principal cancels a draft with a quote waiting; an employee with only loads.cancel cancels too.
select tests.run(1, 'select public.admin_quote_brokered_load(tests.val(''q3''), 1000000, 900000)');
select lives_ok($$ select tests.run(4, 'select public.logistics_cancel_load(tests.val(''q3''), ''Duplicada'')') $$,
  'an employee with loads.cancel but not loads.view cancels a draft');
select is((select status::text from public.loads where id = tests.val('q3')), 'cancelled', 'it is cancelled');
select lives_ok($$ select tests.run(1, 'select public.logistics_cancel_load(tests.val(''q2''), ''Cliente la retiró'')') $$,
  'the principal cancels a draft that was only requested');

-- A contracted load goes through its trip, not through this.
select tests.keep('q4', 6, 'select public.request_brokered_load(tests.payload(), null)');
select tests.run(1, 'select public.admin_quote_brokered_load(tests.val(''q4''), 1200000, 1080000)');
select tests.run(6, 'select public.approve_brokered_quote(tests.val(''q4''), 1200000)');
select tests.keep('offer4', 8,
  'select public.make_offer(tests.val(''q4''), 1080000, null, ''e1010000-0000-4000-8000-000000000001'')');
select tests.keep('trip4', 1, 'select public.accept_offer(tests.val(''offer4''))');
select throws_ok($$ select tests.run(1, 'select public.logistics_cancel_load(tests.val(''q4''), ''Tarde'')') $$,
  '55000', null, 'a contracted load cannot be cancelled here');
select is((select status::text from public.loads where id = tests.val('q4')), 'contracted', 'it stays contracted');

select * from finish();
rollback;
