-- N3 · Which carriers a published load reaches:
--   * load_unit_matches: every requirement against a known, an unknown and a
--     conflicting value; tractor and trailer registered apart; gross weight;
--     loads without requirements; companies that do not receive loads;
--   * the same rule in the list and the detail (RLS), the road, the offers,
--     the suggestions, the return loads, the notices and the internal links;
--   * whoever negotiates the load, or was contracted directly, keeps it;
--   * what the carrier is told to complete, and what Logística counts.
begin;
create extension if not exists pgtap with schema extensions;

select plan(121);

create schema tests;
grant usage on schema tests to authenticated, anon;

create function tests.id(p_n integer)
returns uuid
language sql
immutable
as $$ select ('a1350000-0000-4000-8000-' || lpad(p_n::text, 12, '0'))::uuid $$;

create function tests.cid(p_n integer)
returns uuid
language sql
immutable
as $$ select ('c1350000-0000-4000-8000-' || lpad(p_n::text, 12, '0'))::uuid $$;

create function tests.new_user(p_n integer, p_role text)
returns void
language sql
as $$
  insert into auth.users (id, aud, role, email, email_confirmed_at, raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
  values (tests.id(p_n), 'authenticated', 'authenticated', 'n3-' || p_n || '@n3.test', now(),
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
    'cargo_type', 'palletized', 'description', 'Tarimas N3', 'weight_kg', 20000, 'unit_type', 'dry_van',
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
    v.kind, 'N3' || lpad(nextval('tests.plate')::text, 5, '0'), v.truck_type, v.body_type,
    v.unit_type, v.body_length_ft, v.capacity_kg, v.capacity_m3, v.axle_configuration, v.double_trailer, v.axle_count,
    v.tare_kg, v.max_gross_kg, v.archived_at);
  return p_id;
end;
$$;

-- What a company with only those units gets of that load: 'no', 'yes', or
-- 'yes: ' and what is missing. A tractor is written {"tractor": true, …}.
create function tests.fit(p_load jsonb, variadic p_units jsonb[])
returns text
language plpgsql
as $$
declare
  v_company constant uuid := tests.cid(500);
  v_load constant uuid := tests.cid(501);
  v_unit jsonb;
  v text;
begin
  begin
    perform tests.new_load(v_load, p_load, 'draft');
    foreach v_unit in array p_units loop
      perform tests.new_unit(gen_random_uuid(), v_company, case when v_unit ? 'tractor'
        then '{"kind": "tractor", "body_type": null, "body_length_ft": null, "capacity_kg": null}' || (v_unit - 'tractor')
        else v_unit end);
    end loop;
    select 'yes' || coalesce(': ' || nullif(array_to_string(m.missing, ','), ''), '') into v
    from public.load_unit_matches(v_load, v_company) m
    order by cardinality(m.missing) limit 1;
    -- Undoes the load and the units.
    raise exception 'undo' using errcode = 'P0999';
  exception
    when sqlstate 'P0999' then null;
  end;
  return coalesce(v, 'no');
end;
$$;

-- ---------------------------------------------------------------------------
-- Fixtures: 1 P principal of Logística · 2 employee with loads.view · 3
-- employee without keys · 6 S client · 8 Z admin. Carriers: 10 A (fits) · 11 B
-- (a torton) · 12 C (its unit lacks data) · 13 D (no units) · 14 E (in review,
-- fits) · 15 coordinator of a unit of C that does not have the truck · 16
-- operator of A.
-- ---------------------------------------------------------------------------
select tests.new_user(n, r) from (values
  (1, 'shipper'), (2, 'logistics_employee'), (3, 'logistics_employee'), (6, 'shipper'), (8, 'shipper'),
  (10, 'manager'), (11, 'manager'), (12, 'manager'), (13, 'manager'), (14, 'manager'),
  (15, 'coordinator'), (16, 'operator')) u (n, r);
update public.profiles set role = 'logistics', role_before_logistics = 'shipper' where id = tests.id(1);
update public.profiles set role = 'admin' where id = tests.id(8);
insert into public.companies (id, type, legal_name, rfc, status) values
  (tests.cid(6), 'shipper', 'Envíos N3 SA de CV', 'EWT050505GH5', 'approved'),
  (tests.cid(10), 'carrier', 'Fletes A SA de CV', 'FAT040404CD1', 'approved'),
  (tests.cid(11), 'carrier', 'Fletes B SA de CV', 'FBT040404CD2', 'approved'),
  (tests.cid(12), 'carrier', 'Fletes C SA de CV', 'FCT040404CD3', 'approved'),
  (tests.cid(13), 'carrier', 'Fletes D SA de CV', 'FDT040404CD4', 'approved'),
  (tests.cid(14), 'carrier', 'Fletes E SA de CV', 'FET040404CD5', 'pending_review'),
  (tests.cid(500), 'carrier', 'Fletes X SA de CV', 'FXT040404CD6', 'approved');
update public.profiles set company_id = tests.cid(6) where id = tests.id(6);
update public.profiles set company_id = tests.cid(n) from generate_series(10, 14) n where id = tests.id(n);
update public.profiles set company_id = tests.cid(12) where id = tests.id(15);
update public.profiles set company_id = tests.cid(10) where id = tests.id(16);
insert into public.logistics_staff (user_id, invited_by, active) values
  (tests.id(2), tests.id(1), true), (tests.id(3), tests.id(1), true);
insert into public.logistics_permissions (user_id, perm, granted_by) values (tests.id(2), 'loads.view', tests.id(1));
insert into public.business_units (id, company_id, name) values (tests.cid(99), tests.cid(12), 'Unidad B');
insert into public.business_unit_coordinators (business_unit_id, company_id, profile_id)
values (tests.cid(99), tests.cid(12), tests.id(15));

-- ---------------------------------------------------------------------------
-- The rule, one requirement at a time
-- ---------------------------------------------------------------------------
select is(tests.fit(l, u), expected, label)
from (values
  ('{}'::jsonb, '{}'::jsonb, 'yes', 'the same unit takes the load'),
  -- Type of truck.
  ('{}', '{"kind": "rigid", "truck_type": "torton", "axle_configuration": null}', 'no', 'a torton does not take the load of a fifth wheel'),
  ('{"truck_type": "torton", "unit_type": "torton", "body_length_ft": 24, "axle_configuration": null}',
   '{}', 'no', 'nor a trailer the load of a torton'),
  ('{"truck_type": "torton", "unit_type": "torton", "body_length_ft": 24, "axle_configuration": null}',
   '{"kind": "rigid", "truck_type": "rabon", "axle_configuration": null}', 'no', 'nor a rabon'),
  ('{"truck_type": "torton", "unit_type": "torton", "body_length_ft": 24, "axle_configuration": null}',
   '{"kind": "rigid", "truck_type": "torton", "axle_configuration": null}', 'yes', 'a torton does'),
  ('{"truck_type": "torton", "unit_type": "torton", "body_length_ft": 24, "axle_configuration": null}',
   '{"kind": "rigid", "truck_type": "other", "axle_configuration": null}', 'no', 'a truck answered as another kind does not'),
  ('{"truck_type": "torton", "unit_type": "torton", "body_length_ft": 24, "axle_configuration": null}',
   '{"kind": "rigid", "truck_type": "other", "body_length_ft": null, "axle_configuration": null}', 'yes: truck_type,length',
   'one whose kind was inferred may be a torton'),
  ('{"truck_type": "other", "unit_type": "dry_van", "body_length_ft": 24, "axle_configuration": null}',
   '{"kind": "rigid", "truck_type": "torton", "axle_configuration": null}', 'no', 'nor a torton the load of another kind'),
  ('{"truck_type": "other", "unit_type": "dry_van", "body_length_ft": 24, "axle_configuration": null}',
   '{"kind": "rigid", "truck_type": "other", "axle_configuration": null}', 'yes', 'which one answered as another kind does'),
  -- Body.
  ('{}', '{"body_type": "flatbed"}', 'no', 'another body does not'),
  ('{"truck_type": "torton", "unit_type": "torton", "body_length_ft": 24, "axle_configuration": null}',
   '{"kind": "rigid", "truck_type": "torton", "body_type": null, "unit_type": "torton", "axle_configuration": null}',
   'yes: body', 'a torton without its body says so'),
  -- Length.
  ('{}', '{"body_length_ft": 48}', 'no', 'a shorter box does not'),
  ('{"body_length_ft": 48}', '{}', 'yes', 'a longer one does'),
  ('{}', '{"body_length_ft": null}', 'yes: length', 'a length not recorded is asked for'),
  -- Single or double.
  ('{"double_trailer": true, "axle_configuration": null}', '{}', 'no', 'a single trailer is not a full'),
  ('{}', '{"axle_configuration": "T3-S2-R4"}', 'no', 'nor a full a single trailer'),
  ('{"double_trailer": true, "axle_configuration": "T3-S2-R4", "body_length_ft": 40}', '{"axle_configuration": "T3-S2-R4"}', 'yes', 'a full takes the load of a full'),
  ('{"axle_configuration": null}', '{"axle_configuration": null}', 'yes: double_trailer', 'neither recorded is asked for'),
  -- Axles.
  ('{}', '{"axle_configuration": "T2-S2"}', 'no', 'one axle less in the tractor does not'),
  ('{}', '{"axle_configuration": "T3-S1"}', 'no', 'nor in the trailer'),
  ('{"axle_configuration": "T2-S3"}', '{}', 'no', 'even with the same total'),
  ('{}', '{"axle_configuration": "T3-S3"}', 'yes', 'one more does'),
  ('{}', '{"axle_configuration": null, "double_trailer": false}', 'yes: axles', 'axles not recorded are asked for'),
  ('{}', '{"axle_configuration": null, "double_trailer": false, "axle_count": 4}', 'no', 'a typed total under it does not'),
  ('{}', '{"axle_configuration": null, "double_trailer": false, "axle_count": 6}', 'yes', 'a typed total that reaches it does'),
  ('{"axle_configuration": null}', '{"axle_configuration": "T2-S1"}', 'yes', 'any axles, when the client leaves them open'),
  -- Capacity, volume and gross weight.
  ('{"weight_kg": 30001}', '{}', 'no', 'more cargo than its capacity does not fit'),
  ('{"weight_kg": 30000}', '{}', 'yes', 'as much as its capacity does'),
  ('{"volume_m3": 90}', '{"capacity_m3": 80}', 'no', 'nor more volume'),
  ('{"volume_m3": 90}', '{}', 'yes', 'a volume not recorded leaves nobody out'),
  ('{}', '{"tare_kg": 16000, "max_gross_kg": 35000}', 'no', 'cargo and empty unit over its gross weight do not travel'),
  ('{}', '{"tare_kg": 16000, "max_gross_kg": 36000}', 'yes', 'up to it they do'),
  ('{"weight_kg": 28000}', '{"tare_kg": 19000}', 'no', 'the configuration also has a gross weight'),
  ('{"weight_kg": 28000}', '{"max_gross_kg": 40000}', 'yes', 'gross weight is never read as capacity'),
  -- Units that are not there.
  ('{}', jsonb_build_object('archived_at', now()), 'no', 'an archived unit does not count')
) x (l, u, expected, label);

-- A tractor registered apart from its trailer.
select is(tests.fit('{}', '{"axle_configuration": null}', '{"tractor": true}'), 'yes', 'a trailer without axles takes those of its tractor');
select is(tests.fit('{}', '{"axle_configuration": null}', '{"tractor": true, "axle_configuration": null}'), 'yes: double_trailer,axles',
  'recorded in neither, they are asked for');
select is(tests.fit('{}', '{"axle_configuration": null}', '{"tractor": true, "axle_configuration": "T2-S2"}', '{"tractor": true}'), 'yes',
  'one of its tractors is enough');
select is(tests.fit('{}', '{"axle_configuration": "T2-S2"}', '{"tractor": true}'), 'yes', 'a stronger tractor pulls the same trailer');
select is(tests.fit('{"axle_configuration": "T3-S3"}', '{"axle_configuration": "T3-S2"}', '{"tractor": true, "axle_configuration": "T3-S3"}'), 'no',
  'but it does not add axles to the trailer');
select is(tests.fit('{}', '{"axle_configuration": "T2-S2"}', '{"tractor": true, "axle_configuration": "T2-S2"}'), 'no',
  'a trailer and a tractor that both fall short do not');
select is(tests.fit('{}', '{"body_type": "flatbed"}', '{"tractor": true}'), 'no', 'a tractor does not save a trailer of another body');
select is(tests.fit('{}', '{"tractor": true}'), 'yes: trailer', 'a tractor alone: its trailer is not registered');
select is(tests.fit('{}', '{"tractor": true, "axle_configuration": "T2-S1"}'), 'no', 'unless its own axles fall short');
select is(tests.fit('{"truck_type": "torton", "unit_type": "torton", "axle_configuration": null}', '{"tractor": true}'), 'no',
  'a tractor alone never takes the load of a torton');
select is(tests.fit('{"double_trailer": true, "axle_configuration": "T3-S2-R4", "body_length_ft": 40}',
                    '{"axle_configuration": null}', '{"tractor": true, "axle_configuration": "T3-S2-R4"}'), 'yes',
  'a full says it is one on its tractor');
select is(tests.fit('{"double_trailer": true, "axle_configuration": null, "body_length_ft": 40}',
                    '{"axle_configuration": null, "double_trailer": false}', '{"tractor": true, "axle_configuration": "T3-S2-R4"}'), 'no',
  'the tractor of a full does not make one of a trailer recorded as single');
select is(tests.fit('{"axle_configuration": null}',
                    '{"axle_configuration": null, "double_trailer": true}', '{"tractor": true}'), 'no',
  'nor a single tractor a single of a full');
select is(tests.fit('{}', '{}', '{"tractor": true, "axle_configuration": "T3-S2-R4"}'), 'yes',
  'and the trailer still counts on its own');
select is(tests.fit('{"weight_kg": 25000}', '{"axle_configuration": null}', '{"tractor": true, "tare_kg": 17000, "max_gross_kg": 40000}'), 'yes: double_trailer,axles',
  'a trailer without axles may travel with another tractor: only what is known of it leaves it out');
select is(tests.fit('{}', '{"kind": "rigid", "truck_type": "torton", "axle_configuration": null}', '{}'), 'yes', 'one unit of several is enough');

-- Loads without requirements, and who receives none.
select is(tests.fit('{"truck_type": null, "body_type": null, "body_length_ft": null, "double_trailer": null, "axle_configuration": null}',
                    '{"kind": "rigid", "truck_type": "rabon", "axle_configuration": null}'), 'yes', 'a load from before N2 asks nothing');
select ok(not public.load_reaches_company(null, null), 'nothing reaches nobody');

-- ---------------------------------------------------------------------------
-- What each carrier sees
-- ---------------------------------------------------------------------------
select tests.new_unit(tests.cid(110), tests.cid(10));
select tests.new_unit(tests.cid(111), tests.cid(11), '{"kind": "rigid", "truck_type": "torton", "axle_configuration": null}');
select tests.new_unit(tests.cid(112), tests.cid(12), '{"body_length_ft": null, "axle_configuration": null}');
select tests.new_unit(tests.cid(114), tests.cid(14));
insert into public.documents (company_id, requirement_id, owner_type, owner_id, storage_path, status, expires_at)
select v.company_id, r.id, 'vehicle', v.id, v.company_id || '/vehicle/' || v.id || '/' || gen_random_uuid() || '.pdf',
       'approved', now() + interval '1 year'
from public.vehicles v
join public.document_requirements r on r.owner_type = 'vehicle' and r.is_required and r.archived_at is null
where v.company_id in (tests.cid(10), tests.cid(11), tests.cid(12), tests.cid(14));
insert into public.vehicle_availability (company_id, vehicle_id, available_from, location, city, state, source, created_by)
select v.company_id, v.id, now(), extensions.st_setsrid(extensions.st_makepoint(-100.3161, 25.6866), 4326)::extensions.geography,
       'Monterrey', 'Nuevo León', 'manual', tests.id(10)
from public.vehicles v where v.company_id in (tests.cid(10), tests.cid(11), tests.cid(12), tests.cid(14));

-- A load that is still being quoted, one published, and one from before N2.
select tests.new_load(tests.cid(200), '{}', 'draft');
select tests.new_load(tests.cid(201));
select tests.new_load(tests.cid(202), '{"truck_type": null, "body_type": null, "body_length_ft": null, "double_trailer": null,
  "axle_configuration": null, "brokered": false}');

create function tests.sees(p_n integer, p_load integer)
returns boolean
language sql
as $$ select tests.run(p_n, format('select exists (select 1 from public.loads where id = %L)', tests.cid(p_load)))::boolean $$;

select is(tests.sees(n, 201), sees, label)
from (values (10, true, 'the carrier whose unit fits reads the load'), (11, false, 'one with a torton does not'),
             (12, true, 'one whose unit lacks data does'), (15, true, 'and its coordinator'),
             (13, false, 'one without units does not'), (14, false, 'nor one in review'),
             (16, false, 'nor an operator'), (6, false, 'the client reads it only through client_loads'),
             (1, true, 'Logística reads it'), (8, true, 'and the admin')) x (n, sees, label);
select ok(not tests.sees(n, 200), 'nobody of the carriers reads a draft: ' || n) from (values (10), (12)) x (n);
select ok(tests.sees(n, 202), 'a load without requirements reaches everyone: ' || n) from (values (10), (11), (12), (13)) x (n);
select throws_ok($$ select tests.run(11, format('select public.request_load_route_path(%L)', tests.cid(201))) $$, '42501', null,
  'the road of a load that does not reach it is refused');

-- The rule is not callable by a client, and the ids are only its own.
select throws_ok($$ select tests.run(10, 'select count(*) from public.load_unit_matches(null, null)') $$, '42501', null, 'the rule is internal');
select throws_ok($$ select tests.run(10, format('select public.load_reaches_company(%L, %L)', tests.cid(200), tests.cid(11))) $$, '42501', null,
  'nor may it be asked about another company');
select is(tests.run(n, format('select %L = any (public.auth_reached_load_ids())', tests.cid(201))), expected, label)
from (values (10, 'true', 'auth_reached_load_ids answers the caller'), (11, 'false', 'each its own'), (6, 'false', 'the client none')) x (n, expected, label);

-- What to complete.
create function tests.missing(p_n integer, p_load integer)
returns text
language sql
as $$ select tests.run(p_n, format('select array_to_string(missing, '','') || ''|'' || coalesce(vehicle_id::text, ''none'')
  from public.carrier_load_missing_data(array[%L]::uuid[])', tests.cid(p_load))) $$;
select is(tests.missing(12, 201), 'length,double_trailer,axles|' || tests.cid(112), 'the manager is told what is missing and in which unit');
select is(tests.missing(15, 201), 'length,double_trailer,axles|none', 'a coordinator of another unit, not which one');
select is(tests.missing(10, 201), null, 'a complete unit has nothing to say');
select is(tests.missing(11, 201), null, 'nor a load that does not reach the company');
select is(tests.missing(12, 200), null, 'nor a draft');
select is(tests.missing(12, 202), null, 'nor a load without requirements');

-- ---------------------------------------------------------------------------
-- Suggestions and notices
-- ---------------------------------------------------------------------------
create function tests.suggested(p_n integer, p_vehicle integer)
returns text
language sql
as $$ select tests.run(p_n, format('select string_agg(right(load_id::text, 3), '','' order by load_id) from public.match_candidates(%L)
  where load_id in (%L, %L)', tests.cid(p_vehicle), tests.cid(201), tests.cid(202))) $$;
select is(tests.suggested(10, 110), '201,202', 'the unit that fits is suggested both loads');
select is(tests.suggested(11, 111), null, 'the torton none: the old load is matched by its unit_type');
select is(tests.suggested(12, 112), '201,202', 'the unit without data, both');

select is((select count(*)::integer from public.notifications n where n.type = 'load_match' and n.data ->> 'loadId' = tests.cid(201)::text
           and n.user_id in (tests.id(11), tests.id(13), tests.id(14))), 0, 'no notice to a carrier it does not reach');
-- Published after the units were there, by nobody of theirs (a notice skips who causes it).
select set_config('request.jwt.claims', '', true);
select tests.new_load(tests.cid(203));
select results_eq(
  $$ select distinct n.user_id from public.notifications n where n.type = 'load_match' and n.data ->> 'loadId' = tests.cid(203)::text order by 1 $$,
  $$ values (tests.id(10)), (tests.id(12)) $$, 'publishing tells only the carriers it reaches');
select tests.new_load(tests.cid(204), '{"body_type": "flatbed", "unit_type": "flatbed"}');
select is((select count(*)::integer from public.notifications n where n.data ->> 'loadId' = tests.cid(204)::text), 0,
  'and nobody when it reaches none');

-- ---------------------------------------------------------------------------
-- Offers and internal links
-- ---------------------------------------------------------------------------
create function tests.offer(p_n integer, p_load integer, p_vehicle integer)
returns text
language sql
as $$ select tests.run(p_n, format('select public.make_offer(%L, 1000000, null, %L)', tests.cid(p_load), tests.cid(p_vehicle))) $$;
select throws_ok($$ select tests.offer(11, 201, 111) $$, '42501', 'load not found', 'a carrier it does not reach cannot offer');
select throws_ok($$ select tests.run(13, format('select public.make_offer(%L, 1000000)', tests.cid(201))) $$, '42501', 'load not found',
  'nor one without units');
select lives_ok($$ select tests.offer(10, 201, 110) $$, 'one it reaches does');
select lives_ok($$ select tests.offer(12, 201, 112) $$, 'and one whose unit lacks data');
select throws_ok($$ select tests.run(11, format('select id from public.create_share_link(''load_internal'', %L)', tests.cid(201))) $$, '42501',
  'load not found', 'nor share it with its team');
create table tests.links (name text primary key, token text);
insert into tests.links values
  ('a', tests.run(10, format('select token from public.create_share_link(''load_internal'', %L)', tests.cid(201)))),
  ('c', tests.run(12, format('select token from public.create_share_link(''load_internal'', %L)', tests.cid(203))));
create function tests.open_link(p_n integer, p_name text)
returns text
language sql
as $$ select tests.run(p_n, format('select public.open_internal_share(%L) ->> ''loadId''', (select token from tests.links where name = p_name))) $$;
select is(tests.open_link(12, 'c'), tests.cid(203)::text, 'the link opens while the load reaches the company');

-- ---------------------------------------------------------------------------
-- Whoever is already in keeps the load
-- ---------------------------------------------------------------------------
-- A and C change their only unit for one that does not fit.
update public.vehicles set body_type = 'flatbed' where id in (tests.cid(110), tests.cid(112));
select ok(tests.sees(10, 201), 'the carrier that offered still reads the load');
select ok(not tests.sees(10, 203), 'but no longer the one it never offered on');
select is(tests.open_link(10, 'a'), tests.cid(201)::text, 'its link still opens');
select throws_ok($$ select tests.open_link(12, 'c') $$, '42501', null, 'the link of a load it no longer reaches does not');
select lives_ok($$ select tests.run(10, format('select public.withdraw_offer(%L)', (select o.id from public.offers o
  where o.load_id = tests.cid(201) and o.carrier_company_id = tests.cid(10)))) $$, 'it withdraws its offer');
-- N11: but not with the unit that no longer fits (142_offer_unit_rule).
select throws_ok($$ select tests.offer(10, 201, 110) $$, '22023', 'vehicle does not match the load', 'it cannot offer the unit that stopped fitting');
select lives_ok($$ select tests.run(10, format('select public.make_offer(%L, 1000000)', tests.cid(201))) $$, 'and offers again without naming it');
-- Contracted directly, with a torton.
select lives_ok($$ select tests.run(8, format('select public.admin_create_offer(%L, %L, 900000)', tests.cid(203), tests.cid(11))) $$,
  'the platform offers a load to a carrier it does not reach');
select ok(tests.sees(11, 203), 'which then reads it');
select ok(not tests.sees(11, 204), 'and no other');

-- ---------------------------------------------------------------------------
-- What Logística counts
-- ---------------------------------------------------------------------------
create function tests.reach(p_n integer, p_load integer, p_aal text default 'aal2')
returns text
language sql
as $$ select tests.run(p_n, format('select companies || ''|'' || incomplete from public.logistics_load_reach(%L)', tests.cid(p_load)), p_aal) $$;
update public.vehicles set body_type = 'dry_van' where id in (tests.cid(110), tests.cid(112));
update public.companies set status = 'suspended'
where type = 'carrier' and id not in (tests.cid(10), tests.cid(11), tests.cid(12), tests.cid(13), tests.cid(14));
select is(tests.reach(1, 200), '2|1', 'before publishing, the principal knows it reaches two companies, one with incomplete data');
select is(tests.reach(2, 201), '2|1', 'so does an employee with loads.view');
select is(tests.reach(8, 204), '0|0', 'and that another one reaches none');
select is(tests.run(1, format('select carriers from public.logistics_load_reach(%L)', tests.cid(201))), '4', 'out of the approved carriers');
select is(tests.reach(1, 202), null, 'a load that is not of Logística is not counted');
select throws_ok(format('select tests.reach(%s, 201)', n), '42501', null, label || ' does not')
from (values (3, 'an employee without keys'), (6, 'the client'), (10, 'a carrier')) x (n, label);
select throws_ok($$ select tests.reach(1, 201, 'aal1') $$, '42501', null, 'nor the principal without the second factor');

-- ---------------------------------------------------------------------------
-- The pause of Logística (N7) is part of the rule
-- ---------------------------------------------------------------------------
update public.loads set truck_type = null, body_type = null, body_length_ft = null, double_trailer = null, axle_configuration = null
where id = tests.cid(202);
select ok(tests.sees(12, 203), 'C reads the load that reaches it');
select ok(tests.sees(12, 202), 'and one that asks nothing of the unit');
select is(tests.open_link(12, 'c'), tests.cid(203)::text, 'and opens its link');
insert into public.carrier_publishing_holds (company_id, reason, created_by) values
  (tests.cid(10), 'Prueba N3', tests.id(1)), (tests.cid(12), 'Prueba N3', tests.id(1));
select ok(not tests.sees(12, 203), 'paused, it no longer reads it');
select ok(not tests.sees(12, 202), 'nor the one that asks nothing');
select throws_ok($$ select tests.offer(12, 203, 112) $$, '42501', 'load not found', 'nor offers on it');
select throws_ok($$ select tests.open_link(12, 'c') $$, '42501', null, 'nor opens its link');
select ok(tests.sees(10, 201), 'A, paused too, keeps the load it negotiates');
select is(tests.reach(1, 200), '0|0', 'and Logística no longer counts them');

select * from finish();
rollback;
