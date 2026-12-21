-- L5 · Margen mínimo y aprobaciones (L-D1):
--   * the minimum margin: global (set_logistics_min_margin, the principal only)
--     and per employee (it wins); 0 until set, so nothing changes by itself;
--   * logistics_accept_offer: an employee with offers.respond contracts the
--     offer when the margin reaches their minimum (at it too) and, under it,
--     creates one request for the principal and the offer stays pending;
--     accept_offer refuses the employee; a counteroffer under their minimum is
--     refused; the principal keeps accepting without approval;
--   * logistics_decide_margin_approval: only the principal; approving contracts
--     the offer; declining leaves it pending and closes the way to accept it;
--     an employee cannot approve (not even their own);
--   * a request closes (void) when its offer leaves (another offer contracted,
--     the load cancelled, the offer withdrawn);
--   * the notices: margin_approval_requested to the principal only;
--     margin_approval_decided to the employee who asked;
--   * confidentiality (§1.2): the minimum and the figures are the principal's;
--     the employee reads only the state of a request; the client, the carrier
--     and anon read nothing; no client writes the tables.
begin;
create extension if not exists pgtap with schema extensions;

select plan(128);

create schema tests;
grant usage on schema tests to authenticated, anon;

create function tests.id(p_n integer)
returns uuid
language sql
immutable
as $$ select ('a1050000-0000-4000-8000-' || lpad(p_n::text, 12, '0'))::uuid $$;

