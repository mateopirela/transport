-- Q3 · The Gerente reads the clients' rating of their own company (N-D23-E1):
--   * the average and how many, the same as the clients see; the stars, the
--     comment and the month of each one, without the author or the trip;
--   * nobody else: neither the coordinator nor the operator of that company,
--     another carrier, a client, Logística or the admin;
--   * a comment written under the old promise (only the client and Logística
--     read it) counts in the average and is never returned.
begin;
create extension if not exists pgtap with schema extensions;

select plan(43);

create schema tests;
grant usage on schema tests to authenticated, anon;

create function tests.id(p_n integer)
returns uuid
language sql
immutable
as $$ select ('a1600000-0000-4000-8000-' || lpad(p_n::text, 12, '0'))::uuid $$;
create function tests.co(p_n integer)
returns uuid
language sql
immutable
as $$ select ('c1600000-0000-4000-8000-' || lpad(p_n::text, 12, '0'))::uuid $$;
create function tests.op(p_n integer)
returns uuid
language sql
immutable
as $$ select ('d1600000-0000-4000-8000-' || lpad(p_n::text, 12, '0'))::uuid $$;
create function tests.veh(p_n integer)
returns uuid
language sql
immutable
as $$ select ('e1600000-0000-4000-8000-' || lpad(p_n::text, 12, '0'))::uuid $$;

create function tests.run(p_n integer, p_sql text)
returns text
language plpgsql
as $$
declare
  v text;
begin
  perform set_config('request.jwt.claims',
    jsonb_build_object('sub', tests.id(p_n), 'role', 'authenticated', 'aal', 'aal2')::text, true);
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
-- 1 client 1 · 2 client 2 · carrier A (co 3): 3 Gerente, 4 coordinator, 5 operator ·
-- carrier B (co 4): 6 Gerente · 7 admin · 8 principal of Logística · 9 employee
-- with directory.view · 10 Gerente of a carrier nobody rated (co 5)
insert into auth.users (id, aud, role, email, email_confirmed_at, raw_user_meta_data, created_at, updated_at)
select tests.id(n), 'authenticated', 'authenticated', 'q3-' || n || '@q3.test', now(),
       jsonb_build_object('role', case when n in (3, 6, 10) then 'manager' when n = 9 then 'logistics_employee' else 'shipper' end,
                          'phone', '+525500000000', 'full_name', 'Prueba ' || n), now(), now()
from generate_series(1, 10) n;
insert into public.companies (id, type, legal_name, rfc, status) values
  (tests.co(1), 'shipper', 'Envíos Q3 SA de CV', 'EQT050505GH5', 'approved'),
  (tests.co(2), 'shipper', 'Otros Envíos Q3 SA de CV', 'OEQ050505GH9', 'approved'),
  (tests.co(3), 'carrier', 'Fletes Q3 SA de CV', 'FQT040404CD4', 'approved'),
  (tests.co(4), 'carrier', 'Otros Fletes Q3 SA de CV', 'OFQ040404CD8', 'approved'),
  (tests.co(5), 'carrier', 'Fletes Nuevos Q3 SA de CV', 'FNQ040404CD7', 'approved');
update public.profiles set company_id = tests.co(1) where id = tests.id(1);
update public.profiles set company_id = tests.co(2) where id = tests.id(2);
update public.profiles set company_id = tests.co(3) where id = tests.id(3);
update public.profiles set role = 'coordinator', company_id = tests.co(3) where id = tests.id(4);
update public.profiles set role = 'operator', company_id = tests.co(3) where id = tests.id(5);
update public.profiles set company_id = tests.co(4) where id = tests.id(6);
update public.profiles set company_id = tests.co(5) where id = tests.id(10);
update public.profiles set role = 'admin' where id = tests.id(7);
update public.profiles set role = 'logistics', role_before_logistics = 'shipper' where id = tests.id(8);
insert into public.logistics_staff (user_id, invited_by) values (tests.id(9), tests.id(8));
insert into public.logistics_permissions (user_id, perm, granted_by) values (tests.id(9), 'directory.view', tests.id(8));

insert into public.business_units (id, company_id, name) values ('b1600000-0000-4000-8000-000000000001', tests.co(3), 'Norte');
insert into public.business_unit_coordinators (business_unit_id, company_id, profile_id, created_at)
values ('b1600000-0000-4000-8000-000000000001', tests.co(3), tests.id(4), now() - interval '9 days');
insert into public.operators (id, company_id, business_unit_id, full_name, profile_id)
values (tests.op(3), tests.co(3), 'b1600000-0000-4000-8000-000000000001', 'Óscar Operador', tests.id(5));
insert into public.operators (id, company_id, full_name) values (tests.op(4), tests.co(4), 'Olga Operadora');
insert into public.vehicles (id, company_id, business_unit_id, kind, plate, unit_type, capacity_kg)
values (tests.veh(3), tests.co(3), 'b1600000-0000-4000-8000-000000000001', 'rigid', 'Q3UNI03', 'dry_van', 9000);
insert into public.vehicles (id, company_id, kind, plate, unit_type, capacity_kg)
values (tests.veh(4), tests.co(4), 'rigid', 'Q3UNI04', 'dry_van', 9000);

