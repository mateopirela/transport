-- N11 · Closeout of wave N:
--   * a carrier offers and counters only with units not known to conflict with
--     the load; what is not recorded does not exclude; a tractor counts with
--     its trailers; a load from before N2 takes any;
--   * carrier_offer_units lists the same units the offers accept, and only to
--     whoever could offer;
--   * the admin does not open a negotiation with a paused carrier, and goes on
--     with one that was open.
begin;
create extension if not exists pgtap with schema extensions;

select plan(42);

create schema tests;
grant usage on schema tests to authenticated, anon;

create function tests.id(p_n integer)
returns uuid
language sql
immutable
as $$ select ('a1420000-0000-4000-8000-' || lpad(p_n::text, 12, '0'))::uuid $$;

create function tests.cid(p_n integer)
returns uuid
language sql
immutable
as $$ select ('c1420000-0000-4000-8000-' || lpad(p_n::text, 12, '0'))::uuid $$;

create function tests.new_user(p_n integer, p_role text)
returns void
language sql
as $$
  insert into auth.users (id, aud, role, email, email_confirmed_at, raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
  values (tests.id(p_n), 'authenticated', 'authenticated', 'n11-' || p_n || '@n11.test', now(),
          case when p_role = 'operator' then '{"provisioned_by": "redeem-invitation"}'::jsonb end,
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

-- A brokered load of the client S (company 6) from Monterrey to Saltillo that
-- asks for a T3-S2 with one 53 ft dry van, with p_changes over it.
create function tests.new_load(p_id uuid, p_changes jsonb default '{}', p_status text default 'published')
returns uuid
language plpgsql
as $$
declare
  l public.loads;
begin
  l := jsonb_populate_record(null::public.loads, jsonb_build_object(
    'id', p_id, 'shipper_company_id', tests.cid(6), 'status', p_status, 'brokered', true,
    'origin_address', 'Av. Constitución 100', 'origin_city', 'Monterrey', 'origin_state', 'Nuevo León',
    'origin_lat', 25.6866, 'origin_lng', -100.3161,
    'destination_address', 'Blvd. V. Carranza 200', 'destination_city', 'Saltillo', 'destination_state', 'Coahuila',
    'destination_lat', 25.4383, 'destination_lng', -100.9737,
    'pickup_window_start', now() + interval '3 days', 'pickup_window_end', now() + interval '3 days 4 hours',
    'delivery_window_start', now() + interval '4 days', 'delivery_window_end', now() + interval '4 days 6 hours',
    'cargo_type', 'palletized', 'description', 'Tarimas N11', 'weight_kg', 20000, 'unit_type', 'dry_van',
    'truck_type', 'fifth_wheel', 'body_type', 'dry_van', 'body_length_ft', 53, 'double_trailer', false,
    'axle_configuration', 'T3-S2', 'proposed_price_cents', 1100000, 'created_by', tests.id(6)
  ) || p_changes);
  insert into public.loads (id, shipper_company_id, status, published_at, brokered,
    origin_address, origin_city, origin_state, origin_lat, origin_lng,
    destination_address, destination_city, destination_state, destination_lat, destination_lng,
    pickup_window_start, pickup_window_end, delivery_window_start, delivery_window_end,
    cargo_type, description, weight_kg, volume_m3, unit_type, truck_type, body_type, body_length_ft, double_trailer,
    axle_configuration, special_requirements, proposed_price_cents, created_by)
  values (l.id, l.shipper_company_id, l.status, case when l.status <> 'draft' then now() end, l.brokered,
    l.origin_address, l.origin_city, l.origin_state, l.origin_lat, l.origin_lng,
    l.destination_address, l.destination_city, l.destination_state, l.destination_lat, l.destination_lng,
    l.pickup_window_start, l.pickup_window_end, l.delivery_window_start, l.delivery_window_end,
    l.cargo_type, l.description, l.weight_kg, l.volume_m3, l.unit_type, l.truck_type, l.body_type, l.body_length_ft,
    l.double_trailer, l.axle_configuration, coalesce(l.special_requirements, '{}'), l.proposed_price_cents, l.created_by);
  return l.id;
end;
$$;

create sequence tests.plate;

-- A dry van trailer of 53 ft and 30 t recorded as T3-S2, with p_changes over it.
create function tests.new_unit(p_id uuid, p_company uuid, p_changes jsonb default '{}')
returns uuid
language plpgsql
as $$
declare
  v public.vehicles;
begin
  v := jsonb_populate_record(null::public.vehicles, jsonb_build_object(
    'kind', 'trailer', 'truck_type', 'fifth_wheel', 'body_type', 'dry_van', 'body_length_ft', 53,
    'capacity_kg', 30000, 'axle_configuration', 'T3-S2') || p_changes);
  insert into public.vehicles (id, company_id, business_unit_id, kind, plate, truck_type, body_type, unit_type, body_length_ft, capacity_kg,
    capacity_m3, axle_configuration, double_trailer, axle_count, tare_kg, max_gross_kg, archived_at)
  values (p_id, p_company, (select b.id from public.business_units b where b.company_id = p_company and b.id <> tests.cid(99)),
    v.kind, 'NB' || lpad(nextval('tests.plate')::text, 5, '0'), v.truck_type, v.body_type,
    v.unit_type, v.body_length_ft, v.capacity_kg, v.capacity_m3, v.axle_configuration, v.double_trailer, v.axle_count,
    v.tare_kg, v.max_gross_kg, v.archived_at);
  return p_id;
end;
$$;

-- ---------------------------------------------------------------------------
-- Fixtures: 1 P principal of Logística · 6 S client · 8 Z admin · 10 A carrier
-- (a unit that fits, one of another body, one without data, a tractor that
-- fits, one that falls short) · 11 B carrier (fits) · 15 coordinator of a unit
-- of A without trucks.
-- ---------------------------------------------------------------------------
select tests.new_user(n, r) from (values
  (1, 'shipper'), (6, 'shipper'), (8, 'shipper'), (10, 'manager'), (11, 'manager'), (15, 'coordinator')) u (n, r);
update public.profiles set role = 'logistics', role_before_logistics = 'shipper' where id = tests.id(1);
update public.profiles set role = 'admin' where id = tests.id(8);
insert into public.companies (id, type, legal_name, rfc, status) values
  (tests.cid(6), 'shipper', 'Envíos N11 SA de CV', 'EWT050505GJ5', 'approved'),
  (tests.cid(10), 'carrier', 'Fletes N11 A SA de CV', 'FAT040404CJ1', 'approved'),
  (tests.cid(11), 'carrier', 'Fletes N11 B SA de CV', 'FBT040404CJ2', 'approved');
update public.profiles set company_id = tests.cid(n) from (values (6), (10), (11)) x (n) where id = tests.id(n);
insert into public.business_units (id, company_id, name) values (tests.cid(99), tests.cid(10), 'Otra');
update public.profiles set company_id = tests.cid(10) where id = tests.id(15);
insert into public.business_unit_coordinators (business_unit_id, company_id, profile_id)
values (tests.cid(99), tests.cid(10), tests.id(15));

select tests.new_unit(tests.cid(110), tests.cid(10));
select tests.new_unit(tests.cid(111), tests.cid(10), '{"body_type": "flatbed"}');
select tests.new_unit(tests.cid(112), tests.cid(10), '{"body_length_ft": null, "axle_configuration": null}');
select tests.new_unit(tests.cid(113), tests.cid(10), '{"kind": "tractor", "body_type": null, "body_length_ft": null, "capacity_kg": null}');
select tests.new_unit(tests.cid(114), tests.cid(10), '{"kind": "tractor", "body_type": null, "body_length_ft": null, "capacity_kg": null,
  "axle_configuration": "T3-S2-R4"}');
select tests.new_unit(tests.cid(115), tests.cid(10), '{"kind": "rigid", "truck_type": "torton", "axle_configuration": null}');
select tests.new_unit(tests.cid(120), tests.cid(11));

select tests.new_load(tests.cid(200), '{}', 'draft');
select tests.new_load(tests.cid(201));
select tests.new_load(tests.cid(202), '{"truck_type": null, "body_type": null, "body_length_ft": null, "double_trailer": null,
  "axle_configuration": null}');
select tests.new_load(tests.cid(203));
select tests.new_load(tests.cid(204), '{"body_type": "tanker", "unit_type": "tanker"}');

create function tests.offer(p_n integer, p_load integer, p_vehicle integer)
returns text
language sql
as $$ select tests.run(p_n, format('select public.make_offer(%L, 1000000, null, %L)', tests.cid(p_load), tests.cid(p_vehicle))) $$;
create function tests.units(p_n integer, p_load integer)
returns text
language sql
as $$ select tests.run(p_n, format('select string_agg(right(u::text, 3), '','' order by u) from public.carrier_offer_units(%L) u',
  tests.cid(p_load))) $$;
create function tests.pending(p_load integer, p_company integer)
returns uuid
language sql
as $$ select id from public.offers where load_id = tests.cid(p_load) and carrier_company_id = tests.cid(p_company) and status = 'pending' $$;

-- ---------------------------------------------------------------------------
-- The units that may be named
-- ---------------------------------------------------------------------------
select is(tests.units(10, 201), '110,112,113', 'the one that fits, the one without data and the tractor that fits');
select is(tests.units(10, 202), '110,111,112,113,114,115', 'a load from before N2 takes any');
select is(tests.units(11, 201), '120', 'each company its own');
select is(tests.units(10, 204), null, 'none on a load that does not reach the company');
select is(tests.units(10, 200), null, 'nor on a draft');
select is(tests.units(15, 201), null, 'a coordinator sees none of a business unit it does not run');
select is(tests.units(6, 201), null, 'the client none');
select is(tests.units(1, 201), null, 'Logística none');
select is(tests.units(8, 201), null, 'nor the admin');
select ok(not has_function_privilege('anon', 'public.carrier_offer_units(uuid)', 'execute'), 'anon does not run it');
select ok(not has_function_privilege(r, f, 'execute'), f || ' is internal for ' || r)
from (values ('anon'), ('authenticated'), ('service_role')) a (r),
     (values ('public.load_unit_fits(uuid, uuid, boolean)'), ('public.unit_may_take_load(uuid, uuid, uuid)')) b (f);

-- ---------------------------------------------------------------------------
-- First offer
-- ---------------------------------------------------------------------------
select throws_ok(format('select tests.offer(10, 201, %s)', u), '22023', 'vehicle does not match the load', label)
from (values (111, 'another body is refused'), (114, 'a tractor for two trailers is refused'),
             (115, 'another type of truck is refused')) x (u, label);
select is((select count(*)::integer from public.negotiations where load_id = tests.cid(201)), 0, 'and nothing was opened');
select throws_ok($$ select tests.offer(10, 201, 120) $$, '22023', 'invalid offer: vehicle not found',
  'a unit of another company says nothing about whether it fits');
select lives_ok($$ select tests.offer(10, 201, 112) $$, 'a unit without data is accepted');
select lives_ok($$ select tests.offer(10, 202, 111) $$, 'a load from before N2 takes any unit');
select lives_ok($$ select tests.run(11, format('select public.make_offer(%L, 1000000)', tests.cid(203))) $$, 'naming no unit is still allowed');

-- ---------------------------------------------------------------------------
-- Counteroffer
-- ---------------------------------------------------------------------------
create function tests.counter(p_n integer, p_load integer, p_company integer, p_vehicle integer default null)
returns text
language sql
as $$ select tests.run(p_n, format('select public.counter_offer(%L, 990000, null, %L)', tests.pending(p_load, p_company), tests.cid(p_vehicle))) $$;
insert into public.load_client_prices (load_id, shipper_company_id, client_price_cents, status, quoted_at, approved_at)
values (tests.cid(201), tests.cid(6), 1500000, 'approved', now(), now());
select lives_ok($$ select tests.counter(1, 201, 10) $$, 'Logística counters');
select throws_ok($$ select tests.counter(10, 201, 10, 111) $$, '22023', 'vehicle does not match the load', 'the carrier cannot answer with a unit that does not fit');
select is((select side::text from public.offers where id = tests.pending(201, 10)), 'shipper', 'and the counteroffer still waits');

-- A truck that fits, of another business unit of the same company: the one that negotiates goes on with the load.
select tests.new_unit(tests.cid(116), tests.cid(10));
update public.vehicles set business_unit_id = tests.cid(99) where id = tests.cid(116);
select is(tests.units(10, 203), '110,112,113,116', 'without a negotiation, the manager may name one of any business unit');
select is(tests.units(10, 201), '110,112,113', 'with one, only those of the business unit that negotiates');
select throws_ok($$ select tests.counter(10, 201, 10, 116) $$, null, null, 'which are the ones the counteroffer accepts');

-- A pause in the middle of the negotiation does not turn its units into ones that do not fit.
insert into public.carrier_publishing_holds (company_id, reason, created_by) values (tests.cid(10), 'Prueba N11', tests.id(1));
select is(tests.units(10, 201), '110,112,113', 'paused, it still offers its units on the load it negotiates');
select is(tests.units(10, 203), null, 'and none on another');
select throws_ok($$ select tests.counter(10, 201, 10, 115) $$, '22023', 'vehicle does not match the load', 'with the same rule');
select lives_ok($$ select tests.counter(10, 201, 10, 110) $$, 'and answers with one that fits');

-- ---------------------------------------------------------------------------
-- The admin and a paused carrier
-- ---------------------------------------------------------------------------
create function tests.contract(p_load integer, p_company integer, p_accept boolean default false)
returns text
language sql
as $$ select tests.run(8, format('select public.admin_create_offer(%L, %L, 900000, null, null, %L)', tests.cid(p_load), tests.cid(p_company), p_accept)) $$;
select throws_ok($$ select tests.contract(203, 10) $$, '55000', 'publishing to this carrier is stopped', 'the admin does not open a negotiation with a paused carrier');
select throws_ok($$ select tests.contract(203, 10, true) $$, '55000', 'publishing to this carrier is stopped', 'nor contracts it directly');
select is((select count(*)::integer from public.negotiations where load_id = tests.cid(203) and carrier_company_id = tests.cid(10)), 0, 'nothing was opened');
select lives_ok($$ select tests.run(10, format('select public.withdraw_offer(%L)', tests.pending(201, 10))) $$, 'the carrier withdraws its offer');
select lives_ok($$ select tests.contract(201, 10) $$, 'the admin goes on with the negotiation that was open');
select lives_ok($$ select tests.contract(204, 11) $$, 'and still offers to a carrier that is not paused, whatever its units (N-D19)');
-- The load was corrected (N10): that negotiation was of another load.
update public.negotiations set load_changed_at = now() where load_id = tests.cid(202) and carrier_company_id = tests.cid(10);
update public.offers set status = 'withdrawn', responded_at = now() where id = tests.pending(202, 10);
select throws_ok($$ select tests.contract(202, 10) $$, '55000', 'publishing to this carrier is stopped', 'a negotiation from before a correction is not an open one');
update public.carrier_publishing_holds set lifted_at = now(), lifted_by = tests.id(1), lift_reason = 'Prueba N11' where company_id = tests.cid(10);
-- Naming the unit, which decides the business unit of the offer.
select lives_ok($$ select tests.run(8, format('select public.admin_create_offer(%L, %L, 900000, null, %L)', tests.cid(203), tests.cid(10),
  tests.cid(110))) $$, 'once resumed, the admin negotiates with it');

select * from finish();
rollback;