create function tests.new_user(p_n integer, p_role text)
returns void
language sql
as $$
  insert into auth.users (id, aud, role, email, email_confirmed_at, raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
  values (tests.id(p_n), 'authenticated', 'authenticated', 'l5-' || p_n || '@l5.test', now(),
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
    'cargoType', 'palletized', 'description', 'Tarimas L5', 'weightKg', 8000, 'unitType', 'dry_van',
    'specialRequirements', jsonb_build_array(), 'proposedPriceCents', 1150000
  );
$$;

grant execute on all functions in schema tests to authenticated, anon;

-- A published brokered load with the client's price and the carrier's rate.
create function tests.published_load(p_name text, p_client bigint, p_carrier bigint)
returns void
language plpgsql
as $$
begin
  perform tests.keep(p_name, 6, 'select public.request_brokered_load(tests.payload(), null)');
  perform tests.run(1, format('select public.admin_quote_brokered_load(%L, %s, %s)',
    tests.val(p_name), p_client, p_carrier));
  perform tests.run(6, format('select public.approve_brokered_quote(%L, %s)', tests.val(p_name), p_client));
end;
$$;
grant execute on function tests.published_load(text, bigint, bigint) to authenticated, anon;

-- The carrier's offer on a load, stored under p_key.
create function tests.offer(p_key text, p_load text, p_user integer, p_vehicle text, p_amount bigint)
returns void
language sql
as $$
  select tests.keep(p_key, p_user,
    format('select public.make_offer(%L, %s, null, %L)', tests.val(p_load), p_amount, p_vehicle));
$$;
grant execute on function tests.offer(text, text, integer, text, bigint) to authenticated, anon;

-- ---------------------------------------------------------------------------
-- Fixtures: 1 P principal · 2 A employee with offers.respond and loads.view ·
-- 3 B employee with offers.respond (own minimum later) · 4 C employee with
-- loads.view only · 5 D deactivated employee with offers.respond ·
-- 6 S client · 7 M carrier · 8 Z admin · 9 N second carrier
-- ---------------------------------------------------------------------------
select tests.new_user(n, r) from (values
  (1, 'shipper'), (2, 'logistics_employee'), (3, 'logistics_employee'), (4, 'logistics_employee'),
  (5, 'logistics_employee'), (6, 'shipper'), (7, 'manager'), (8, 'shipper'), (9, 'manager')) u (n, r);
update public.profiles set role = 'logistics', role_before_logistics = 'shipper' where id = tests.id(1);
update public.profiles set role = 'admin' where id = tests.id(8);
update public.profiles set full_name = 'Ana Empleada' where id = tests.id(2);

insert into public.companies (id, type, legal_name, rfc, status) values
  ('c1050000-0000-4000-8000-000000000006', 'shipper', 'Envíos Alfa SA de CV', 'EAL050505GH6', 'approved'),
  ('c1050000-0000-4000-8000-000000000007', 'carrier', 'Fletes L5 SA de CV', 'FLC040404CD7', 'approved'),
  ('c1050000-0000-4000-8000-000000000009', 'carrier', 'Segundos Fletes L5 SA de CV', 'SFL040404CD9', 'approved');
update public.profiles p set company_id = ('c1050000-0000-4000-8000-' || right(p.id::text, 12))::uuid
where p.id in (tests.id(6), tests.id(7), tests.id(9));
insert into public.vehicles (id, company_id, kind, plate, unit_type, capacity_kg) values
  ('e1050000-0000-4000-8000-000000000001', 'c1050000-0000-4000-8000-000000000007', 'rigid', 'HL50001', 'dry_van', 30000),
  ('e1050000-0000-4000-8000-000000000002', 'c1050000-0000-4000-8000-000000000009', 'rigid', 'HL50002', 'dry_van', 30000);
insert into public.documents (company_id, requirement_id, owner_type, owner_id, storage_path, status, expires_at)
select v.company_id, r.id, 'vehicle', v.id, v.company_id || '/vehicle/' || v.id || '/' || gen_random_uuid() || '.pdf',
       'approved', case when r.requires_expiry then now() + interval '1 year' end
from public.vehicles v cross join public.document_requirements r
where v.id in ('e1050000-0000-4000-8000-000000000001', 'e1050000-0000-4000-8000-000000000002')
  and r.owner_type = 'vehicle' and r.is_required and r.archived_at is null;

insert into public.logistics_staff (user_id, invited_by) values
  (tests.id(2), tests.id(1)), (tests.id(3), tests.id(1)), (tests.id(4), tests.id(1)), (tests.id(5), tests.id(1));
insert into public.logistics_permissions (user_id, perm, granted_by) values
  (tests.id(2), 'offers.respond', tests.id(1)), (tests.id(2), 'loads.view', tests.id(1)),
  (tests.id(3), 'offers.respond', tests.id(1)),
  (tests.id(4), 'loads.view', tests.id(1)),
  (tests.id(5), 'offers.respond', tests.id(1));
update public.logistics_staff set active = false, deactivated_at = now() where user_id = tests.id(5);

-- ---------------------------------------------------------------------------
-- The minimum: 0 until the principal sets it; only the principal reads and sets it
-- ---------------------------------------------------------------------------
select is(tests.run(1, 'select public.logistics_min_margin()'), '0', 'the minimum margin is 0 until it is set');
select throws_ok(
  format($q$ select tests.run(%s, 'select public.logistics_min_margin()') $q$, n),
  '42501', null, label || ' does not read the minimum margin'
)
from (values (2, 'an employee'), (6, 'a client'), (7, 'a carrier'), (8, 'the admin')) x (n, label);
select throws_ok(
  format($q$ select tests.run(%s, 'select public.set_logistics_min_margin(100)') $q$, n),
  '42501', null, label || ' does not set the minimum margin'
)
from (values (2, 'an employee'), (6, 'a client'), (7, 'a carrier'), (8, 'the admin')) x (n, label);
select throws_ok($$ select tests.run(1, 'select public.set_logistics_min_margin(-1)') $$, '22023', null, 'a negative minimum is refused');
select throws_ok($$ select tests.run(1, 'select public.set_logistics_min_margin(null)') $$, '22023', null, 'and none at all');
select throws_ok($$ select tests.run(1, 'select public.set_logistics_min_margin(10000000001)') $$, '22023', null, 'and one out of range');
select throws_ok($$ select tests.run(1, 'select public.set_logistics_min_margin(150000)', 'aal1') $$, '42501', null,
  'the principal needs the second factor to set it');
select lives_ok($$ select tests.run(1, 'select public.set_logistics_min_margin(150000)') $$, 'the principal sets the global minimum (1,500 pesos)');
select is(tests.run(1, 'select public.logistics_min_margin()'), '150000', 'and reads it');
select ok(exists (select 1 from public.audit_log where table_name = 'logistics_margin_policy' and actor_id = tests.id(1)
                  and new_data ->> 'min_margin_cents' = '150000'), 'the change is in the audit log');
select is(tests.sees(2, 'select 1 from public.logistics_margin_policy'), 0, 'an employee reads no row of the policy');
select is(tests.sees(6, 'select 1 from public.logistics_margin_policy'), 0, 'nor a client');
select is(tests.sees(1, 'select 1 from public.logistics_margin_policy'), 1, 'the principal does');
select is(tests.sees(8, 'select 1 from public.logistics_margin_policy'), 1, 'and the admin');

-- ---------------------------------------------------------------------------
-- Below the minimum: a request, the offer waits
-- ---------------------------------------------------------------------------
select tests.published_load('q', 1200000, 1000000);
select tests.offer('offer1', 'q', 7, 'e1050000-0000-4000-8000-000000000001', 1100000);

select throws_ok($$ select tests.run(2, 'select public.accept_offer(tests.val(''offer1''))') $$,
  '42501', 'an employee of Logística accepts through logistics_accept_offer', 'an employee does not use accept_offer');
select throws_ok(
  format($q$ select tests.run(%s, 'select * from public.logistics_accept_offer(tests.val(''offer1''))') $q$, n),
  '42501', 'not allowed to answer offers', label || ' cannot accept through logistics_accept_offer'
)
from (values (1, 'the principal'), (4, 'an employee without offers.respond'), (5, 'a deactivated employee'),
             (6, 'the client'), (7, 'the carrier'), (8, 'the admin')) x (n, label);
select throws_ok($$ select tests.run(2, 'select * from public.logistics_accept_offer(tests.val(''offer1''))', 'aal1') $$,
  '42501', 'not allowed to answer offers', 'nor without the second factor');
select throws_ok($$ select tests.run(2, 'select * from public.logistics_accept_offer(gen_random_uuid())') $$,
  '42501', 'offer not found', 'nor an offer that does not exist');
select is((select status::text from public.offers where id = tests.val('offer1')), 'pending', 'the refusals changed nothing');

select is(tests.run(2, 'select outcome from public.logistics_accept_offer(tests.val(''offer1''))'), 'waiting',
  'an employee under the minimum waits for the principal');
insert into tests.vals select 'app1', id from public.logistics_margin_approvals where offer_id = tests.val('offer1');
select results_eq(
  $$ select a.status, a.amount_cents, a.client_price_cents, a.margin_cents, a.min_margin_cents, a.requested_by
     from public.logistics_margin_approvals a where a.offer_id = tests.val('offer1') $$,
  $$ values ('pending', 1100000::bigint, 1200000::bigint, 100000::bigint, 150000::bigint, tests.id(2)) $$,
  'one request, with the figures of that moment'
);
select is((select status::text from public.offers where id = tests.val('offer1')), 'pending', 'the offer is still pending');
select is((select status::text from public.loads where id = tests.val('q')), 'negotiating', 'and the load is not contracted');
select is((select count(*)::int from public.trips where load_id = tests.val('q')), 0, 'there is no trip');
select is(tests.run(3, 'select approval::text from public.logistics_accept_offer(tests.val(''offer1''))'),
  tests.val('app1')::text, 'another employee who accepts the same offer shares the request');
select is((select count(*)::int from public.logistics_margin_approvals where offer_id = tests.val('offer1')), 1, 'which is still one');
select is(
  (select array_agg(user_id order by user_id) from public.notifications
   where type = 'margin_approval_requested' and data ->> 'loadId' = tests.val('q')::text and user_id::text like 'a1050000%'),
  array[tests.id(1)], 'only the principal is told, once'
);
select is(
  (select data ->> 'requesterName' from public.notifications where type = 'margin_approval_requested' and user_id = tests.id(1)
   and data ->> 'loadId' = tests.val('q')::text),
  'Ana Empleada', 'with who asked');
select ok(exists (select 1 from public.audit_log where table_name = 'logistics_margin_approvals'
                  and actor_id = tests.id(2) and action = 'insert'), 'the request is in the audit log, by the employee');

-- What each one reads.
select is(tests.sees(1, 'select 1 from public.logistics_margin_approvals_inbox()'), 1, 'the principal reads the inbox');
select is(tests.run(1, 'select margin_cents || ''/'' || min_margin_cents from public.logistics_margin_approvals_inbox()'),
  '100000/150000', 'with the figures');
select throws_ok(
  format($q$ select tests.run(%s, 'select * from public.logistics_margin_approvals_inbox()') $q$, n),
  '42501', null, label || ' does not read the inbox'
)
from (values (2, 'an employee'), (4, 'another employee'), (6, 'a client'), (7, 'a carrier'), (8, 'the admin')) x (n, label);
select is(tests.run(2, 'select status from public.logistics_load_margin_approvals(tests.val(''q''))'), 'pending',
  'the employee reads that the request waits');
select is(tests.run(4, 'select status from public.logistics_load_margin_approvals(tests.val(''q''))'), 'pending',
  'and so does one with loads.view');
select ok(tests.dump(2, 'select * from public.logistics_load_margin_approvals(tests.val(''q''))') !~ '100000|150000'
          and tests.run(2, 'select margin_cents is null from public.logistics_load_margin_approvals(tests.val(''q''))') = 'true',
  'but never the figures');
select is(tests.run(4, 'select requester_name is null and requested_by is null from public.logistics_load_margin_approvals(tests.val(''q''))'), 'true',
  'another employee does not read who asked');
select isnt(tests.run(2, 'select requester_name from public.logistics_load_margin_approvals(tests.val(''q''))'), null,
  'the one who asked reads their own name');
select is(tests.run(1, 'select margin_cents from public.logistics_load_margin_approvals(tests.val(''q''))'), '100000',
  'which the principal reads');
select throws_ok(
  format($q$ select tests.run(%s, 'select * from public.logistics_load_margin_approvals(tests.val(''q''))') $q$, n),
  '42501', null, label || ' does not read the requests of a load'
)
from (values (3, 'an employee without loads.view'), (5, 'a deactivated employee'), (6, 'a client'), (7, 'a carrier'), (8, 'the admin')) x (n, label);
select is(tests.sees(2, 'select 1 from public.logistics_margin_approvals'), 0, 'no employee reads the table');
select is(tests.sees(6, 'select 1 from public.logistics_margin_approvals'), 0, 'nor a client');
select is(tests.sees(7, 'select 1 from public.logistics_margin_approvals'), 0, 'nor a carrier');
select is(tests.sees(1, 'select 1 from public.logistics_margin_approvals'), 1, 'the principal does');
select throws_ok(
  format($q$ select tests.run(%s, 'insert into public.logistics_margin_approvals (offer_id, load_id, requested_by, amount_cents, client_price_cents, margin_cents, min_margin_cents) values (tests.val(''offer1''), tests.val(''q''), tests.id(1), 1, 3, 2, 3)') $q$, n),
  '42501', null, label || ' cannot write the table'
)
from (values (1, 'the principal'), (2, 'an employee'), (8, 'the admin')) x (n, label);
select throws_ok(
  $$ select tests.run(1, 'update public.logistics_margin_approvals set status = ''approved''') $$,
  '42501', null, 'nobody approves with an update');
select ok(
  not has_function_privilege('anon', 'public.logistics_accept_offer(uuid)', 'execute')
  and not has_function_privilege('anon', 'public.logistics_decide_margin_approval(uuid, boolean, text)', 'execute')
  and not has_function_privilege('anon', 'public.logistics_margin_approvals_inbox(integer)', 'execute')
  and not has_function_privilege('anon', 'public.logistics_load_margin_approvals(uuid)', 'execute')
  and not has_function_privilege('anon', 'public.logistics_min_margin()', 'execute')
  and not has_function_privilege('anon', 'public.set_logistics_min_margin(bigint)', 'execute')
  and not has_function_privilege('authenticated', 'public.logistics_min_margin_for(uuid)', 'execute'),
  'anon runs nothing of L5, and nobody the helper');

-- Nobody but the principal decides, not even the employee who asked.
select throws_ok(
  format($q$ select tests.run(%s, 'select public.logistics_decide_margin_approval(''%s'', true)') $q$, n, tests.val('app1')),
  '42501', null, label || ' cannot approve'
)
from (values (2, 'the employee who asked'), (3, 'another employee'), (6, 'a client'), (7, 'a carrier'), (8, 'the admin')) x (n, label);
select throws_ok($$ select tests.run(1, 'select public.logistics_decide_margin_approval(tests.val(''app1''), true)', 'aal1') $$,
  '42501', null, 'the principal needs the second factor');
select throws_ok($$ select tests.run(1, 'select public.logistics_decide_margin_approval(gen_random_uuid(), true)') $$,
  'P0002', 'request not found', 'a request that does not exist');
select throws_ok($$ select tests.run(1, 'select public.logistics_decide_margin_approval(tests.val(''app1''), null)') $$,
  '22023', null, 'an answer is yes or no');
select throws_ok(
  $$ select tests.run(1, format('select public.logistics_decide_margin_approval(tests.val(''app1''), false, %L)', repeat('x', 1001))) $$,
  '22023', 'note is too long', 'the note has a limit');
select is((select status from public.logistics_margin_approvals where offer_id = tests.val('offer1')), 'pending', 'the refusals changed nothing');

-- The principal declines: the offer stays pending, and the employee cannot accept it again.
select lives_ok($$ select tests.run(1, 'select public.logistics_decide_margin_approval(tests.val(''app1''), false, ''  Pide más al transportista  '')') $$,
  'the principal declines');
select results_eq(
  $$ select status, decided_by, decision_note, decided_at is not null from public.logistics_margin_approvals where offer_id = tests.val('offer1') $$,
  $$ values ('rejected', tests.id(1), 'Pide más al transportista', true) $$, 'with his note');
select is((select status::text from public.offers where id = tests.val('offer1')), 'pending', 'the offer is still pending');
select is((select (data ->> 'approved') || ':' || (data ->> 'note') from public.notifications where type = 'margin_approval_decided' and user_id = tests.id(2)),
  'false:Pide más al transportista', 'the employee who asked is told, with the note');
select is((select count(*)::int from public.notifications where type = 'margin_approval_decided' and user_id <> tests.id(2)), 0, 'nobody else is');
select throws_ok($$ select tests.run(1, 'select public.logistics_decide_margin_approval(tests.val(''app1''), true)') $$,
  '55000', 'request already answered', 'an answered request is not answered twice');
select throws_ok($$ select tests.run(2, 'select * from public.logistics_accept_offer(tests.val(''offer1''))') $$,
  '55000', 'the principal did not approve this margin', 'the employee cannot ask again for what he declined');
select is(tests.run(2, 'select status from public.logistics_load_margin_approvals(tests.val(''q''))'), 'rejected', 'and reads that it was declined');
select is(tests.run(2, 'select decision_note from public.logistics_load_margin_approvals(tests.val(''q''))'), 'Pide más al transportista', 'with the note');

-- A counteroffer under the minimum is refused to the employee; at it, it goes.
select throws_ok($$ select tests.run(2, 'select public.counter_offer(tests.val(''offer1''), 1060000)') $$,
  '55000', 'the counteroffer leaves the margin under the minimum', 'an employee does not counter under their minimum');
select throws_ok($$ select tests.run(2, 'select public.counter_offer(tests.val(''offer1''), 1100000)') $$,
  '55000', 'the counteroffer leaves the margin under the minimum', 'even at the price of the offer they could not accept');
select throws_ok($$ select tests.run(2, 'select public.counter_offer(tests.val(''offer1''), 1300000)') $$,
  '22023', 'the carrier price cannot be over the client price', 'nor over the client''s price (as always)');
select throws_ok($$ select tests.run(4, 'select public.counter_offer(tests.val(''offer1''), 1000000)') $$,
  '42501', 'offer not found', 'an employee without offers.respond does not counter');
select throws_ok($$ select tests.run(4, 'select public.reject_offer(tests.val(''offer1''))') $$,
  '42501', 'offer not found', 'nor reject');
select lives_ok($$ select tests.run(2, 'select public.counter_offer(tests.val(''offer1''), 1050000)') $$,
  'at the minimum (1,500 pesos) the employee counters');
select is((select status::text from public.offers where id = tests.val('offer1')), 'countered', 'the offer is countered');
select is((select count(*)::int from public.logistics_margin_approvals where status = 'pending'), 0, 'no request is left waiting');

-- ---------------------------------------------------------------------------
-- At the minimum, or over it: contracted without approval
-- ---------------------------------------------------------------------------
select tests.published_load('q2', 1200000, 1000000);
select tests.offer('offer2', 'q2', 7, 'e1050000-0000-4000-8000-000000000001', 1050000);
select is(tests.run(2, 'select outcome from public.logistics_accept_offer(tests.val(''offer2''))'), 'accepted',
  'a margin equal to the minimum is contracted');
select is((select status::text from public.loads where id = tests.val('q2')), 'contracted', 'the load is contracted');
select is((select count(*)::int from public.trips where load_id = tests.val('q2')), 1, 'and its trip created');
select is((select count(*)::int from public.logistics_margin_approvals where load_id = tests.val('q2')), 0, 'with no request');

select tests.published_load('q3', 1200000, 1000000);
select tests.offer('offer3', 'q3', 7, 'e1050000-0000-4000-8000-000000000001', 1050001);
select is(tests.run(2, 'select outcome from public.logistics_accept_offer(tests.val(''offer3''))'), 'waiting',
  'one cent under the minimum waits');
select is((select status from public.logistics_margin_approvals where offer_id = tests.val('offer3')), 'pending', 'with its request');

-- The employee's own minimum wins over the global one.
select lives_ok($$ select tests.run(1, 'select public.set_logistics_employee_limits(tests.id(3), 0, 0)') $$, 'the principal gives B a minimum of their own: 0');
select is(tests.run(3, 'select outcome from public.logistics_accept_offer(tests.val(''offer3''))'), 'accepted',
  'B contracts the same offer, over their own minimum');
select is((select status from public.logistics_margin_approvals where offer_id = tests.val('offer3')), 'void',
  'which closes the request that waited for it');
select is((select status::text from public.loads where id = tests.val('q3')), 'contracted', 'the load is contracted');

-- The principal accepts at any margin, with accept_offer.
select tests.published_load('q4', 1200000, 1000000);
select tests.offer('offer4', 'q4', 7, 'e1050000-0000-4000-8000-000000000001', 1190000);
select lives_ok($$ select tests.run(1, 'select public.accept_offer(tests.val(''offer4''))') $$,
  'the principal accepts an offer that leaves 100 pesos, with no approval');
select is((select status::text from public.loads where id = tests.val('q4')), 'contracted', 'it is contracted');

-- ---------------------------------------------------------------------------
-- Approving contracts the offer; the other requests of the load close
-- ---------------------------------------------------------------------------
select lives_ok($$ select tests.run(1, 'select public.set_logistics_employee_limits(tests.id(3), 0, null)') $$, 'B follows the global minimum again');
select tests.published_load('q5', 1200000, 1000000);
select tests.offer('offer5a', 'q5', 7, 'e1050000-0000-4000-8000-000000000001', 1100000);
select tests.offer('offer5b', 'q5', 9, 'e1050000-0000-4000-8000-000000000002', 1120000);
select tests.run(2, 'select outcome from public.logistics_accept_offer(tests.val(''offer5a''))');
select tests.run(3, 'select outcome from public.logistics_accept_offer(tests.val(''offer5b''))');
insert into tests.vals select 'app5a', id from public.logistics_margin_approvals where offer_id = tests.val('offer5a');
insert into tests.vals select 'app5b', id from public.logistics_margin_approvals where offer_id = tests.val('offer5b');
select is((select count(*)::int from public.logistics_margin_approvals where load_id = tests.val('q5') and status = 'pending'), 2,
  'two offers of a load can wait at once');
select is((select count(*)::int from public.notifications where type = 'margin_approval_requested' and data ->> 'loadId' = tests.val('q5')::text
           and user_id = tests.id(1)), 2, 'and the principal is told of each');
select lives_ok($$ select tests.run(1, 'select public.logistics_decide_margin_approval(tests.val(''app5a''), true, ''Cliente frecuente'')') $$,
  'the principal approves the first');
select results_eq(
  $$ select a.status, a.decided_by, o.status::text from public.logistics_margin_approvals a join public.offers o on o.id = a.offer_id
     where a.id = tests.val('app5a') $$,
  $$ values ('approved', tests.id(1), 'accepted') $$, 'it is approved and the offer accepted');
select is((select status::text from public.loads where id = tests.val('q5')), 'contracted', 'the load is contracted');
select is((select count(*)::int from public.trips where load_id = tests.val('q5')), 1, 'with its trip');
select is((select agreed_price_cents from public.loads where id = tests.val('q5')), 1100000::bigint, 'at the offer''s price');
select is((select status from public.logistics_margin_approvals where id = tests.val('app5b')), 'void', 'the request of the other offer closes');
select is((select status::text from public.offers where id = tests.val('offer5b')), 'rejected', 'as the offer does');
select is((select data ->> 'approved' from public.notifications where type = 'margin_approval_decided' and user_id = tests.id(2)
           and data ->> 'loadId' = tests.val('q5')::text), 'true', 'the employee who asked is told it was approved');
select throws_ok($$ select tests.run(1, 'select public.logistics_decide_margin_approval(tests.val(''app5b''), true)') $$,
  '55000', null, 'a closed request cannot be approved');
select throws_ok($$ select tests.run(1, 'select public.logistics_decide_margin_approval(tests.val(''app5a''), true)') $$,
  '55000', null, 'nor the one already approved');
select is(tests.sees(1, 'select 1 from public.logistics_margin_approvals_inbox()'), 2, 'the inbox lists what was answered (not what closed)');

-- A load cancelled closes its requests.
select tests.published_load('q6', 1200000, 1000000);
select tests.offer('offer6', 'q6', 7, 'e1050000-0000-4000-8000-000000000001', 1100000);
select tests.run(2, 'select outcome from public.logistics_accept_offer(tests.val(''offer6''))');
select lives_ok($$ select tests.run(1, 'select public.logistics_cancel_load(tests.val(''q6''), ''Cliente la retiró'')') $$, 'the principal cancels the load');
select is((select status from public.logistics_margin_approvals where offer_id = tests.val('offer6')), 'void', 'its request closes');
select throws_ok($$ select tests.run(1, format('select public.logistics_decide_margin_approval(%L, true)', (select id from public.logistics_margin_approvals where offer_id = tests.val('offer6')))) $$,
  '55000', null, 'and cannot be approved');

-- The carrier withdraws its offer: the request closes.
select tests.published_load('q7', 1200000, 1000000);
select tests.offer('offer7', 'q7', 7, 'e1050000-0000-4000-8000-000000000001', 1100000);
select tests.run(2, 'select outcome from public.logistics_accept_offer(tests.val(''offer7''))');
select lives_ok($$ select tests.run(7, 'select public.withdraw_offer(tests.val(''offer7''))') $$, 'the carrier withdraws it');
select is((select status from public.logistics_margin_approvals where offer_id = tests.val('offer7')), 'void', 'the request closes');

-- Nothing of this reaches the client or the carrier.
select ok(tests.dump(6, 'select * from public.client_loads()') !~ '(^|[^0-9a-f])(150000|1100000|1050000)([^0-9a-f]|$)',
  'the client reads neither the minimum nor the carriers'' amounts');
select is((select count(*)::int from public.notifications where type in ('margin_approval_requested', 'margin_approval_decided')
           and user_id in (tests.id(6), tests.id(7), tests.id(9), tests.id(4), tests.id(5), tests.id(8))), 0,
  'no notice of a margin reaches a client, a carrier, the admin, another employee or a deactivated one');
select is(tests.sees(7, 'select 1 from public.logistics_margin_approvals'), 0, 'the carrier reads no request');

select * from finish();
rollback;
