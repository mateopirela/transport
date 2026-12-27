-- N7 · Ratings of a finished trip and the publishing pause (N-D7):
--   * who rates whom, once, and only when the trip finished; a trip nobody
--     coordinated; whoever drives their own unit;
--   * the reading matrix: each rating against every role, another company included;
--   * the stars of a carrier for clients, without comments;
--   * the pause: who sets and lifts it, its record, and that new loads stop
--     reaching the carrier while its negotiations and trips go on.
begin;
create extension if not exists pgtap with schema extensions;

select plan(163);

create schema tests;
grant usage on schema tests to authenticated, anon;

create function tests.id(p_n integer)
returns uuid
language sql
immutable
as $$ select ('aa370000-0000-4000-8000-' || lpad(p_n::text, 12, '0'))::uuid $$;
create function tests.co(p_n integer)
returns uuid
language sql
immutable
as $$ select ('ca370000-0000-4000-8000-' || lpad(p_n::text, 12, '0'))::uuid $$;
create function tests.op(p_n integer)
returns uuid
language sql
immutable
as $$ select ('da370000-0000-4000-8000-' || lpad(p_n::text, 12, '0'))::uuid $$;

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
select tests.id(n), 'authenticated', 'authenticated', 'n7-' || n || '@n7.test', now(),
       jsonb_build_object('role', case when n in (7, 13, 20) then 'manager' when n in (16, 17, 18, 19) then 'logistics_employee'
                                       else 'shipper' end,
                          'phone', '+525500000000', 'full_name', 'Prueba ' || n), now(), now()
from generate_series(1, 20) n;
insert into public.companies (id, type, legal_name, rfc, status, is_owner_operator) values
  (tests.co(1), 'shipper', 'Envíos N7 SA de CV', 'EWD050505GH5', 'approved', false),
  (tests.co(2), 'shipper', 'Otros Envíos N7 SA de CV', 'OEN050505GH9', 'approved', false),
  (tests.co(3), 'carrier', 'Fletes N7 SA de CV', 'FWD040404CD4', 'approved', false),
  (tests.co(4), 'carrier', 'Otros Fletes N7 SA de CV', 'OFN040404CD8', 'approved', false),
  (tests.co(5), 'carrier', 'Hombre Camión N7', 'HCN040404CD7', 'approved', false);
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
  ('ba370000-0000-4000-8000-000000000001', tests.co(3), 'Norte'),
  ('ba370000-0000-4000-8000-000000000002', tests.co(3), 'Sur');
insert into public.business_unit_coordinators (business_unit_id, company_id, profile_id, created_at) values
  ('ba370000-0000-4000-8000-000000000001', tests.co(3), tests.id(8), now() - interval '9 days'),
  ('ba370000-0000-4000-8000-000000000001', tests.co(3), tests.id(9), now() - interval '9 days'),
  ('ba370000-0000-4000-8000-000000000002', tests.co(3), tests.id(10), now() - interval '9 days');
insert into public.operators (id, company_id, business_unit_id, full_name, profile_id) values
  (tests.op(11), tests.co(3), 'ba370000-0000-4000-8000-000000000001', 'Óscar Operador', tests.id(11)),
  (tests.op(12), tests.co(3), 'ba370000-0000-4000-8000-000000000001', 'Olga Operadora', tests.id(12));
insert into public.operators (id, company_id, full_name, profile_id) values
  (tests.op(20), tests.co(5), 'Hugo Hombre-Camión', tests.id(20));
insert into public.vehicles (id, company_id, business_unit_id, kind, plate, unit_type, capacity_kg) values
  ('ea370000-0000-4000-8000-000000000003', tests.co(3), 'ba370000-0000-4000-8000-000000000001', 'rigid', 'N7UNI03', 'dry_van', 9000);
insert into public.vehicles (id, company_id, kind, plate, unit_type, capacity_kg) values
  ('ea370000-0000-4000-8000-000000000005', tests.co(5), 'rigid', 'N7UNI05', 'dry_van', 9000);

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
    'cargoType', 'palletized', 'description', 'Tarimas N7', 'weightKg', 8000, 'unitType', 'dry_van',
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

