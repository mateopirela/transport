-- Z1 · The publishing pause sets itself on a badly rated carrier (N-D21-E1 to E5):
--   * who reads and who changes the two numbers, and that a change stops nobody;
--   * the rating that brings the average below the minimum, with enough ratings,
--     stops new loads; exactly the minimum does not;
--   * what the pause keeps, who is told and who is not;
--   * Logística resumes the carrier, and the ratings from before do not count again;
--   * a pause set by hand, the internal ratings and a minimum of 1.0.
begin;
create extension if not exists pgtap with schema extensions;

select plan(63);

create schema tests;
grant usage on schema tests to authenticated, anon;

create function tests.id(p_n integer)
returns uuid
language sql
immutable
as $$ select ('aa660000-0000-4000-8000-' || lpad(p_n::text, 12, '0'))::uuid $$;
create function tests.co(p_n integer)
returns uuid
language sql
immutable
as $$ select ('ca660000-0000-4000-8000-' || lpad(p_n::text, 12, '0'))::uuid $$;
create function tests.op(p_n integer)
returns uuid
language sql
immutable
as $$ select ('da660000-0000-4000-8000-' || lpad(p_n::text, 12, '0'))::uuid $$;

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
  perform set_config('request.jwt.claims', '', true);
  return v;
exception
  when others then
    execute 'reset role';
    raise;
end;
$$;

create table tests.vals (name text primary key, id uuid);
grant select on tests.vals to authenticated;
create function tests.val(p_name text)
returns uuid
language sql
stable
as $$ select id from tests.vals where name = p_name $$;

-- ---------------------------------------------------------------------------
-- Fixtures
-- ---------------------------------------------------------------------------
-- Client 1 (co 1): 1 main administrator · 2 trips.manage · 3 trips.view · 4 loads.view · 5 to deactivate
-- Client 2 (co 2): 6
-- Carrier (co 3): 7 Gerente · 8 coordinator who ran the trip · 9 coordinator of the same
--   unit · 10 coordinator of another unit · 11 operator · 12 another operator
-- Another carrier (co 4): 13 Gerente
-- 14 admin · 15 principal of Logística · 16 employee directory.view · 17 directory.verify ·
-- 18 loads.view · 19 without permissions
-- Hombre-camión (co 5): 20, Gerente and operator
insert into auth.users (id, aud, role, email, email_confirmed_at, raw_user_meta_data, created_at, updated_at)
select tests.id(n), 'authenticated', 'authenticated', 'z1-' || n || '@z1.test', now(),
       jsonb_build_object('role', case when n in (7, 13, 20) then 'manager' when n in (16, 17, 18, 19) then 'logistics_employee'
                                       else 'shipper' end,
                          'phone', '+525500000000', 'full_name', 'Prueba ' || n), now(), now()
from generate_series(1, 20) n;
insert into public.companies (id, type, legal_name, rfc, status, is_owner_operator) values
  (tests.co(1), 'shipper', 'Envíos Z1 SA de CV', 'EWD050505GH5', 'approved', false),
  (tests.co(2), 'shipper', 'Otros Envíos Z1 SA de CV', 'OEN050505GH9', 'approved', false),
  (tests.co(3), 'carrier', 'Fletes Z1 SA de CV', 'FWD040404CD4', 'approved', false),
  (tests.co(4), 'carrier', 'Otros Fletes Z1 SA de CV', 'OFN040404CD8', 'approved', false),
  (tests.co(5), 'carrier', 'Hombre Camión Z1', 'HCN040404CD7', 'approved', false);
update public.profiles set company_id = tests.co(1) where id = tests.id(1);
update public.profiles set company_id = tests.co(1) where id in (tests.id(2), tests.id(3), tests.id(4), tests.id(5));
update public.profiles set company_id = tests.co(2) where id = tests.id(6);
update public.profiles set company_id = tests.co(3) where id = tests.id(7);
update public.profiles set role = 'coordinator', company_id = tests.co(3) where id in (tests.id(8), tests.id(9), tests.id(10));
update public.profiles set role = 'operator', company_id = tests.co(3) where id in (tests.id(11), tests.id(12));
update public.profiles set company_id = tests.co(4) where id = tests.id(13);
update public.profiles set company_id = tests.co(5) where id = tests.id(20);
update public.profiles set role = 'admin' where id = tests.id(14);
update public.profiles set role = 'logistics', role_before_logistics = 'shipper' where id = tests.id(15);
insert into public.logistics_staff (user_id, invited_by) select tests.id(n), tests.id(15) from generate_series(16, 19) n;
insert into public.logistics_permissions (user_id, perm, granted_by) values
  (tests.id(16), 'directory.view', tests.id(15)), (tests.id(17), 'directory.verify', tests.id(15)),
  (tests.id(18), 'loads.view', tests.id(15));
