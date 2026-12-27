-- N2 · La carga del cliente (e0661df0), base de datos:
--   * the notes for the manager of the carrier: only the client that wrote
--     them (loads.view), Logística (the principal, loads.view) and the manager
--     of the CONTRACTED company; never a coordinator, the operator, a carrier
--     that offers, another company, an employee without the key, the admin's
--     read of loads, a shared link, a notice or the audit a person reads;
--   * the written requirements: also the coordinator of the unit and the
--     operator, once contracted;
--   * the private table is closed to every API role;
--   * the unit against the catalog, the times and the amounts; the forms from
--     before keep working;
--   * the price is optional; the tolls are inside it;
--   * the coverage: the departure waits for Logística's confirmation in the
--     trips of brokered loads, who confirms, which policy, and the notices.
begin;
create extension if not exists pgtap with schema extensions;

select plan(141);

create schema tests;
grant usage on schema tests to authenticated, anon;

create function tests.id(p_n integer)
returns uuid
language sql
immutable
as $$ select ('a1330000-0000-4000-8000-' || lpad(p_n::text, 12, '0'))::uuid $$;

create function tests.cid(p_n integer)
returns uuid
language sql
immutable
as $$ select ('c1330000-0000-4000-8000-' || lpad(p_n::text, 12, '0'))::uuid $$;