-- run: 8 made its offer, so 8 ran it · alone: the Gerente did it all, in a unit with two
-- coordinators · solo: the hombre-camión · road: not finished
select tests.trip('run', 8, tests.op(11), 'ea370000-0000-4000-8000-000000000003', 'delivered');
select tests.trip('alone', 7, tests.op(12), 'ea370000-0000-4000-8000-000000000003', 'closed');
select tests.trip('solo', 20, tests.op(20), 'ea370000-0000-4000-8000-000000000005', 'closed');
select tests.trip('road', 8, tests.op(11), 'ea370000-0000-4000-8000-000000000003', 'in_transit');

create function tests.options(p_n integer, p_trip text)
returns text
language sql
as $$
  select tests.run(p_n, format(
    'select string_agg(o.subject || '':'' || right(o.subject_id::text, 2) || case when o.can_rate then '''' else '' (no)'' end, '', '' order by o.subject, o.subject_id) from public.trip_rating_options(%L) o',
    tests.val(p_trip)))
$$;
create function tests.rate(p_trip text, p_subject text, p_subject_id uuid, p_stars integer, p_comment text default null)
returns text
language sql
stable
as $$ select format('select public.rate_trip(%L, %L, %L, %L, %L)', tests.val(p_trip), p_subject, p_subject_id, p_stars, p_comment) $$;

-- ---------------------------------------------------------------------------
-- What each one is offered
-- ---------------------------------------------------------------------------
select is(tests.options(1, 'run'), 'carrier:03', 'the main administrator of the client rates the carrier');
select is(tests.options(2, 'run'), 'carrier:03', 'and an employee with trips.manage');
select is(tests.options(3, 'run'), 'carrier:03 (no)', 'one with trips.view reads it but does not rate');
select is(tests.options(7, 'run'), 'coordinator:08', 'the Gerente rates the coordinator who ran the trip, not the others');
select is(tests.options(8, 'run'), 'operator:11', 'who rates the operator');
select is(tests.options(7, 'alone'), 'coordinator:08, coordinator:09', 'when the Gerente did it all, the coordinators of the unit');
select is(tests.options(9, 'alone'), 'operator:12', 'who rate the operator too');
select is(tests.options(n, trip), null, label)
from (values
  (4, 'run', 'an employee of the client without trips.view gets nothing'),
  (6, 'run', 'nor another client'),
  (9, 'run', 'nor a coordinator of the unit who did not run the trip'),
  (10, 'alone', 'nor a coordinator of another unit'),
  (11, 'run', 'nor the operator'),
  (13, 'run', 'nor another carrier'),
  (14, 'run', 'nor the admin'),
  (15, 'run', 'nor Logística'),
  (20, 'solo', 'nor the hombre-camión, who would rate themself'),
  (1, 'road', 'nor the client before the trip finishes'),
  (7, 'road', 'nor the Gerente'),
  (8, 'road', 'nor the coordinator')) x (n, trip, label);

-- A trip nobody coordinated: the Gerente rates the operator instead.
savepoint nobody;
delete from public.business_unit_coordinators where company_id = tests.co(3) and profile_id in (tests.id(8), tests.id(9));
select is(tests.options(7, 'alone'), 'operator:12', 'without a coordinator, the Gerente rates the operator');
select lives_ok(format('select tests.run(7, %L)', tests.rate('alone', 'operator', tests.op(12), 5)), 'and can');
rollback to savepoint nobody;

-- The coordinator who ran it left the company: nobody who did not run it takes their place.
savepoint gone;
insert into public.trip_events (trip_id, event_type, from_status, to_status, occurred_at, actor_id, actor_role)
values (tests.val('alone'), 'assigned', 'pending_assignment', 'assigned', now(), null, 'coordinator');
select is(tests.options(7, 'alone'), 'operator:12', 'when who ran it left, the Gerente rates the operator');
select is(tests.options(9, 'alone'), null, 'and another coordinator of the unit rates nobody');
rollback to savepoint gone;

-- 8 made the offer, Logística countered and the Gerente accepted and did the rest: 8 still ran it.
savepoint countered;
select tests.load('counter-load');
insert into tests.vals values ('counter-first', tests.run(8, format('select public.make_offer(%L, 1100000, null, %L)',
  tests.val('counter-load'), 'ea370000-0000-4000-8000-000000000003'))::uuid);
insert into tests.vals values ('counter-second', tests.run(15, format('select public.counter_offer(%L, 1080000)', tests.val('counter-first')))::uuid);
insert into tests.vals values ('counter', tests.run(7, format('select public.accept_offer(%L)', tests.val('counter-second')))::uuid);
update public.trips set vehicle_id = 'ea370000-0000-4000-8000-000000000003', operator_id = tests.op(12), assigned_at = now(),
  status = 'closed', delivered_at = now(), closed_at = now() where id = tests.val('counter');
select is(tests.options(7, 'counter'), 'coordinator:08', 'who made the first offer of a countered negotiation ran the trip');
select is(tests.options(8, 'counter'), 'operator:12', 'and rates the operator');
select is(tests.options(9, 'counter'), null, 'another coordinator of the unit does not');
update public.profiles set company_id = null where id = tests.id(8);
select is(tests.options(7, 'counter'), 'operator:12', 'once they leave, the Gerente rates the operator');
select is(tests.options(9, 'counter'), null, 'and the other coordinator still does not');
rollback to savepoint countered;

-- ---------------------------------------------------------------------------
-- Rating
-- ---------------------------------------------------------------------------
select throws_ok(format('select tests.run(%s, %L)', n, tests.rate(trip, subject, subject_id, stars)), code, null, label)
from (values
  (1, 'road', 'carrier', tests.co(3), 5, '55000', 'nobody rates a trip that is not finished'),
  (3, 'run', 'carrier', tests.co(3), 5, '42501', 'an employee with only trips.view does not rate'),
  (4, 'run', 'carrier', tests.co(3), 5, '42501', 'nor one without trips.view'),
  (6, 'run', 'carrier', tests.co(3), 5, '42501', 'nor another client'),
  (6, 'road', 'carrier', tests.co(3), 5, '42501', 'which is not told that the trip exists'),
  (1, 'run', 'carrier', tests.co(4), 5, '42501', 'the client only rates the carrier of the trip'),
  (1, 'run', 'operator', tests.op(11), 5, '42501', 'and not its operator'),
  (1, 'run', 'coordinator', tests.id(8), 5, '42501', 'nor its coordinator'),
  (7, 'run', 'coordinator', tests.id(9), 5, '42501', 'the Gerente does not rate a coordinator who did not run it'),
  (7, 'run', 'operator', tests.op(11), 5, '42501', 'nor the operator of a coordinated trip'),
  (8, 'run', 'coordinator', tests.id(8), 5, '42501', 'a coordinator does not rate themself'),
  (8, 'run', 'operator', tests.op(12), 5, '42501', 'nor an operator who did not drive'),
  (9, 'run', 'operator', tests.op(11), 5, '42501', 'nor a trip they did not run'),
  (11, 'run', 'operator', tests.op(11), 5, '42501', 'the operator rates nobody'),
  (13, 'run', 'coordinator', tests.id(8), 5, '42501', 'nor another carrier'),
  (14, 'run', 'carrier', tests.co(3), 5, '42501', 'nor the admin'),
  (15, 'run', 'carrier', tests.co(3), 5, '42501', 'nor Logística'),
  (20, 'solo', 'operator', tests.op(20), 5, '42501', 'the hombre-camión does not rate themself'),
  (1, 'run', 'carrier', tests.co(3), 0, '22023', 'no less than one star'),
  (1, 'run', 'carrier', tests.co(3), 6, '22023', 'no more than five')
) x (n, trip, subject, subject_id, stars, code, label);
select throws_ok(format('select tests.run(1, %L)', tests.rate('run', 'carrier', tests.co(3), 5, repeat('a', 501))),
  '22023', null, 'the comment is limited');

select tests.run(1, format('select public.deactivate_client_employee(%L)', tests.id(5)));
select throws_ok(format('select tests.run(5, %L)', tests.rate('run', 'carrier', tests.co(3), 5)), '42501', null,
  'a deactivated employee does not rate');

select lives_ok(format('select tests.run(2, %L)', tests.rate('run', 'carrier', tests.co(3), 4, '  Buen servicio  ')),
  'the employee rates the carrier');
select lives_ok(format('select tests.run(7, %L)', tests.rate('run', 'coordinator', tests.id(8), 3, 'Avisó tarde')),
  'the Gerente rates the coordinator');
select lives_ok(format('select tests.run(8, %L)', tests.rate('run', 'operator', tests.op(11), 5, '   ')),
  'the coordinator rates the operator');
select lives_ok(format('select tests.run(1, %L)', tests.rate('solo', 'carrier', tests.co(5), 5)), 'the client rates the hombre-camión as a company');
select results_eq(
  $$ select subject::text, stars::integer, comment, rater_id from public.trip_ratings where trip_id = tests.val('run') order by subject $$,
  $$ values ('carrier', 4, 'Buen servicio', tests.id(2)), ('coordinator', 3, 'Avisó tarde', tests.id(7)), ('operator', 5, null, tests.id(8)) $$,
  'the ratings keep the stars, the trimmed comment and who rated'
);
select throws_ok(format('select tests.run(1, %L)', tests.rate('run', 'carrier', tests.co(3), 1)), '23505', 'already rated',
  'the client company rates a trip once, whoever does it');
select throws_ok(format('select tests.run(7, %L)', tests.rate('run', 'coordinator', tests.id(8), 1)), '23505', 'already rated',
  'the Gerente too');
select throws_ok(format('select tests.run(8, %L)', tests.rate('run', 'operator', tests.op(11), 1)), '23505', 'already rated',
  'and the coordinator');
select is(tests.options(1, 'run'), 'carrier:03 (no)', 'the client sees that it is done');
select lives_ok(format('select tests.run(7, %L)', tests.rate('alone', 'coordinator', tests.id(9), 2)), 'with two coordinators the Gerente chooses one');
select is(tests.options(7, 'alone'), 'coordinator:09 (no)', 'and only that one is left');
select throws_ok(format('select tests.run(7, %L)', tests.rate('alone', 'coordinator', tests.id(8), 2)), '42501', null, 'one per rater and trip');

-- ---------------------------------------------------------------------------
-- Who reads each rating
-- ---------------------------------------------------------------------------
create function tests.reads(p_n integer, p_subject text)
returns integer
language sql
as $$
  select tests.run(p_n, format('select count(*) from public.trip_ratings where trip_id = %L and subject = %L', tests.val('run'), p_subject))::integer
$$;
select is(
  array[tests.reads(n, 'carrier'), tests.reads(n, 'coordinator'), tests.reads(n, 'operator')],
  expected, label || ' reads [carrier, coordinator, operator] = ' || expected::text)
from (values
  (1, array[1, 0, 0], 'the client that rated'),
  (3, array[1, 0, 0], 'its employee with trips.view'),
  (4, array[0, 0, 0], 'its employee without trips.view'),
  (5, array[0, 0, 0], 'its deactivated employee'),
  (6, array[0, 0, 0], 'another client'),
  (7, array[0, 1, 1], 'the Gerente'),
  (8, array[0, 1, 1], 'the coordinator who was rated'),
  (9, array[0, 0, 1], 'another coordinator of the same unit'),
  (10, array[0, 0, 0], 'a coordinator of another unit'),
  (11, array[0, 0, 1], 'the operator who was rated'),
  (12, array[0, 0, 0], 'another operator'),
  (13, array[0, 0, 0], 'another carrier'),
  (14, array[0, 0, 0], 'the admin'),
  (15, array[1, 0, 0], 'the principal of Logística'),
  (16, array[1, 0, 0], 'an employee with directory.view'),
  (17, array[0, 0, 0], 'an employee with only directory.verify'),
  (18, array[0, 0, 0], 'an employee with only loads.view'),
  (19, array[0, 0, 0], 'an employee without permissions')) x (n, expected, label);
select is(tests.run(15, 'select count(*) from public.trip_ratings', 'aal1')::integer, 0, 'Logística needs the second factor');
select is_empty($$ select 1 from public.audit_log where table_name = 'trip_ratings' $$, 'the audit log, which the admin reads, does not copy them');
select ok(not has_any_column_privilege('authenticated', 'public.trip_ratings', 'insert, update')
          and not has_table_privilege('authenticated', 'public.trip_ratings', 'delete')
          and not has_table_privilege('anon', 'public.trip_ratings', 'select'),
  'nobody writes a rating but through rate_trip, and anon reads none');

create function tests.staff(p_n integer)
returns text
language sql
as $$
  select tests.run(p_n, 'select string_agg(s.subject || '':'' || right(s.subject_id::text, 2) || ''='' || coalesce(s.average::text, ''-'') || ''/'' || s.ratings, '', '' order by s.subject, s.subject_id) from public.staff_rating_summaries() s')
$$;
select is(tests.staff(7), 'coordinator:08=3.0/1, coordinator:09=2.0/1, coordinator:10=-/0, operator:11=5.0/1, operator:12=-/0',
  'the Gerente reads the averages of everyone');
select is(tests.staff(8), 'coordinator:08=3.0/1, operator:11=5.0/1, operator:12=-/0', 'a coordinator, their own and their operators''');
select is(tests.staff(10), 'coordinator:10=-/0', 'one of another unit, only their own');
select is(tests.staff(11), 'operator:11=5.0/1', 'an operator, only their own');
select is(tests.staff(n), null, 'user ' || n || ' reads no internal average')
from (values (1), (6), (14), (15), (16)) x (n);
select is(tests.staff(13), null, 'nor another carrier');

-- ---------------------------------------------------------------------------
-- The stars of a carrier
-- ---------------------------------------------------------------------------
select tests.trip('more', 7, tests.op(12), 'ea370000-0000-4000-8000-000000000003', 'closed');
select tests.run(1, tests.rate('more', 'carrier', tests.co(3), 1, 'Llegó tarde'));
create function tests.stars(p_n integer)
returns text
language sql
as $$ select tests.run(p_n, format('select s.average || ''/'' || s.ratings from public.carrier_rating_summaries(array[%L, %L]::uuid[]) s', tests.co(3), tests.co(4))) $$;
select is(tests.stars(n), '2.5/2', label) from (values
  (6, 'another client reads the stars of the carrier and how many'),
  (4, 'also an employee without trips.view'),
  (15, 'the principal of Logística reads them'),
  (16, 'and an employee with directory.view'), (17, 'or directory.verify'), (18, 'or loads.view')) x (n, label);
select throws_ok(format('select tests.stars(%s)', n), '42501', null, label) from (values
  (5, 'a deactivated employee of a client does not'), (7, 'nor the carrier itself'), (8, 'nor its coordinator'),
  (11, 'nor its operator'), (13, 'nor another carrier'), (14, 'nor the admin'), (19, 'nor an employee without permissions')) x (n, label);

-- Anyone can register a client company, a carrier included: it reads no stars until it is approved.
savepoint pending;
update public.companies set status = 'pending_review' where id = tests.co(2);
select throws_ok('select tests.stars(6)', '42501', null, 'a client that is not approved yet does not read the stars');
rollback to savepoint pending;

-- ---------------------------------------------------------------------------
-- The pause
-- ---------------------------------------------------------------------------
-- An open load the carrier negotiates, one it does not, and its links.
select tests.load('known');
select tests.load('new');
insert into tests.vals values ('known-offer', tests.run(8, format('select public.make_offer(%L, 1080000, null, %L)',
  tests.val('known'), 'ea370000-0000-4000-8000-000000000003'))::uuid);
create table tests.links as
  select tests.run(8, format('select token from public.create_share_link(''load_internal'', %L)', tests.val('new'))) as token;
create function tests.sees(p_n integer, p_load text)
returns integer
language sql
as $$ select tests.run(p_n, format('select count(*) from public.loads where id = %L', tests.val(p_load)))::integer $$;

-- The unit is ready and free where the load starts, so matching finds it.
insert into public.documents (company_id, requirement_id, owner_type, owner_id, storage_path, status, expires_at)
select v.company_id, r.id, 'vehicle', v.id, v.company_id || '/vehicle/' || v.id || '/' || gen_random_uuid() || '.pdf',
       'approved', case when r.requires_expiry then now() + interval '1 year' end
from public.vehicles v cross join public.document_requirements r
where v.id = 'ea370000-0000-4000-8000-000000000003' and r.owner_type = 'vehicle' and r.is_required and r.archived_at is null;
update public.trips set status = 'closed', delivered_at = now(), closed_at = now() where id = tests.val('road');
update public.vehicle_availability set archived_at = now() where archived_at is null;
insert into public.vehicle_availability (company_id, vehicle_id, available_from, location, city, state)
values (tests.co(3), 'ea370000-0000-4000-8000-000000000003', now(),
        extensions.st_setsrid(extensions.st_makepoint(-100.3161, 25.6866), 4326)::extensions.geography, 'Monterrey', 'Nuevo León');
create function tests.matches()
returns integer
language sql
as $$ select count(*)::integer from public.match_pairs(null, tests.val('new'), 150) m where m.company_id = tests.co(3) $$;
create function tests.trucks()
returns integer
language sql
as $$ select tests.run(15, 'select count(*) from public.logistics_available_trucks() t where t.company_name = ''Fletes N7 SA de CV''')::integer $$;

select is(tests.sees(8, 'new'), 1, 'before the pause the carrier sees a published load');
select is(tests.matches(), 1, 'and matching gives it its unit');
select is(tests.trucks(), 1, 'which Logística lists as available');

select throws_ok(format('select tests.run(%s, %L)', n, format('select public.logistics_hold_carrier(%L, ''Malas calificaciones'')', tests.co(3))),
  '42501', null, label) from (values
  (1, 'a client does not pause a carrier'), (7, 'nor the carrier'), (14, 'nor the admin'), (16, 'nor an employee with directory.view'),
  (18, 'nor one with loads.view'), (19, 'nor one without permissions')) x (n, label);
select throws_ok(format('select tests.run(15, %L, ''aal1'')', format('select public.logistics_hold_carrier(%L, ''Malas calificaciones'')', tests.co(3))),
  '42501', null, 'the principal needs the second factor');
select throws_ok(format('select tests.run(15, %L)', format('select public.logistics_hold_carrier(%L, ''  '')', tests.co(3))),
  '22023', null, 'the reason is required');
select throws_ok(format('select tests.run(15, %L)', format('select public.logistics_hold_carrier(%L, ''Malas calificaciones'')', tests.co(1))),
  'P0002', null, 'a client company is not paused');
select lives_ok(format('select tests.run(17, %L)', format('select public.logistics_hold_carrier(%L, ''Malas calificaciones'')', tests.co(3))),
  'an employee with directory.verify pauses the carrier');
select throws_ok(format('select tests.run(15, %L)', format('select public.logistics_hold_carrier(%L, ''Otra vez'')', tests.co(3))),
  '55000', 'publishing is already stopped', 'it is not paused twice');

select is(tests.sees(7, 'new'), 0, 'the Gerente no longer sees a new load');
select is(tests.sees(8, 'new'), 0, 'nor the coordinator');
select is(tests.sees(13, 'new'), 1, 'another carrier still does');
select is(tests.matches(), 0, 'matching skips it, so nobody is notified');
select is(tests.trucks(), 0, 'and its unit is not listed as available');
select throws_ok(format('select tests.run(8, %L)', format('select public.make_offer(%L, 1080000, null, %L)', tests.val('new'), 'ea370000-0000-4000-8000-000000000003')),
  '42501', 'load not found', 'it cannot offer on the new load, with the answer of a load it cannot see');
select throws_ok(format('select tests.run(8, %L)', format('select token from public.create_share_link(''load_internal'', %L)', tests.val('new'))),
  '42501', 'load not found', 'nor share it');
select throws_ok(format('select tests.run(8, %L)', format('select public.open_internal_share(%L)', (select token from tests.links))),
  '42501', 'share link not found', 'nor open a link from before');

select is(tests.sees(8, 'known'), 1, 'it keeps the load it negotiates');
select lives_ok(format('select tests.run(8, %L)', format('select public.withdraw_offer(%L)', tests.val('known-offer'))), 'and goes on with that negotiation');
select lives_ok(format('select tests.run(8, %L)', format('select public.make_offer(%L, 1070000, null, %L)', tests.val('known'), 'ea370000-0000-4000-8000-000000000003')),
  'with another offer');
select is(tests.run(8, 'select count(*) from public.trips where id = tests.val(''run'')')::integer, 1, 'its trips stay');
select is((select status::text from public.companies where id = tests.co(3)), 'approved', 'and the company is still approved');

-- The record.
create function tests.holds(p_n integer)
returns text
language sql
as $$ select tests.run(p_n, format('select string_agg(h.reason || ''/'' || h.created_by_name || ''/'' || coalesce(h.lifted_by_name, ''-''), '', '') from public.logistics_carrier_holds(%L) h', tests.co(3))) $$;
select is(tests.holds(n), 'Malas calificaciones/Prueba 17/-', 'user ' || n || ' of Logística reads who paused it and why')
from (values (15), (16), (17)) x (n);
select throws_ok(format('select tests.holds(%s)', n), '42501', null, 'user ' || n || ' does not read the pause')
from (values (1), (7), (8), (14), (18), (19)) x (n);
select ok(not has_table_privilege('authenticated', 'public.carrier_publishing_holds', 'select'), 'the table itself is closed');
select is(tests.run(18, format('select count(*) from public.logistics_held_carriers(array[%L, %L]::uuid[])', tests.co(3), tests.co(4)))::integer, 1,
  'whoever sees the loads knows which carriers are paused');
select throws_ok(format('select tests.run(7, %L)', format('select count(*) from public.logistics_held_carriers(array[%L]::uuid[])', tests.co(3))),
  '42501', null, 'the carrier is not told');
select is((select count(*)::integer from public.audit_log a where a.table_name = 'carrier_publishing_holds' and a.actor_id = tests.id(17)
           and a.company_id = tests.co(3) and a.new_data ->> 'reason' = 'Malas calificaciones'), 1, 'the audit log records it');

select throws_ok(format('select tests.run(%s, %L)', n, format('select public.logistics_release_carrier(%L)', tests.co(3))), '42501', null,
  'user ' || n || ' does not lift the pause') from (values (7), (14), (16)) x (n);
select lives_ok(format('select tests.run(15, %L)', format('select public.logistics_release_carrier(%L, ''Mejoró'')', tests.co(3))), 'the principal lifts it');
select is(tests.sees(8, 'new'), 1, 'and new loads reach the carrier again');
select is(tests.matches(), 1, 'matching too');
select is(tests.holds(15), 'Malas calificaciones/Prueba 17/Prueba 15', 'the record stays');
select throws_ok(format('select tests.run(15, %L)', format('select public.logistics_release_carrier(%L)', tests.co(3))), '55000',
  'publishing is not stopped', 'it is not lifted twice');

-- anon calls none of it.
select ok(not has_function_privilege('anon', f, 'execute'), 'anon does not call ' || f)
from unnest(array[
  'public.rate_trip(uuid, public.rating_subject, uuid, integer, text, boolean)', 'public.trip_rating_options(uuid)',
  'public.carrier_rating_summaries(uuid[])', 'public.staff_rating_summaries()', 'public.logistics_hold_carrier(uuid, text)',
  'public.logistics_release_carrier(uuid, text)', 'public.logistics_carrier_holds(uuid)', 'public.logistics_held_carriers(uuid[])']) f;

select * from finish();
rollback;