select tests.run(1, format('select public.set_client_employee_permissions(%L, %L)', tests.id(n), perms))
from (values (2, '{trips.view,trips.manage}'), (3, '{trips.view}'), (4, '{loads.view}'), (5, '{trips.view,trips.manage}')) x (n, perms);

insert into public.business_units (id, company_id, name) values
  ('ba660000-0000-4000-8000-000000000001', tests.co(3), 'Norte'),
  ('ba660000-0000-4000-8000-000000000002', tests.co(3), 'Sur');
insert into public.business_unit_coordinators (business_unit_id, company_id, profile_id, created_at) values
  ('ba660000-0000-4000-8000-000000000001', tests.co(3), tests.id(8), now() - interval '9 days'),
  ('ba660000-0000-4000-8000-000000000001', tests.co(3), tests.id(9), now() - interval '9 days'),
  ('ba660000-0000-4000-8000-000000000002', tests.co(3), tests.id(10), now() - interval '9 days');
insert into public.operators (id, company_id, business_unit_id, full_name, profile_id) values
  (tests.op(11), tests.co(3), 'ba660000-0000-4000-8000-000000000001', 'Óscar Operador', tests.id(11)),
  (tests.op(12), tests.co(3), 'ba660000-0000-4000-8000-000000000001', 'Olga Operadora', tests.id(12));
insert into public.operators (id, company_id, full_name, profile_id) values
  (tests.op(20), tests.co(5), 'Hugo Hombre-Camión', tests.id(20));
insert into public.vehicles (id, company_id, business_unit_id, kind, plate, unit_type, capacity_kg) values
  ('ea660000-0000-4000-8000-000000000003', tests.co(3), 'ba660000-0000-4000-8000-000000000001', 'rigid', 'Z1UNI03', 'dry_van', 9000);
insert into public.vehicles (id, company_id, kind, plate, unit_type, capacity_kg) values
  ('ea660000-0000-4000-8000-000000000005', tests.co(5), 'rigid', 'Z1UNI05', 'dry_van', 9000);

-- A published load of client 1.
create function tests.load(p_name text)
returns uuid
language plpgsql
as $$
declare
  v uuid;
begin
  v := tests.run(1, format('select public.request_brokered_load(%L::jsonb, null)', jsonb_build_object(
    'origin', jsonb_build_object('address', 'Av. Constitución 100', 'city', 'Monterrey', 'state', 'Nuevo León',
                                 'lat', 25.6866, 'lng', -100.3161),
    'destination', jsonb_build_object('address', 'Blvd. V. Carranza 200', 'city', 'Saltillo', 'state', 'Coahuila',
                                      'lat', 25.4383, 'lng', -100.9737),
    'pickupWindow', jsonb_build_object('start', now() + interval '1 day', 'end', now() + interval '1 day 4 hours'),
    'deliveryWindow', jsonb_build_object('start', now() + interval '2 days', 'end', now() + interval '2 days 6 hours'),
    'cargoType', 'palletized', 'description', 'Tarimas Z1', 'weightKg', 8000, 'unitType', 'dry_van',
    'specialRequirements', jsonb_build_array(), 'proposedPriceCents', 1150000)))::uuid;
  insert into tests.vals values (p_name, v);
  perform tests.run(15, format('select public.admin_quote_brokered_load(%L, 1200000, 1080000)', v));
  perform tests.run(1, format('select public.approve_brokered_quote(%L, 1200000)', v));
  return v;
end;
$$;

-- A trip of that load: the offer by user p_offers, then assigned and finished as the owner.
create function tests.trip(p_name text, p_offers integer, p_operator uuid, p_vehicle uuid, p_status public.trip_status)
returns void
language plpgsql
as $$
declare
  v_load uuid := tests.load(p_name || '-load');
  v_offer uuid;
  v_trip uuid;
begin
  v_offer := tests.run(p_offers, format('select public.make_offer(%L, 1080000, null, %L)', v_load, p_vehicle))::uuid;
  v_trip := tests.run(15, format('select public.accept_offer(%L)', v_offer))::uuid;
  update public.trips
  set vehicle_id = p_vehicle, operator_id = p_operator, assigned_at = now(), status = p_status,
      delivered_at = case when p_status in ('delivered', 'closed') then now() end,
      closed_at = case when p_status = 'closed' then now() end
  where id = v_trip;
  insert into tests.vals values (p_name, v_trip);
end;
$$;

-- Every trip is made first: a carrier in pause cannot offer on another load.
select tests.trip('t' || n, 8, tests.op(11), 'ea660000-0000-4000-8000-000000000003', 'delivered') from generate_series(1, 9) n;
select tests.load('new');