-- A closed trip of client p_client with carrier p_carrier, whose user p_offers made the offer.
create function tests.trip(p_name text, p_client integer, p_carrier integer, p_offers integer)
returns void
language plpgsql
as $$
declare
  v_load uuid;
  v_offer uuid;
  v_trip uuid;
begin
  v_load := tests.run(p_client, format('select public.request_brokered_load(%L::jsonb, null)', jsonb_build_object(
    'origin', jsonb_build_object('address', 'Av. Constitución 100', 'city', 'Monterrey', 'state', 'Nuevo León',
                                 'lat', 25.6866, 'lng', -100.3161),
    'destination', jsonb_build_object('address', 'Blvd. V. Carranza 200', 'city', 'Saltillo', 'state', 'Coahuila',
                                      'lat', 25.4383, 'lng', -100.9737),
    'pickupWindow', jsonb_build_object('start', now() + interval '1 day', 'end', now() + interval '1 day 4 hours'),
    'deliveryWindow', jsonb_build_object('start', now() + interval '2 days', 'end', now() + interval '2 days 6 hours'),
    'cargoType', 'palletized', 'description', 'Tarimas Q3', 'weightKg', 8000, 'unitType', 'dry_van',
    'specialRequirements', jsonb_build_array(), 'proposedPriceCents', 1150000)))::uuid;
  perform tests.run(8, format('select public.admin_quote_brokered_load(%L, 1200000, 1080000)', v_load));
  perform tests.run(p_client, format('select public.approve_brokered_quote(%L, 1200000)', v_load));
  v_offer := tests.run(p_offers, format('select public.make_offer(%L, 1080000, null, %L)', v_load, tests.veh(p_carrier)))::uuid;
  v_trip := tests.run(8, format('select public.accept_offer(%L)', v_offer))::uuid;
  update public.trips
  set vehicle_id = tests.veh(p_carrier), operator_id = tests.op(p_carrier), assigned_at = now(), status = 'closed',
      delivered_at = now(), closed_at = now()
  where id = v_trip;
  insert into tests.vals values (p_name, v_trip);
end;
$$;

select tests.trip('a1', 1, 3, 4);
select tests.trip('a2', 2, 3, 4);
select tests.trip('a3', 1, 3, 4);
select tests.trip('a4', 1, 3, 4);
select tests.trip('b1', 1, 4, 6);

-- ---------------------------------------------------------------------------
-- What the form told the client
-- ---------------------------------------------------------------------------
create function tests.rate(p_trip text, p_subject text, p_subject_id uuid, p_stars integer, p_comment text)
returns text
language sql
stable
as $$
  select format('select public.rate_trip(%L, %L, %L, %L, %L, p_shared_with_carrier => true)',
    tests.val(p_trip), p_subject, p_subject_id, p_stars, p_comment)
$$;

select lives_ok(format('select tests.run(1, %L)', tests.rate('a1', 'carrier', tests.co(3), 5, 'Muy puntuales')),
  'a client rates the carrier, told that its Gerente reads it');
select lives_ok(format('select tests.run(2, %L)', tests.rate('a2', 'carrier', tests.co(3), 2, 'Llegaron tarde')), 'and another client');
-- A form from before the change (or a web not deployed yet) does not send the argument.
select lives_ok(format('select tests.run(1, %L)', format('select public.rate_trip(%L, ''carrier'', %L, 4, ''Escrito antes del cambio'')',
  tests.val('a3'), tests.co(3))), 'the form from before the change still rates');
select lives_ok(format('select tests.run(1, %L)', tests.rate('a4', 'carrier', tests.co(3), 3, null)), 'a rating without a comment');
select lives_ok(format('select tests.run(1, %L)', tests.rate('b1', 'carrier', tests.co(4), 1, 'Mal servicio de B')), 'and one of another carrier');
select lives_ok(format('select tests.run(3, %L)', tests.rate('a1', 'coordinator', tests.id(4), 1, 'Evaluación interna')),
  'the Gerente rates the coordinator');
select is(
  (select string_agg(r.subject || ':' || coalesce(r.comment, '-') || ':' || r.shared_with_carrier, ', ' order by r.subject, r.stars desc)
   from public.trip_ratings r where r.carrier_company_id = tests.co(3)),
  'carrier:Muy puntuales:true, carrier:Escrito antes del cambio:false, carrier:-:true, carrier:Llegaron tarde:true, coordinator:Evaluación interna:false',
  'only what the client was told is marked: not the old form, nor an internal rating'
);
select throws_ok(
  format('update public.trip_ratings set shared_with_carrier = true where trip_id = %L and subject = ''coordinator''', tests.val('a1')),
  '23514', null, 'an internal rating is never marked');