create function tests.new_user(p_n integer, p_role text)
returns void
language sql
as $$
  insert into auth.users (id, aud, role, email, email_confirmed_at, raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
  values (tests.id(p_n), 'authenticated', 'authenticated', 'n2-' || p_n || '@n2.test', now(),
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

-- The payload of the form of N2, with p_changes over it.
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
    'cargoType', 'palletized', 'description', 'Tarimas N2', 'weightKg', 8000,
    'truckType', 'fifth_wheel', 'bodyType', 'dry_van', 'bodyLengthFt', 53, 'doubleTrailer', false,
    'axleConfiguration', 'T3-S2', 'unitType', 'dry_van',
    'loadingMinutes', 90, 'unloadingMinutes', 120,
    'specialRequirements', jsonb_build_array(), 'requirementsText', 'REQUISITO-N2 botas y casco',
    'managerNotes', 'SECRETO-N2 rampa 3', 'proposedPriceCents', 1150000, 'tollsCents', 90000,
    'declaredValueCents', 77700000, 'insuranceRequirements', 'COBERTURA-N2 robo total'
  ) || p_changes;
$$;

-- A form from before N2.
create function tests.old_payload()
returns jsonb
language sql
stable
as $$
  select (tests.payload() - array['truckType', 'bodyType', 'bodyLengthFt', 'doubleTrailer', 'axleConfiguration',
    'loadingMinutes', 'unloadingMinutes', 'requirementsText', 'managerNotes', 'tollsCents', 'declaredValueCents',
    'insuranceRequirements']) || '{"notes": "Notas de antes"}';
$$;

-- create_load as the client with p_changes: null, or the error.
create function tests.refused(p_changes jsonb)
returns text
language plpgsql
as $$
begin
  perform tests.run(6, format('select public.create_load(%L)', tests.payload(p_changes)));
  return null;
exception
  when others then
    return sqlstate;
end;
$$;

grant execute on all functions in schema tests to authenticated, anon;

-- ---------------------------------------------------------------------------
-- Fixtures: 1 P principal · 2 C employee with trips.view and trips.coverage ·
-- 3 T employee with trips.view · 4 L employee with loads.view · 5 N employee
-- with no key · 6 S main administrator of the client · 7 M Gerente of the
-- carrier · 8 Z admin · 9 R another client · 10 K Gerente of a carrier that
-- offers and is not contracted · 11 H coordinator of the unit of the trip ·
-- 12 O operator · 13 employee of the client with loads.view · 14 with
-- trips.view · 15 with none · 16 G coordinator of another unit
-- ---------------------------------------------------------------------------
select tests.new_user(n, r) from (values
  (1, 'shipper'), (2, 'logistics_employee'), (3, 'logistics_employee'), (4, 'logistics_employee'),
  (5, 'logistics_employee'), (6, 'shipper'), (7, 'manager'), (8, 'shipper'), (9, 'shipper'), (10, 'manager'),
  (11, 'coordinator'), (12, 'operator'), (13, 'shipper'), (14, 'shipper'), (15, 'shipper'), (16, 'coordinator')) u (n, r);
update public.profiles set role = 'logistics', role_before_logistics = 'shipper' where id = tests.id(1);
update public.profiles set role = 'admin' where id = tests.id(8);

insert into public.companies (id, type, legal_name, rfc, status) values
  (tests.cid(6), 'shipper', 'Envíos N2 SA de CV', 'EWD050505GH5', 'approved'),
  (tests.cid(7), 'carrier', 'Fletes N2 SA de CV', 'FWD040404CD4', 'approved'),
  (tests.cid(9), 'shipper', 'Otros Envíos N2 SA de CV', 'OEN050505GH9', 'approved'),
  (tests.cid(10), 'carrier', 'Otros Fletes N2 SA de CV', 'OFL040404CD1', 'approved');
update public.profiles set company_id = tests.cid(6) where id = tests.id(6);
update public.profiles set company_id = tests.cid(6) where id in (tests.id(13), tests.id(14), tests.id(15));
update public.profiles set company_id = tests.cid(7) where id in (tests.id(7), tests.id(11), tests.id(12), tests.id(16));
update public.profiles set company_id = tests.cid(9) where id = tests.id(9);
update public.profiles set company_id = tests.cid(10) where id = tests.id(10);
insert into public.client_permissions (user_id, perm) values (tests.id(13), 'loads.view'), (tests.id(14), 'trips.view');

insert into public.logistics_staff (user_id, invited_by, active)
select tests.id(n), tests.id(1), true from generate_series(2, 5) n;
insert into public.logistics_permissions (user_id, perm, granted_by) values
  (tests.id(2), 'trips.view', tests.id(1)), (tests.id(2), 'trips.coverage', tests.id(1)),
  (tests.id(3), 'trips.view', tests.id(1)), (tests.id(4), 'loads.view', tests.id(1));

insert into tests.vals select 'bu', id from public.business_units where company_id = tests.cid(7);
insert into public.business_units (id, company_id, name) values (tests.cid(99), tests.cid(7), 'Unidad B');
insert into public.business_unit_coordinators (business_unit_id, company_id, profile_id) values
  (tests.val('bu'), tests.cid(7), tests.id(11)), (tests.cid(99), tests.cid(7), tests.id(16));
insert into public.operators (id, company_id, business_unit_id, profile_id, full_name, license_type, license_expires_on)
values (tests.cid(120), tests.cid(7), tests.val('bu'), tests.id(12), 'Óscar Operador', 'B', current_date + 300);
insert into public.vehicles (id, company_id, business_unit_id, kind, plate, truck_type, body_type, capacity_kg)
values (tests.cid(130), tests.cid(7), tests.val('bu'), 'trailer', 'HN21301', 'fifth_wheel', 'dry_van', 30000);
insert into public.vehicles (id, company_id, kind, plate, truck_type, body_type, capacity_kg)
values (tests.cid(131), tests.cid(10), 'trailer', 'HN21302', 'fifth_wheel', 'dry_van', 30000);
insert into public.documents (company_id, requirement_id, owner_type, owner_id, storage_path, status, expires_at)
select o.company_id, r.id, r.owner_type, o.id, o.company_id || '/' || r.owner_type || '/' || o.id || '/' || gen_random_uuid() || '.pdf',
       'approved', now() + interval '1 year'
from (select id, company_id, 'vehicle' as kind from public.vehicles where company_id in (tests.cid(7), tests.cid(10))
      union all select id, company_id, 'operator' from public.operators where company_id = tests.cid(7)) o
join public.document_requirements r on r.owner_type::text = o.kind and r.is_required and r.archived_at is null;

-- ---------------------------------------------------------------------------
-- Writing: the client's form
-- ---------------------------------------------------------------------------
select tests.keep('bl', 6, format('select public.request_brokered_load(%L, 1150000)', tests.payload()));
select results_eq(
  $$ select truck_type::text, body_type::text, unit_type::text, body_length_ft::int, double_trailer, axle_configuration,
            loading_minutes, unloading_minutes, notes from public.loads where id = tests.val('bl') $$,
  $$ values ('fifth_wheel', 'dry_van', 'dry_van', 53, false, 'T3-S2', 90, 120, null::text) $$,
  'the load keeps the unit and the times, and none of the private text');
select results_eq(
  $$ select requirements_text, manager_notes, tolls_cents, declared_value_cents, insurance_requirements
     from public.load_private_details where load_id = tests.val('bl') $$,
  $$ values ('REQUISITO-N2 botas y casco', 'SECRETO-N2 rampa 3', 90000::bigint, 77700000::bigint, 'COBERTURA-N2 robo total') $$,
  'the rest goes to the private table');
select is((select strpos(to_jsonb(l)::text, 'SECRETO-N2') + strpos(to_jsonb(l)::text, 'REQUISITO-N2')
             + strpos(to_jsonb(l)::text, 'COBERTURA-N2') + strpos(to_jsonb(l)::text, '77700000')
           from public.loads l where id = tests.val('bl')), 0, 'the row the carriers read has nothing of it');

select is(tests.refused('{}'), null, 'the payload of the form is accepted');
select is(tests.refused('{"weightKg": 31000}'), null, 'also the cargo only a unit lighter than the usual one takes');
select is(tests.refused(c), '22023', label)
from (values
  ('{"axleConfiguration": "C2"}'::jsonb, 'the axles of another truck are refused'),
  ('{"axleConfiguration": "NOPE"}', 'and axles outside the catalog'),
  ('{"doubleTrailer": true}', 'and a single trailer''s axles for two'),
  ('{"truckType": "rabon", "doubleTrailer": true, "axleConfiguration": null}', 'and two trailers without a tractor'),
  ('{"bodyType": null}', 'a truck without its body'),
  ('{"bodyLengthFt": null}', 'or without its length'),
  ('{"bodyLengthFt": 90}', 'a length out of range'),
  ('{"bodyType": "torton"}', 'a truck as the body'),
  ('{"truckType": null}', 'a body without the truck'),
  ('{"weightKg": 46500}', 'cargo as heavy as the gross weight of those axles'),
  ('{"loadingMinutes": 0}', 'no time at all'),
  ('{"unloadingMinutes": 99999}', 'or a week of it'),
  ('{"tollsCents": 1150000}', 'tolls as high as the price'),
  ('{"tollsCents": -1}', 'negative tolls'),
  ('{"tollsCents": 10.5}', 'fractions of a cent'),
  ('{"tollsCents": "100"}', 'tolls that are text'),
  ('{"declaredValueCents": 0}', 'a declared value of zero'),
  ('{"declaredValueCents": 100000000001}', 'or over the limit'),
  ('{"proposedPriceCents": -5}', 'a negative price')) x (c, label);
select is(tests.refused(jsonb_build_object('managerNotes', repeat('x', 1001))), '22023', 'notes over 1,000 characters');

-- The price is optional, also in a draft.
select tests.keep('draft', 6, format('select public.create_load(%L)', tests.payload() - 'proposedPriceCents'));
select is((select proposed_price_cents from public.loads where id = tests.val('draft')), 0::bigint, 'a draft may have no price');
select is(tests.run(6, 'select coalesce(proposed_price_cents::text, ''none'') from public.client_loads() where id = tests.val(''draft'')'),
  'none', 'which the client reads as none, never as zero');
select throws_ok($$ update public.loads set status = 'published', published_at = now() where id = tests.val('draft') $$,
  '23514', null, 'and is never published without one');
select throws_ok($$ select tests.run(6, 'select public.request_brokered_draft(tests.val(''draft''), 90000)') $$, '22023', null,
  'a target under the tolls is refused when it is sent');
select lives_ok($$ select tests.run(6, 'select public.request_brokered_draft(tests.val(''draft''))') $$, 'without a target it asks for a quote');
select is((select proposed_price_cents::text || coalesce(p.target_price_cents::text, '|none') from public.loads l
           join public.load_client_prices p on p.load_id = l.id where l.id = tests.val('draft')), '0|none', 'and waits for it');

-- Editing a draft, and the forms from before N2.
select tests.keep('edit', 6, format('select public.create_load(%L)', tests.payload()));
select lives_ok($$ select tests.run(6, format('select public.update_load(tests.val(''edit''), %L)',
  tests.payload('{"managerNotes": "SECRETO-N2 dos", "truckType": "torton", "axleConfiguration": null, "bodyLengthFt": 24, "tollsCents": null}'))) $$,
  'a draft is edited');
select results_eq(
  $$ select l.unit_type::text, l.axle_configuration, d.manager_notes, d.tolls_cents from public.loads l
     join public.load_private_details d on d.load_id = l.id where l.id = tests.val('edit') $$,
  $$ values ('torton', null::text, 'SECRETO-N2 dos', null::bigint) $$, 'with all it says');
select throws_ok($$ select tests.run(9, format('select public.update_load(tests.val(''edit''), %L)', tests.payload())) $$, '42501', null,
  'not by another client');
select throws_ok($$ select tests.run(13, format('select public.update_load(tests.val(''edit''), %L)', tests.payload())) $$, '42501', null,
  'nor by an employee who only sees loads');
select tests.keep('old', 6, format('select public.create_load(%L)', tests.old_payload()));
select results_eq(
  $$ select l.unit_type::text, l.truck_type::text, l.notes, d.manager_notes from public.loads l
     join public.load_private_details d on d.load_id = l.id where l.id = tests.val('old') $$,
  $$ values ('dry_van', null::text, null::text, 'Notas de antes') $$,
  'a form from before N2 still saves, and its notes are the ones for the manager');

-- A load published before N2 keeps the note its carriers already read.
insert into public.loads (id, shipper_company_id, status, published_at, origin_address, origin_city, origin_state, origin_lat, origin_lng,
  destination_address, destination_city, destination_state, destination_lat, destination_lng, pickup_window_start, pickup_window_end,
  delivery_window_start, delivery_window_end, cargo_type, description, weight_kg, unit_type, proposed_price_cents, notes, created_by)
select tests.cid(401), shipper_company_id, 'published', now(), origin_address, origin_city, origin_state, origin_lat, origin_lng,
  destination_address, destination_city, destination_state, destination_lat, destination_lng, pickup_window_start, pickup_window_end,
  delivery_window_start, delivery_window_end, cargo_type, description, weight_kg, unit_type, 1150000, 'Nota pública', created_by
from public.loads where id = tests.val('old');
select tests.run(6, format('select public.update_load(tests.cid(401), %L)', tests.payload()));
select results_eq(
  $$ select l.notes, d.manager_notes from public.loads l join public.load_private_details d on d.load_id = l.id where l.id = tests.cid(401) $$,
  $$ values ('Nota pública', 'SECRETO-N2 rampa 3') $$, 'an edit of a published load leaves its public note, and the new one is private');
select tests.run(6, format('select public.update_load(tests.cid(401), %L)', tests.old_payload()));
select results_eq(
  $$ select l.notes, d.manager_notes from public.loads l join public.load_private_details d on d.load_id = l.id where l.id = tests.cid(401) $$,
  $$ values ('Notas de antes', null::text) $$, 'and a form from before N2 still edits the public one');

-- ---------------------------------------------------------------------------
-- The private table is closed
-- ---------------------------------------------------------------------------
select ok((select bool_and(relrowsecurity) from pg_class where oid in
  ('public.load_private_details'::regclass, 'public.trip_coverage_confirmations'::regclass)), 'RLS is on in both tables');
select ok(not has_table_privilege(r, t, p), format('%s has no %s on %s', r, p, t))
from (values ('anon'), ('authenticated')) a (r),
     (values ('public.load_private_details'), ('public.trip_coverage_confirmations')) b (t),
     (values ('select'), ('insert'), ('update'), ('delete')) c (p);

-- ---------------------------------------------------------------------------
-- Before the contract: the client and Logística, nobody else
-- ---------------------------------------------------------------------------
create function tests.client_text(p_n integer)
returns text
language sql
as $$ select tests.run(p_n, 'select coalesce(manager_notes, ''-'') || ''|'' || coalesce(requirements_text, ''-'') || ''|''
  || coalesce(declared_value_cents::text, ''-'') || ''|'' || coalesce(tolls_cents::text, ''-'') || ''|'' || coalesce(insurance_requirements, ''-'')
  from public.client_loads() where id = tests.val(''bl'')') $$;
create function tests.facts(p_n integer, p_aal text default 'aal2')
returns text
language sql
as $$ select tests.run(p_n, 'select manager_notes || ''|'' || declared_value_cents || ''|'' || tolls_cents from public.logistics_load_facts(tests.val(''bl''))', p_aal) $$;
grant execute on all functions in schema tests to authenticated, anon;

select is(tests.client_text(6), 'SECRETO-N2 rampa 3|REQUISITO-N2 botas y casco|77700000|90000|COBERTURA-N2 robo total',
  'the client reads back what it wrote');
select is(tests.client_text(13), tests.client_text(6), 'its employee with loads.view too');
select is(tests.client_text(14), null, 'one who sees trips has no trip yet');
select is(tests.client_text(15), null, 'one without permissions reads nothing');
select is(tests.client_text(9), null, 'nor another client');
select is(tests.facts(1), 'SECRETO-N2 rampa 3|77700000|90000', 'the principal of Logística reads it');
select is(tests.facts(4), tests.facts(1), 'and the employee with loads.view');
select throws_ok(format('select tests.facts(%s)', n), '42501', null, label || ' does not')
from (values (2, 'an employee without loads.view'), (5, 'an employee without keys'), (6, 'the client'), (7, 'a Gerente'),
             (8, 'the admin'), (11, 'a coordinator'), (12, 'an operator')) x (n, label);
select throws_ok($$ select tests.facts(1, 'aal1') $$, '42501', null, 'nor the principal without the second factor');

select tests.run(1, 'select public.admin_quote_brokered_load(tests.val(''bl''), 1200000, 1080000)');
select tests.run(6, 'select public.approve_brokered_quote(tests.val(''bl''), 1200000)');
select is((select tolls_cents from public.load_private_details where load_id = tests.val('bl')), 90000::bigint,
  'the quote does not touch the estimate of the client');
select tests.keep('offer', 7, 'select public.make_offer(tests.val(''bl''), 1080000, null, tests.cid(130))');
select tests.keep('offer10', 10, 'select public.make_offer(tests.val(''bl''), 1080000, null, tests.cid(131))');
-- Everything a carrier can select of the load while it offers.
select is(tests.run(n, 'select count(*) from public.loads l where l.id = tests.val(''bl'') and l.unit_type = ''dry_van'''), '1',
  label || ' sees the load') from (values (7, 'the Gerente who offers'), (10, 'the other one')) x (n, label);
select is(tests.run(n, 'select strpos(string_agg(to_jsonb(l)::text, ''''), ''N2 '') from public.loads l where l.id = tests.val(''bl'')
  and to_jsonb(l)::text ~ ''SECRETO|REQUISITO|COBERTURA|77700000'''), null, label || ' reads none of the private text')
from (values (7, 'the Gerente who offers'), (10, 'the other one')) x (n, label);

-- A shared link of the load is public.
select ok((select public.share_link_public_load(l)::text from public.loads l where l.id = tests.val('bl'))
  !~ 'SECRETO|REQUISITO|COBERTURA|77700000|90000', 'nor does the public link of the load carry it');

-- ---------------------------------------------------------------------------
-- Contracted
-- ---------------------------------------------------------------------------
select tests.keep('trip', 1, 'select public.accept_offer(tests.val(''offer''))');
select tests.run(7, 'select public.assign_trip(tests.val(''trip''), tests.cid(130), tests.cid(120))');

create function tests.trip_text(p_n integer)
returns text
language sql
as $$ select tests.run(p_n, 'select coalesce(requirements_text, ''-'') || ''|'' || coalesce(manager_notes, ''-'')
  from public.trip_load_details(tests.val(''trip''))') $$;
grant execute on function tests.trip_text(integer) to authenticated;

select is(tests.trip_text(7), 'REQUISITO-N2 botas y casco|SECRETO-N2 rampa 3', 'the Gerente of the contracted company reads the notes');
select is(tests.trip_text(11), 'REQUISITO-N2 botas y casco|-', 'the coordinator reads the requirements, not the notes');
select is(tests.trip_text(12), 'REQUISITO-N2 botas y casco|-', 'nor does the operator read the notes');
select is(tests.trip_text(n), null, label || ' reads nothing there')
from (values (16, 'the coordinator of another unit'), (10, 'the Gerente who lost'), (6, 'the client'), (9, 'another client'),
             (8, 'the admin'), (3, 'an employee of Logística')) x (n, label);
-- The links of the trip: the public one of the client and the one of the operator.
create table tests.links (name text, token text);
grant select, insert on tests.links to authenticated, anon;
insert into tests.links select 'trip', tests.run(6, 'select token from public.create_share_link(''trip_tracking_public'', null, tests.val(''trip''))');
insert into tests.links select 'operator', tests.run(7, 'select token from public.create_trip_operator_link(tests.val(''trip''))');
select ok(tests.run_anon('select public.public_shared_trip((select token from tests.links where name = ''trip''))::text')
  !~ 'SECRETO|REQUISITO|COBERTURA|77700000', 'the public link of the trip carries none of it');
select ok(tests.run(12, 'select public.open_trip_operator_link((select token from tests.links where name = ''operator''))::text')
  !~ 'SECRETO|COBERTURA|77700000', 'nor the link of the operator the notes');
select throws_ok($$ select tests.run_anon('select count(*) from public.trip_load_details(tests.val(''trip''))') $$, '42501', null, 'nor anon');
select is(tests.client_text(14), '-|REQUISITO-N2 botas y casco|-|-|-',
  'the employee of the client who sees trips gets the requirements and nothing else');
select is((select count(*)::int from public.notifications n where n.data::text ~ 'SECRETO|REQUISITO|COBERTURA|77700000'), 0,
  'no notice carries any of it');
select is(tests.run(1, 'select count(*) from public.logistics_employee_activity(tests.id(2)) a
  where a.before_data::text || a.after_data::text ~ ''SECRETO|COBERTURA|77700000'''), '0', 'nor the history of the team');

-- ---------------------------------------------------------------------------
-- The coverage before the departure
-- ---------------------------------------------------------------------------
create function tests.leave()
returns text
language plpgsql
as $$
begin
  perform tests.run(12, 'select public.record_trip_event(tests.val(''trip''), ''departed'', now(), 25.68, -100.31,
    p_client_event_id => gen_random_uuid())');
  -- Undone, so that every try starts from the same trip.
  raise exception 'left';
exception
  when others then
    return sqlerrm;
end;
$$;
create function tests.confirm(p_n integer, p_document uuid, p_aal text default 'aal2')
returns text
language sql
as $$ select tests.run(p_n, format('select ''ok'' from public.confirm_trip_coverage(tests.val(''trip''), %L)', p_document), p_aal) $$;
grant execute on function tests.confirm(integer, uuid, text) to authenticated;

select ok((select coverage_confirmation_required from public.trips where id = tests.val('trip')), 'the trip of a brokered load needs the confirmation');
select is(tests.leave(), 'trip documents are missing: cargo_insurance', 'without a policy it does not leave (I1)');
select throws_ok($$ select tests.confirm(1, null) $$, '55000', null, 'and there is nothing to confirm');

insert into public.trip_documents (id, trip_id, kind, storage_path, file_name, uploaded_by, created_at)
values (tests.cid(201), tests.val('trip'), 'cargo_insurance', tests.val('trip') || '/' || tests.cid(201) || '.pdf', 'poliza.pdf', tests.id(6), now() - interval '1 minute');
select is(tests.leave(), 'trip documents are missing: cargo_insurance, cargo_insurance_confirmation',
  'with it, the departure still waits for Logística');
select is(
  (select array_agg(user_id order by user_id) from public.notifications
   where type = 'coverage_confirmation_pending' and user_id::text like 'a1330000%'),
  array[tests.id(1), tests.id(2)], 'the principal and whoever holds trips.coverage are told, once');
select is((select data - array['tripId', 'brokered', 'loadId'] ?| array['originCity', 'destinationCity'] from public.notifications
  where type = 'coverage_confirmation_pending' and user_id = tests.id(2)), true, 'with the route');
select results_eq(
  $$ select responsible, required, done_at is null from public.trip_checklist(tests.val('trip')) where code = 'cargo_insurance_confirmation' $$,
  $$ values ('logistics', true, true) $$, 'the checklist shows it, pending');

select is(tests.run(2, 'select declared_value_cents || ''|'' || insurance_requirements || ''|'' || document_source || ''|'' || can_confirm
  from public.logistics_trip_coverage(tests.val(''trip''))'), '77700000|COBERTURA-N2 robo total|trip|true', 'who confirms reads what it takes');
select is(tests.run(3, 'select can_confirm::text from public.logistics_trip_coverage(tests.val(''trip''))'), 'false',
  'who only sees trips reads it and does not confirm');
select ok(tests.run(2, 'select to_jsonb(c)::text from public.logistics_trip_coverage(tests.val(''trip'')) c') !~ 'SECRETO',
  'the notes for the manager are not there');
select throws_ok(format('select tests.run(%s, ''select count(*) from public.logistics_trip_coverage(tests.val(''''trip''''))'')', n), '42501', null,
  label || ' does not read the coverage')
from (values (4, 'an employee without trips.view'), (6, 'the client'), (7, 'the Gerente'), (8, 'the admin'), (12, 'the operator')) x (n, label);
select throws_ok(format('select tests.confirm(%s, tests.cid(201))', n), '42501', null, label || ' does not confirm it')
from (values (3, 'an employee without trips.coverage'), (4, 'one with loads.view'), (6, 'the client'), (7, 'the Gerente'),
             (8, 'the admin'), (11, 'the coordinator'), (12, 'the operator')) x (n, label);
select throws_ok($$ select tests.confirm(2, tests.cid(201), 'aal1') $$, '42501', null, 'nor without the second factor');

insert into public.trip_documents (id, trip_id, kind, storage_path, file_name, uploaded_by)
values (tests.cid(202), tests.val('trip'), 'cargo_insurance', tests.val('trip') || '/' || tests.cid(202) || '.pdf', 'poliza2.pdf', tests.id(6));
select throws_ok($$ select tests.confirm(2, tests.cid(201)) $$, '55000', null, 'a policy replaced on the way is not the one confirmed');
select is(tests.confirm(2, tests.cid(202)), 'ok', 'the employee with trips.coverage confirms the one in force');
select results_eq(
  $$ select confirmed_by, trip_document_id, declared_value_cents from public.trip_coverage_confirmations where trip_id = tests.val('trip') $$,
  $$ values (tests.id(2), tests.cid(202), 77700000::bigint) $$, 'who, which policy and the value are kept');
select is((select count(*)::int from public.audit_log where table_name = 'trip_coverage_confirmations' and actor_id = tests.id(2)), 1, 'and audited');
select is(tests.run(7, 'select (confirmation_required and confirmed_at is not null)::text from public.trip_cargo_insurance(tests.val(''trip''))'),
  'true', 'the carrier sees that it is confirmed');
select is(tests.leave(), 'left', 'the insurance no longer stops the departure');

-- Another policy after it: the confirmation was of the one before.
insert into public.trip_documents (id, trip_id, kind, storage_path, file_name, uploaded_by, created_at)
values (tests.cid(203), tests.val('trip'), 'cargo_insurance', tests.val('trip') || '/' || tests.cid(203) || '.pdf', 'poliza3.pdf', tests.id(6),
  now() + interval '1 microsecond');
select is(public.trip_coverage_confirmed_at(tests.val('trip'), now() + interval '1 second'), null, 'a newer policy of the trip has to be confirmed again');
select isnt(public.trip_coverage_confirmed_at(tests.val('trip'), now())::text, null, 'what happened before that upload keeps its confirmation');

-- ---------------------------------------------------------------------------
-- The annual policy
-- ---------------------------------------------------------------------------
delete from public.trip_coverage_confirmations where trip_id = tests.val('trip');
alter table public.trip_documents disable trigger user;
delete from public.trip_documents where trip_id = tests.val('trip') and kind = 'cargo_insurance';
alter table public.trip_documents enable trigger user;
insert into public.documents (id, company_id, requirement_id, owner_type, owner_id, storage_path, status, expires_at, reviewed_at)
select d.id, c.id, r.id, 'company', c.id, c.id || '/company/' || c.id || '/' || d.id || '.pdf', 'approved', now() + interval '200 days', now()
from (values (tests.cid(301), tests.cid(6)), (tests.cid(302), tests.cid(9))) d (id, company)
join public.companies c on c.id = d.company
join public.document_requirements r on r.code = 'cargo_insurance_policy';
insert into storage.objects (bucket_id, name, metadata)
select 'documents', storage_path, '{"size": 1}' from public.documents where id in (tests.cid(301), tests.cid(302));

select is(tests.run(2, 'select count(*) from storage.objects where bucket_id = ''documents'''), '0', 'no file of a company is open to who confirms');
select ok(tests.run(2, 'select public.logistics_document_file(tests.cid(301))') is not null, 'the policy that covers a trip to confirm opens');
select is(tests.run(2, 'select count(*) from storage.objects where bucket_id = ''documents'''), '1', 'that file, after the audited opening');
select throws_ok($$ select tests.run(2, 'select public.logistics_document_file(tests.cid(302))') $$, '42501', null, 'not the one of a client without such a trip');
select throws_ok($$ select tests.run(2, format('select public.logistics_document_file(%L)',
  (select d.id from public.documents d where d.owner_type = 'operator' and d.company_id = tests.cid(7) limit 1))) $$, '42501', null, 'nor any other document');
select throws_ok($$ select tests.run(3, 'select public.logistics_document_file(tests.cid(301))') $$, '42501', null, 'nor without trips.coverage');

select is(tests.confirm(1, tests.cid(301)), 'ok', 'the principal confirms the annual policy');
select isnt((select public.trip_coverage_confirmed_at(tests.val('trip'))), null, 'and it holds');
update public.documents set archived_at = now() where id = tests.cid(301);
select is((select public.trip_coverage_confirmed_at(tests.val('trip'))), null, 'until that policy is replaced');
update public.documents set archived_at = null where id = tests.cid(301);

-- The switch of the catalog (I1) turns both off.
update public.trip_document_requirements set blocks_departure = false where kind = 'cargo_insurance';
delete from public.trip_coverage_confirmations where trip_id = tests.val('trip');
select is(tests.leave(), 'left', 'with the catalog not blocking, neither does the confirmation');
select is(tests.run(7, 'select confirmation_required::text from public.trip_cargo_insurance(tests.val(''trip''))'), 'false', 'the cards do not ask for it');
select is((select count(*)::int from public.trip_checklist(tests.val('trip')) where code = 'cargo_insurance_confirmation'), 0, 'nor the checklist');
select throws_ok($$ select tests.confirm(1, tests.cid(301)) $$, '55000', null, 'nor is there anything to confirm');
update public.trip_document_requirements set blocks_departure = true where kind = 'cargo_insurance';

-- A trip under way, or from before N2, is not asked.
update public.trips set status = 'in_transit', started_at = now() where id = tests.val('trip');
select throws_ok($$ select tests.confirm(1, tests.cid(301)) $$, '55000', null, 'nothing to confirm once it left');
select throws_ok($$ select tests.run(2, 'select public.logistics_document_file(tests.cid(301))') $$, '42501', null, 'and the annual policy closes again');
update public.trips set status = 'assigned', started_at = null, coverage_confirmation_required = false where id = tests.val('trip');
select ok(tests.leave() !~ 'cargo_insurance_confirmation', 'a trip from before N2 leaves as it did');

-- Cancelled: no longer the contracted company.
update public.trips set status = 'cancelled', cancelled_at = now(), cancellation_reason = 'Prueba', cancellation_reason_code = 'other',
  cancelled_by_side = 'admin' where id = tests.val('trip');
select is(tests.trip_text(n), null, label || ' of a cancelled trip reads nothing')
from (values (7, 'the Gerente'), (11, 'the coordinator'), (12, 'the operator')) x (n, label);

select * from finish();
rollback;