create function tests.rate(p_n integer, p_stars integer)
returns text
language sql
as $$ select tests.run(1, format('select public.rate_trip(%L, ''carrier'', %L, %s, null)', tests.val('t' || p_n), tests.co(3), p_stars)) $$;
-- "2.7/6<3.0": the average, how many and the minimum of the pause in force.
create function tests.held()
returns text
language sql
as $$
  select h.rating_average || '/' || h.rating_count || '<' || h.rating_min_average
  from public.carrier_publishing_holds h where h.company_id = tests.co(3) and h.lifted_at is null
$$;
create function tests.told()
returns text
language sql
as $$
  select string_agg(right(n.user_id::text, 2), ',' order by n.user_id)
  from public.notifications n where n.type = 'carrier_held_by_rating' and n.user_id::text like 'aa660000%'
$$;
create function tests.policy(p_n integer, p_aal text default 'aal2')
returns text
language sql
as $$ select tests.run(p_n, 'select p.min_average || ''/'' || p.min_ratings from public.logistics_hold_policy() p', p_aal) $$;
create function tests.set_policy(p_n integer, p_average numeric, p_ratings integer, p_aal text default 'aal2')
returns text
language sql
as $$ select tests.run(p_n, format('select public.set_logistics_hold_policy(%L, %L)', p_average, p_ratings), p_aal) $$;
create function tests.sees(p_n integer)
returns integer
language sql
as $$ select tests.run(p_n, format('select count(*) from public.loads where id = %L', tests.val('new')))::integer $$;

-- ---------------------------------------------------------------------------
-- The two numbers
-- ---------------------------------------------------------------------------
select is(tests.policy(n), '3.0/5', 'user ' || n || ' of Logística reads the rule: under 3 stars from 5 ratings on')
from (values (15), (16), (17)) x (n);
select throws_ok(format('select tests.policy(%s)', n), '42501', null, 'user ' || n || ' does not read it')
from (values (1), (7), (14), (18), (19)) x (n);
select throws_ok($$ select tests.policy(15, 'aal1') $$, '42501', null, 'the principal needs the second factor to read it');
select throws_ok(format('select tests.set_policy(%s, 2, 5)', n), '42501', null, 'user ' || n || ' does not change it')
from (values (1), (7), (14), (16), (17), (19)) x (n);
select throws_ok($$ select tests.set_policy(15, 2, 5, 'aal1') $$, '42501', null, 'the principal needs the second factor to change it');
select throws_ok(format('select tests.set_policy(15, %s, %s)', a, n), '22023', null, 'not ' || a || ' stars from ' || n || ' ratings')
from (values ('0.9', '5'), ('5.1', '5'), ('2.55', '5'), ('null', '5'), ('3', '0'), ('3', '101'), ('3', 'null')) x (a, n);
select lives_ok('select tests.set_policy(15, 3, 5)', 'saving the same numbers is fine');
select is_empty($$ select 1 from public.audit_log where table_name = 'carrier_hold_policy' $$, 'and records no change');
select ok(not has_table_privilege('authenticated', 'public.carrier_hold_policy', 'select, insert, update, delete')
          and not has_table_privilege('anon', 'public.carrier_hold_policy', 'select'), 'the table itself is closed');
select ok(not has_function_privilege(r, f, 'execute'), r || ' does not call ' || f)
from (values ('anon', 'public.logistics_hold_policy()'), ('anon', 'public.set_logistics_hold_policy(numeric, integer)'),
             ('anon', 'public.logistics_carrier_holds(uuid)'), ('authenticated', 'public.hold_badly_rated_carrier()'),
             ('service_role', 'public.hold_badly_rated_carrier()')) x (r, f);

-- ---------------------------------------------------------------------------
-- The rating that stops it
-- ---------------------------------------------------------------------------
select tests.rate(1, 1), tests.rate(2, 3), tests.rate(3, 3), tests.rate(4, 3);
select is(tests.held(), null, 'four ratings with 2.5 stars stop nobody');
select tests.rate(5, 5);
select is(tests.held(), null, 'nor five with exactly 3.0');
select is(tests.sees(8), 1, 'the carrier still sees a new load');

-- Paused by hand before that rating: it stays one pause, with its reason, and nobody is told.
savepoint by_hand;
select tests.run(17, format('select public.logistics_hold_carrier(%L, ''No contesta'')', tests.co(3)));
select tests.rate(6, 1);
select is((select string_agg(coalesce(h.reason, 'auto'), ',') from public.carrier_publishing_holds h where h.company_id = tests.co(3)),
  'No contesta', 'a carrier paused by hand is not paused again');
select is(tests.told(), null, 'and nobody is told');
rollback to savepoint by_hand;

-- With 1.0 as the minimum nobody is below it.
savepoint off;
select tests.set_policy(15, 1, 1);
select tests.rate(6, 1);
select is(tests.held(), null, 'a minimum of 1.0 stops nobody');
rollback to savepoint off;