-- a2: the first of December in UTC is still November in Mexico City.
update public.trip_ratings r set created_at = x.at::timestamptz
from (values ('a1', '2026-12-20 18:00+00'), ('a2', '2026-12-01 03:00+00'), ('a4', '2026-12-05 18:00+00'),
             ('b1', '2026-12-07 18:00+00')) as x (name, at)
where r.trip_id = tests.val(x.name) and r.subject = 'carrier';

-- ---------------------------------------------------------------------------
-- The Gerente and their own company
-- ---------------------------------------------------------------------------
create function tests.summary(p_n integer)
returns text
language sql
as $$
  select tests.run(p_n, 'select coalesce(s.average::text, ''-'') || ''/'' || s.ratings || ''/'' || s.shared from public.company_rating_summary() s')
$$;
create function tests.ratings(p_n integer)
returns text
language sql
as $$
  select tests.run(p_n, 'select string_agg(r.month::text || ''/'' || r.stars || ''/'' || coalesce(r.comment, ''-''), '', '' order by r.month desc, r.stars desc) from public.company_ratings() r')
$$;

select is(tests.summary(3), '3.5/4/3', 'the Gerente reads the average, how many ratings and how many can be read');
select is(
  tests.run(1, format('select s.average || ''/'' || s.ratings from public.carrier_rating_summaries(array[%L]::uuid[]) s', tests.co(3))),
  '3.5/4', 'which is what the clients see');
select is(tests.ratings(3), '2026-12-01/5/Muy puntuales, 2026-12-01/3/-, 2026-11-01/2/Llegaron tarde',
  'the stars, the comments and the month in Mexico City; not the comment written before the change, nor an internal one');
select is(tests.summary(6), '1.0/1/1', 'another Gerente reads the average of their own company');
select is(tests.ratings(6), '2026-12-01/1/Mal servicio de B', 'and its comments, none of the first one');
select is(tests.summary(10), '-/0/0', 'without ratings there is no average');
select is(tests.ratings(10), null, 'nor comments');
select is(pg_get_function_result('public.company_ratings(integer, integer)'::regprocedure),
  'TABLE(month date, stars smallint, comment text)', 'no author, client, trip or day is returned');
select is(tests.run(3, 'select count(*) from public.trip_ratings where subject = ''carrier''')::integer, 0,
  'the rows themselves stay closed to the Gerente');

-- ---------------------------------------------------------------------------
-- Nobody else
-- ---------------------------------------------------------------------------
select throws_ok(format('select tests.summary(%s)', n), '42501', null, label || ' does not read the average')
from (values (1, 'the client who rated'), (2, 'another client'), (4, 'the coordinator'), (5, 'the operator'), (7, 'the admin'),
             (8, 'the principal of Logística'), (9, 'an employee of Logística')) x (n, label);
select throws_ok(format('select tests.ratings(%s)', n), '42501', null, label || ' does not read the comments')
from (values (1, 'the client who rated'), (2, 'another client'), (4, 'the coordinator'), (5, 'the operator'), (7, 'the admin'),
             (8, 'the principal of Logística'), (9, 'an employee of Logística')) x (n, label);
select ok(not has_function_privilege('anon', f, 'execute'), 'anon does not call ' || f)
from unnest(array['public.company_rating_summary()', 'public.company_ratings(integer, integer)',
  'public.rate_trip(uuid, public.rating_subject, uuid, integer, text, boolean)']) f;

-- The status of the company changes nothing, as with the other reads of the Gerente; an archived one has none.
savepoint standing;
update public.companies set status = 'suspended' where id = tests.co(3);
select is(tests.summary(3), '3.5/4/3', 'the Gerente of a suspended company still reads it');
update public.companies set archived_at = now() where id = tests.co(3);
select throws_ok('select tests.summary(3)', '42501', null, 'the one of an archived company does not');
select throws_ok('select tests.ratings(3)', '42501', null, 'nor its comments');
rollback to savepoint standing;

-- ---------------------------------------------------------------------------
-- Pages
-- ---------------------------------------------------------------------------
select is(tests.run(3, 'select string_agg(r.month::text, '', '') from public.company_ratings(1, 2) r'), '2026-11-01', 'the oldest month comes last');
select is(
  tests.run(3, 'select count(distinct x.stars) || ''/'' || count(*) from (select * from public.company_ratings(2, 0)
    union all select * from public.company_ratings(2, 2)) x'),
  '3/3', 'the pages do not repeat nor skip a rating');
select throws_ok(format('select tests.run(3, %L)', format('select count(*) from public.company_ratings(%s)', args)), '22023', null,
  'company_ratings(' || args || ') is out of bounds')
from (values ('0'), ('101'), ('null'), ('10, -1')) x (args);

select * from finish();
rollback;