-- Only what the clients say counts.
savepoint internal;
select tests.set_policy(15, 5, 1);
select is(tests.held(), null, 'changing the numbers stops nobody, even who is below them');
select tests.run(7, format('select public.rate_trip(%L, ''coordinator'', %L, 1, null)', tests.val('t1'), tests.id(8)));
select is(tests.held(), null, 'nor does a rating of a coordinator');
rollback to savepoint internal;

select lives_ok('select tests.rate(6, 1)', 'the sixth rating, one star, is saved');
select is(tests.held(), '2.7/6<3.0', 'and stops the carrier, with the numbers of that moment');
select is(tests.run(n, format('select coalesce(h.reason, ''-'') || ''/'' || coalesce(h.created_by_name, ''-'') || ''/'' || h.rating_average || ''/'' || h.rating_count || ''/'' || h.rating_min_average from public.logistics_carrier_holds(%L) h', tests.co(3))),
  '-/-/2.7/6/3.0', 'user ' || n || ' of Logística reads that its ratings stopped it')
from (values (15), (16), (17)) x (n);
select is(tests.sees(7), 0, 'the Gerente no longer sees a new load');
select is(tests.sees(13), 1, 'another carrier does');
select is(tests.run(8, format('select count(*) from public.trips where id = %L', tests.val('t9')))::integer, 1, 'its trips stay');
select is(tests.told(), '15,17', 'the principal and who can resume it are told, not the client, the carrier or the admin');
select is((select n.data from public.notifications n where n.type = 'carrier_held_by_rating' and n.user_id = tests.id(17)),
  jsonb_build_object('companyId', tests.co(3), 'companyName', 'Fletes Z1 SA de CV', 'average', 2.7, 'ratings', 6, 'logistics', true),
  'with the company and its numbers');
select is(public.logistics_notice_perm('carrier_held_by_rating'), 'directory.verify', 'the notice opens with directory.verify');

select tests.rate(7, 1);
select is((select count(*)::integer from public.carrier_publishing_holds where company_id = tests.co(3)), 1, 'another bad rating does not pause it twice');
select is(tests.told(), '15,17', 'nor tells them twice');

-- ---------------------------------------------------------------------------
-- Resumed: what came before does not count again
-- ---------------------------------------------------------------------------
select lives_ok(format('select tests.run(17, %L)', format('select public.logistics_release_carrier(%L, ''Hablamos con ellos'')', tests.co(3))),
  'an employee with directory.verify resumes it');
select is(tests.sees(8), 1, 'and new loads reach it again');
select is((select string_agg(a.action || ':' || (a.new_data ->> 'lift_reason') || ':' || (a.old_data ? 'rating_average' or a.new_data ?| array['rating_average', 'rating_count', 'rating_min_average'])::text, ',')
           from public.audit_log a where a.table_name = 'carrier_publishing_holds' and a.actor_id = tests.id(17)),
  'update:Hablamos con ellos:false', 'the audit log, which the admin reads, records who resumed it and not its stars');
-- One transaction has one clock: what happened until here moves to yesterday.
update public.trip_ratings set created_at = created_at - interval '1 day' where carrier_company_id = tests.co(3);
update public.carrier_publishing_holds set created_at = created_at - interval '1 day', lifted_at = lifted_at - interval '1 day'
where company_id = tests.co(3);
select tests.rate(8, 1);
select is(tests.held(), null, 'the next bad rating is the first of five, not the eighth');
select lives_ok('select tests.set_policy(15, 3.5, 2)', 'the principal changes the numbers');
select is(tests.policy(15), '3.5/2', 'which are read from then on');
select results_eq(
  $$ select old_data, new_data from public.audit_log where table_name = 'carrier_hold_policy' and actor_id = tests.id(15) $$,
  $$ values ('{"min_average": 3.0, "min_ratings": 5}'::jsonb, '{"min_average": 3.5, "min_ratings": 2}'::jsonb) $$,
  'and the change is audited');
select tests.rate(9, 5);
select is(tests.held(), '3.0/2<3.5', 'with them, the second rating since it was resumed stops it again');

select throws_ok(format('insert into public.carrier_publishing_holds (company_id, reason, rating_average, rating_count, rating_min_average) values (%L, ''Las dos'', 2, 5, 3)', tests.co(4)),
  '23514', null, 'a pause is by hand or by the ratings, not both');
select throws_ok(format('insert into public.carrier_publishing_holds (company_id) values (%L)', tests.co(4)), '23514', null, 'and never without a why');

select tests.run(14, format('select public.admin_set_logistics(%L, false)', tests.id(15)));
select is(tests.told(), '17,17', 'who leaves Logística loses the notices of both pauses');

select * from finish();
rollback;
