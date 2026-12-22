-- N2 · The client's new load: what JP asked for the form, and who reads each
-- part of it (docs/decisiones.md, "Respuestas de JP del 2026-12-21").
--
--   * loads: the unit the client asks for (truck, body, length, trailers and
--     axles, on N1's catalog) and how long loading and unloading take. The
--     carriers read them, as the rest of the load.
--   * load_private_details: what not everyone who reads a load may read. The
--     table is closed to every API role: a carrier reads `loads` directly
--     (loads_select), so none of this can be a column there. Each reader has
--     its RPC:
--       - the client (loads.view): client_loads(), everything it wrote;
--       - Logística (loads.view): logistics_load_facts(), everything;
--       - Logística (trips.view): logistics_trip_coverage(), what it takes to
--         check the insurance (not the notes for the manager);
--       - the contracted carrier: trip_load_details(). The written
--         requirements, for the manager, the coordinators of the unit and the
--         operator; the notes for the manager, ONLY for the manager.
--     Nothing here goes in a notice, an email or a shared link.
--   * The price is optional in a draft, as it was when sending (I6). The tolls
--     are part of that price, itemized: they are never added to it.
--   * Insurance (I1): the policy already stops the departure. For the trips of
--     brokered loads contracted from here on, Logística also has to confirm
--     that the policy covers the cargo. Same gate (record_trip_event), same
--     switch in the catalog (blocks_departure), same checklist. Trips under
--     way are not asked.

-- ---------------------------------------------------------------------------
-- 1. loads
-- ---------------------------------------------------------------------------
alter table public.loads
  add column truck_type public.truck_type,
  add column body_type public.unit_type
    constraint loads_body_type_is_body check (body_type not in ('torton', 'rabon', 'pickup_3_5t')),
  add column body_length_ft smallint
    constraint loads_body_length_ft_range check (body_length_ft between 6 and 60),
  add column double_trailer boolean,
  add column axle_configuration text references public.axle_configurations (code),
  add column loading_minutes integer
    constraint loads_loading_minutes_range check (loading_minutes between 1 and 4320),
  add column unloading_minutes integer
    constraint loads_unloading_minutes_range check (unloading_minutes between 1 and 4320),
  add constraint loads_double_trailer_is_fifth_wheel check (double_trailer is not true or truck_type = 'fifth_wheel');

comment on column public.loads.truck_type is 'Truck the client asks for (N2). Null in the loads from before N2; unit_type is then all there is.';
comment on column public.loads.body_type is 'Body the client asks for (N2).';
comment on column public.loads.body_length_ft is 'Length of the body in feet; of each trailer when there are two (N2).';
comment on column public.loads.double_trailer is 'The client asks for two trailers ("full") (N2).';
comment on column public.loads.axle_configuration is 'Configuration the client asks for (axle_configurations). Null = the client leaves it to Logística (N2).';
comment on column public.loads.loading_minutes is 'Approximate loading time, as the client estimates it (N2).';
comment on column public.loads.unloading_minutes is 'Approximate unloading time, as the client estimates it (N2).';
comment on column public.loads.unit_type is 'What a unit is matched with (vehicles.unit_type). Derived from truck_type and body_type when the load has them (N2).';
comment on column public.loads.notes is 'Notes of the loads published before N2, which the carriers already read. New loads write load_private_details.manager_notes.';

-- A draft may have no price (0), as a brokered load that waits for its quote.
-- What is published still has one.
alter table public.loads drop constraint loads_proposed_price_range;
alter table public.loads add constraint loads_proposed_price_range check (
  proposed_price_cents <= 10000000000
  and (proposed_price_cents > 0
       or (proposed_price_cents = 0 and published_at is null and (brokered or status in ('draft', 'cancelled'))))
);

-- ---------------------------------------------------------------------------
-- 2. load_private_details
-- ---------------------------------------------------------------------------
create table public.load_private_details (
  load_id uuid primary key references public.loads (id) on delete cascade,
  requirements_text text
    constraint load_private_details_requirements_length check (char_length(requirements_text) between 1 and 1000),
  manager_notes text
    constraint load_private_details_manager_notes_length check (char_length(manager_notes) between 1 and 1000),
  tolls_cents bigint
    constraint load_private_details_tolls_range check (tolls_cents between 1 and 10000000000),
  declared_value_cents bigint
    constraint load_private_details_declared_value_range check (declared_value_cents between 1 and 100000000000),
  insurance_requirements text
    constraint load_private_details_insurance_length check (char_length(insurance_requirements) between 1 and 1000),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

comment on table public.load_private_details is
  'What the client writes in a load that not every reader of the load may see (N2). No API role reads it: '
  'client_loads, logistics_load_facts, logistics_trip_coverage and trip_load_details each return their part.';
comment on column public.load_private_details.requirements_text is 'Written requirements: Logística and, once contracted, the manager, the coordinators and the operator.';
comment on column public.load_private_details.manager_notes is 'Notes for the manager of the carrier: Logística and the manager of the contracted company. Nobody else but the client.';
comment on column public.load_private_details.tolls_cents is 'Tolls the client estimates, before IVA, INCLUDED in its price: never added to it.';
comment on column public.load_private_details.declared_value_cents is 'Declared value of the cargo, for the insurance.';

revoke all on table public.load_private_details from public, anon, authenticated;
alter table public.load_private_details enable row level security;

create trigger load_private_details_set_updated_at
before update on public.load_private_details
for each row execute function public.set_updated_at();

-- The notes of the loads no carrier has read yet: from here on they are what
-- the field now says. A published load keeps its own, already read. No user
-- trigger: nothing a person did.
insert into public.load_private_details (load_id, manager_notes)
select l.id, btrim(l.notes) from public.loads l where l.published_at is null and btrim(l.notes) <> '';
alter table public.loads disable trigger user;
update public.loads set notes = null where published_at is null and notes is not null;
alter table public.loads enable trigger user;

-- ---------------------------------------------------------------------------
-- 3. Reading the payload of the form
-- ---------------------------------------------------------------------------
-- Integer cents of a payload, null when absent; fractions are refused, not rounded.
create function public.payload_cents(p_payload jsonb, p_key text)
returns bigint
language plpgsql
immutable
set search_path = ''
as $$
declare
  v_value jsonb := p_payload -> p_key;
begin
  if v_value is null or jsonb_typeof(v_value) = 'null' then
    return null;
  end if;
  if jsonb_typeof(v_value) <> 'number' or (v_value::text)::numeric <> trunc((v_value::text)::numeric)
     or abs((v_value::text)::numeric) > 1000000000000 then
    raise exception 'invalid load: % must be integer cents', p_key using errcode = '22023';
  end if;
  return (v_value::text)::numeric::bigint;
end;
$$;

revoke all on function public.payload_cents(jsonb, text) from public, anon, authenticated, service_role;

create or replace function pg_temp.patch_function(p_function regprocedure, p_from text, p_to text, p_times integer)
returns void
language plpgsql
as $$
declare
  v_def text := pg_get_functiondef(p_function);
  v_times integer := (length(v_def) - length(replace(v_def, p_from, ''))) / length(p_from);
begin
  if v_times <> p_times then
    raise exception '% has % times "%", expected %', p_function, v_times, p_from, p_times;
  end if;
  execute replace(v_def, p_from, p_to);
end;
$$;

-- The usual empty weight of a unit, the one the form uses: mirror of
-- typicalTareKg in packages/shared/src/roads/truck.ts (load-unit.test.ts compares them).
create function public.typical_load_tare_kg(
  p_truck public.truck_type, p_body public.unit_type, p_truck_axles integer, p_trailers integer)
returns integer
language sql
immutable
set search_path = ''
as $$
  select case
    when p_truck = 'fifth_wheel' then
      case p_body::text
        when 'dry_van' then 16000
        when 'refrigerated' then 18000
        when 'flatbed' then 15500
        when 'lowboy' then 19000
        when 'hopper' then 16500
        when 'tanker' then 16500
        when 'container_chassis' then 17500
        when 'cage' then 16500
        when 'stake_bed' then 16000
        else 19000
      end + case when p_trailers > 1 then 9000 else 0 end
    else
      case
        when p_truck = 'pickup_3_5t' then 3500
        when p_truck = 'rabon' then 8000
        when p_truck = 'torton' then 11000
        when p_truck_axles = 2 then 8000
        else 11000
      end + p_trailers * 9000
  end;
$$;

revoke all on function public.typical_load_tare_kg(public.truck_type, public.unit_type, integer, integer)
  from public, anon, authenticated, service_role;

-- The unit and the times, on the load. A payload without truckType is of a
-- form from before N2: it keeps saying only unitType.
create function public.apply_load_unit(p_load public.loads, p_payload jsonb)
returns public.loads
language plpgsql
stable
set search_path = ''
as $$
declare
  v_configuration public.axle_configurations;
begin
  p_load.truck_type := (p_payload ->> 'truckType')::public.truck_type;
  p_load.body_type := (p_payload ->> 'bodyType')::public.unit_type;
  p_load.body_length_ft := (p_payload ->> 'bodyLengthFt')::smallint;
  p_load.double_trailer := (p_payload ->> 'doubleTrailer')::boolean;
  p_load.axle_configuration := nullif(p_payload ->> 'axleConfiguration', '');
  p_load.loading_minutes := (p_payload ->> 'loadingMinutes')::integer;
  p_load.unloading_minutes := (p_payload ->> 'unloadingMinutes')::integer;

  if p_load.truck_type is null then
    if p_load.body_type is not null or p_load.body_length_ft is not null
       or p_load.double_trailer is not null or p_load.axle_configuration is not null then
      raise exception 'invalid load: the unit has no truck type' using errcode = '22023';
    end if;
    return p_load;
  end if;

  if p_load.body_type is null or p_load.body_length_ft is null then
    raise exception 'invalid load: the unit needs its body and its length' using errcode = '22023';
  end if;
  p_load.double_trailer := coalesce(p_load.double_trailer, false);
  if p_load.axle_configuration is not null then
    select * into v_configuration from public.axle_configurations a where a.code = p_load.axle_configuration;
    if not found
       or not (p_load.truck_type = any (v_configuration.truck_types))
       or v_configuration.double_trailer <> p_load.double_trailer then
      raise exception 'invalid load: the axles are not of that truck' using errcode = '22023';
    end if;
    -- Gross weight counts the empty unit too.
    if p_load.weight_kg
         + public.typical_load_tare_kg(p_load.truck_type, p_load.body_type, v_configuration.truck_axles,
             case when p_load.truck_type <> 'fifth_wheel' then (v_configuration.trailer_axles > 0)::integer
                  when p_load.double_trailer then 2 else 1 end)
       > v_configuration.max_gross_kg
         + (case when v_configuration.double_trailer
              then (v_configuration.truck_axles - 1) * 1500 + v_configuration.trailer_axles * 1000 else 0 end) then
      raise exception 'invalid load: the cargo is over the gross weight of those axles' using errcode = '22023';
    end if;
  end if;
  -- What a unit is matched with (matchingUnitType in packages/shared).
  p_load.unit_type := case
    when p_load.truck_type in ('torton', 'rabon', 'pickup_3_5t') then p_load.truck_type::text::public.unit_type
    else p_load.body_type
  end;
  return p_load;
end;
$$;

revoke all on function public.apply_load_unit(public.loads, jsonb) from public, anon, authenticated, service_role;

select pg_temp.patch_function(
  'public.apply_load_payload(public.loads, jsonb)',
  $f$p_load.notes := nullif(btrim(p_payload ->> 'notes'), '');$f$,
  $t$-- N2: the notes are for the manager of the carrier (save_load_private_details).
    -- A load published before keeps the ones its carriers already read.
    if p_load.published_at is null then
      p_load.notes := null;
    elsif p_payload ? 'notes' then
      p_load.notes := nullif(btrim(p_payload ->> 'notes'), '');
    end if;
    p_load := public.apply_load_unit(p_load, p_payload);$t$, 1);
-- A draft may go without a price: 0 until there is one (loads_proposed_price_range).
select pg_temp.patch_function(
  'public.apply_load_payload(public.loads, jsonb)',
  $f$if jsonb_typeof(v_price) is distinct from 'number' or$f$,
  $t$if v_price is null or jsonb_typeof(v_price) = 'null' then
      v_price := '0'::jsonb;
    end if;
    if jsonb_typeof(v_price) is distinct from 'number' or$t$, 1);

-- The tolls are part of the price, so they are always under it.
create function public.assert_tolls_in_price(p_tolls_cents bigint, p_price_cents bigint)
returns void
language plpgsql
immutable
set search_path = ''
as $$
begin
  if p_tolls_cents is not null and p_price_cents > 0 and p_tolls_cents >= p_price_cents then
    raise exception 'invalid load: the tolls are part of the price and must be under it' using errcode = '22023';
  end if;
end;
$$;

revoke all on function public.assert_tolls_in_price(bigint, bigint) from public, anon, authenticated, service_role;

-- Writes the private part of a load the caller was already authorized to
-- write. `notes` is how a form from before N2 names the notes for the manager,
-- except on a load already published: there it is still the public field.
create function public.save_load_private_details(p_load_id uuid, p_payload jsonb, p_price_cents bigint)
returns void
language plpgsql
set search_path = ''
as $$
declare
  v_tolls bigint := public.payload_cents(p_payload, 'tollsCents');
  v_constraint text;
begin
  perform public.assert_tolls_in_price(v_tolls, p_price_cents);
  begin
    insert into public.load_private_details as d
      (load_id, requirements_text, manager_notes, tolls_cents, declared_value_cents, insurance_requirements)
    values (
      p_load_id,
      nullif(btrim(p_payload ->> 'requirementsText'), ''),
      nullif(btrim(coalesce(p_payload ->> 'managerNotes',
        case when (select l.published_at from public.loads l where l.id = p_load_id) is null
          then p_payload ->> 'notes' end)), ''),
      v_tolls,
      public.payload_cents(p_payload, 'declaredValueCents'),
      nullif(btrim(p_payload ->> 'insuranceRequirements'), '')
    )
    on conflict (load_id) do update
    set requirements_text = excluded.requirements_text,
        manager_notes = excluded.manager_notes,
        tolls_cents = excluded.tolls_cents,
        declared_value_cents = excluded.declared_value_cents,
        insurance_requirements = excluded.insurance_requirements;
  exception
    when check_violation then
      get stacked diagnostics v_constraint = constraint_name;
      raise exception 'invalid load: % violated', v_constraint using errcode = '22023';
  end;
end;
$$;

revoke all on function public.save_load_private_details(uuid, jsonb, bigint) from public, anon, authenticated, service_role;

-- The RPCs of the form keep their bodies: they only learn the new columns.
do $$
declare
  v_fn regprocedure;
begin
  foreach v_fn in array array['public.create_load(jsonb)', 'public.request_brokered_load(jsonb,bigint)']::regprocedure[] loop
    perform pg_temp.patch_function(v_fn, 'special_requirements, proposed_price_cents, notes,',
      'special_requirements, proposed_price_cents, notes,
      truck_type, body_type, body_length_ft, double_trailer, axle_configuration, loading_minutes, unloading_minutes,', 1);
    perform pg_temp.patch_function(v_fn, 'v_load.notes,',
      'v_load.notes,
      v_load.truck_type, v_load.body_type, v_load.body_length_ft, v_load.double_trailer, v_load.axle_configuration,
      v_load.loading_minutes, v_load.unloading_minutes,', 1);
  end loop;
end;
$$;
select pg_temp.patch_function('public.create_load(jsonb)', 'return v_load.id;',
  'perform public.save_load_private_details(v_load.id, p_load, v_load.proposed_price_cents);
  return v_load.id;', 1);
select pg_temp.patch_function('public.request_brokered_load(jsonb,bigint)',
  'insert into public.load_client_prices',
  'perform public.save_load_private_details(v_load.id, p_load, p_target_price_cents);
  insert into public.load_client_prices', 1);
select pg_temp.patch_function('public.update_load(uuid,jsonb)', 'notes = v_load.notes',
  'notes = v_load.notes,
        truck_type = v_load.truck_type,
        body_type = v_load.body_type,
        body_length_ft = v_load.body_length_ft,
        double_trailer = v_load.double_trailer,
        axle_configuration = v_load.axle_configuration,
        loading_minutes = v_load.loading_minutes,
        unloading_minutes = v_load.unloading_minutes', 1);
select pg_temp.patch_function('public.update_load(uuid,jsonb)', 'where id = v_load.id;',
  'where id = v_load.id;
    perform public.save_load_private_details(v_load.id, p_load, v_load.proposed_price_cents);', 1);
select pg_temp.patch_function('public.request_brokered_draft(uuid,bigint)',
  'update public.loads set brokered = true',
  'perform public.assert_tolls_in_price(
    (select d.tolls_cents from public.load_private_details d where d.load_id = v_load.id), p_target_price_cents);

  update public.loads set brokered = true', 1);

-- ---------------------------------------------------------------------------
-- 4. Who reads it
-- ---------------------------------------------------------------------------
-- The client. An employee who only sees trips gets the written requirements
-- (they are part of the trip) and nothing about value, tolls or the notes.
drop function public.client_loads();
create function public.client_loads()
returns table (
  id uuid, shipper_company_id uuid, status public.load_status,
  origin_address text, origin_city text, origin_state text, origin_place_id text,
  origin_lat double precision, origin_lng double precision,
  destination_address text, destination_city text, destination_state text, destination_place_id text,
  destination_lat double precision, destination_lng double precision,
  pickup_window_start timestamptz, pickup_window_end timestamptz,
  delivery_window_start timestamptz, delivery_window_end timestamptz,
  cargo_type public.cargo_type, description text, weight_kg numeric, volume_m3 numeric,
  unit_type public.unit_type, special_requirements public.special_requirement[],
  proposed_price_cents bigint, notes text, accepted_offer_id uuid, carrier_company_id uuid,
  agreed_price_cents bigint, contracted_at timestamptz, published_at timestamptz,
  cancelled_at timestamptz, cancellation_reason text, created_by uuid,
  created_at timestamptz, updated_at timestamptz, archived_at timestamptz,
  brokered boolean, brokered_status public.brokered_quote_status, target_price_cents bigint,
  quoted_at timestamptz, trip_status public.trip_status,
  truck_type public.truck_type, body_type public.unit_type, body_length_ft smallint, double_trailer boolean,
  axle_configuration text, loading_minutes integer, unloading_minutes integer,
  requirements_text text, manager_notes text, tolls_cents bigint, declared_value_cents bigint,
  insurance_requirements text
)
language sql
stable
security definer
set search_path = ''
as $$
  select
    l.id, l.shipper_company_id, l.status,
    l.origin_address, l.origin_city, l.origin_state, l.origin_place_id, l.origin_lat, l.origin_lng,
    l.destination_address, l.destination_city, l.destination_state, l.destination_place_id,
    l.destination_lat, l.destination_lng,
    l.pickup_window_start, l.pickup_window_end, l.delivery_window_start, l.delivery_window_end,
    l.cargo_type, l.description, l.weight_kg, l.volume_m3, l.unit_type, l.special_requirements,
    case
      when (select public.auth_client_company_id('loads.view', 'payments.view')) is null then null
      when l.brokered then p.client_price_cents
      -- 0 is a draft without a price (N2).
      else nullif(l.proposed_price_cents, 0)
    end,
    l.notes, l.accepted_offer_id, l.carrier_company_id,
    case
      when (select public.auth_client_company_id('loads.view', 'payments.view')) is null then null
      when not l.brokered then l.agreed_price_cents
      when l.agreed_price_cents is not null then p.client_price_cents
    end,
    l.contracted_at, l.published_at, l.cancelled_at, l.cancellation_reason,
    l.created_by, l.created_at, l.updated_at, l.archived_at,
    l.brokered, p.status,
    case when (select public.auth_client_company_id('loads.view', 'payments.view')) is not null
      then p.target_price_cents end,
    p.quoted_at, t.status,
    l.truck_type, l.body_type, l.body_length_ft, l.double_trailer, l.axle_configuration,
    l.loading_minutes, l.unloading_minutes,
    d.requirements_text, v.manager_notes, v.tolls_cents, v.declared_value_cents, v.insurance_requirements
  from public.loads l
  left join public.load_client_prices p on p.load_id = l.id
  left join public.trips t on t.load_id = l.id
  left join public.load_private_details d on d.load_id = l.id
  left join public.load_private_details v
    on v.load_id = l.id and l.shipper_company_id = (select public.auth_client_company_id('loads.view'))
  where l.shipper_company_id = (select public.auth_client_company_id('loads.view'))
     or (t.id is not null and l.shipper_company_id = (select public.auth_client_company_id('trips.view')));
$$;

revoke all on function public.client_loads() from public, anon;
grant execute on function public.client_loads() to authenticated, service_role;

-- Logística, from Cargas.
drop function public.logistics_load_facts(uuid);
create function public.logistics_load_facts(p_load_id uuid)
returns table (
  id uuid, origin_address text, origin_city text, origin_state text,
  destination_address text, destination_city text, destination_state text,
  pickup_window_start timestamptz, pickup_window_end timestamptz,
  delivery_window_start timestamptz, delivery_window_end timestamptz,
  cargo_type public.cargo_type, description text, weight_kg numeric, volume_m3 numeric,
  unit_type public.unit_type, special_requirements public.special_requirement[], notes text,
  cancellation_reason text,
  trip_id uuid, trip_status public.trip_status, trip_carrier_name text,
  trip_estimated_unload_end_at timestamptz, trip_delivered_at timestamptz,
  truck_type public.truck_type, body_type public.unit_type, body_length_ft smallint, double_trailer boolean,
  axle_configuration text, loading_minutes integer, unloading_minutes integer,
  requirements_text text, manager_notes text, tolls_cents bigint, declared_value_cents bigint,
  insurance_requirements text
)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
begin
  if (select auth.uid()) is null then
    raise exception 'not authenticated' using errcode = '42501';
  end if;
  if not (public.is_logistics() or public.has_logistics_permission('loads.view')) then
    raise exception 'only Logística reads the loads' using errcode = '42501';
  end if;
  return query
  select l.id, l.origin_address, l.origin_city, l.origin_state,
         l.destination_address, l.destination_city, l.destination_state,
         l.pickup_window_start, l.pickup_window_end, l.delivery_window_start, l.delivery_window_end,
         l.cargo_type, l.description, l.weight_kg, l.volume_m3, l.unit_type, l.special_requirements, l.notes,
         l.cancellation_reason,
         t.id, t.status, tc.legal_name, t.estimated_unload_end_at, t.delivered_at,
         l.truck_type, l.body_type, l.body_length_ft, l.double_trailer, l.axle_configuration,
         l.loading_minutes, l.unloading_minutes,
         d.requirements_text, d.manager_notes, d.tolls_cents, d.declared_value_cents, d.insurance_requirements
  from public.loads l
  left join public.load_private_details d on d.load_id = l.id
  left join public.trips t on t.load_id = l.id
  left join public.companies tc on tc.id = t.carrier_company_id
  where l.id = p_load_id and l.brokered and l.archived_at is null;
end;
$$;

revoke all on function public.logistics_load_facts(uuid) from public, anon;
grant execute on function public.logistics_load_facts(uuid) to authenticated, service_role;

-- The contracted carrier. auth_fleet_company_id() is the company of a manager
-- and of nobody else: a coordinator, an operator or another company gets null
-- there. A cancelled trip is no longer contracted, so it answers nothing.
create function public.trip_load_details(p_trip_id uuid)
returns table (requirements_text text, manager_notes text)
language sql
stable
security definer
set search_path = ''
as $$
  select d.requirements_text,
         case when t.carrier_company_id = public.auth_fleet_company_id() then d.manager_notes end
  from public.trips t
  join public.load_private_details d on d.load_id = t.load_id
  where t.id = p_trip_id
    and t.status <> 'cancelled'
    and (
      t.carrier_company_id = public.auth_fleet_company_id()
      or t.business_unit_id = any (public.auth_business_unit_ids())
      or (t.operator_id is not null and t.operator_id = public.auth_operator_id())
    );
$$;

comment on function public.trip_load_details(uuid) is
  'What the client wrote for the contracted carrier (N2): the requirements for its staff and the operator, the notes only for its manager.';

revoke all on function public.trip_load_details(uuid) from public, anon;
grant execute on function public.trip_load_details(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- 5. Logística confirms the coverage before the departure
-- ---------------------------------------------------------------------------
insert into public.logistics_permission_keys (perm, tab, description) values
  ('trips.coverage', 'trips', 'Confirm that the cargo insurance covers a trip before it leaves');

alter table public.trips add column coverage_confirmation_required boolean not null default false;
comment on column public.trips.coverage_confirmation_required is
  'Logística must confirm the cargo insurance before this trip leaves (N2). Set when a brokered load is contracted; false for the trips from before.';

create table public.trip_coverage_confirmations (
  id uuid primary key default gen_random_uuid(),
  trip_id uuid not null unique references public.trips (id) on delete cascade,
  -- The policy that was checked: of the trip, or the annual one of the client.
  trip_document_id uuid references public.trip_documents (id) on delete cascade,
  company_document_id uuid references public.documents (id) on delete cascade,
  -- What the client had declared when it was checked.
  declared_value_cents bigint,
  confirmed_by uuid references auth.users (id) on delete set null,
  confirmed_at timestamptz not null default now(),
  constraint trip_coverage_confirmations_one_document check (num_nonnulls(trip_document_id, company_document_id) = 1)
);

comment on table public.trip_coverage_confirmations is
  'The policy Logística checked for a trip (N2). It holds while that policy still covers the trip. '
  'Written by confirm_trip_coverage; read through trip_cargo_insurance, trip_checklist and logistics_trip_coverage.';

create index trip_coverage_confirmations_trip_document_idx on public.trip_coverage_confirmations (trip_document_id);
create index trip_coverage_confirmations_company_document_idx on public.trip_coverage_confirmations (company_document_id);
create index trip_coverage_confirmations_confirmed_by_idx on public.trip_coverage_confirmations (confirmed_by);

revoke all on table public.trip_coverage_confirmations from public, anon, authenticated;
alter table public.trip_coverage_confirmations enable row level security;

create trigger trip_coverage_confirmations_audit_admin
after insert or update or delete on public.trip_coverage_confirmations
for each row execute function public.audit_admin_action();

-- Whether a trip leaves only with the confirmation: one contracted from here
-- on, while the catalog makes the policy block the departure (I1). Everything
-- about the confirmation asks this, so no screen or notice asks for what the
-- departure does not.
create function public.trip_coverage_required(p_trip_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.trips t
    join public.trip_document_requirements r on r.kind = 'cargo_insurance' and r.blocks_departure
    where t.id = p_trip_id and t.coverage_confirmation_required
  );
$$;

revoke all on function public.trip_coverage_required(uuid) from public, anon, authenticated, service_role;

-- When the coverage was confirmed, or null: also null when the client uploaded
-- another policy for the trip after the confirmed one, and when the confirmed
-- annual policy no longer covers the trip (replaced, rejected or expired by
-- then), by the rule of annual_cargo_policy.
create function public.trip_coverage_confirmed_at(p_trip_id uuid, p_at timestamptz default null)
returns timestamptz
language sql
stable
security definer
set search_path = ''
as $$
  select c.confirmed_at
  from public.trip_coverage_confirmations c
  join public.trips t on t.id = c.trip_id
  join public.loads l on l.id = t.load_id
  left join public.trip_documents td on td.id = c.trip_document_id
  where c.trip_id = p_trip_id
    and not exists (
      select 1 from public.trip_documents x
      where x.trip_id = t.id and x.kind = 'cargo_insurance'
        and x.created_at > coalesce(td.created_at, '-infinity')
        and x.created_at <= coalesce(p_at, t.started_at, now())
    )
    and (
      c.trip_document_id is not null
      or exists (
        select 1 from public.documents d
        where d.id = c.company_document_id
          and d.archived_at is null
          and d.status in ('approved', 'expired')
          and d.expires_at > greatest(coalesce(p_at, t.started_at, now()), l.pickup_window_start)
      )
    );
$$;

revoke all on function public.trip_coverage_confirmed_at(uuid, timestamptz) from public, anon, authenticated, service_role;

-- Every trip of a brokered load contracted from here on.
select pg_temp.patch_function('public.create_trip_for_accepted_offer(uuid)',
  'carrier_company_id, business_unit_id)', 'carrier_company_id, business_unit_id, coverage_confirmation_required)', 1);
select pg_temp.patch_function('public.create_trip_for_accepted_offer(uuid)',
  'where n.id = v_offer.negotiation_id)', 'where n.id = v_offer.negotiation_id),
    public.load_brokered(v_offer.load_id)', 1);

-- The gate, next to the one of the policy (I1) and under the same switch. The
-- message names cargo_insurance first: an installed app that does not know the
-- confirmation still says what is missing.
select pg_temp.patch_function(
  'public.record_trip_event(uuid,public.trip_event_type,timestamptz,double precision,double precision,real,timestamptz,text,uuid,text)',
  '    -- D31-E1: the assigned route is confirmed before leaving.',
  '    -- N2: and Logística has confirmed that the policy covers the cargo.
    if public.trip_coverage_required(v_trip.id)
       and public.trip_coverage_confirmed_at(v_trip.id, p_occurred_at) is null then
      raise exception ''trip documents are missing: cargo_insurance, cargo_insurance_confirmation'' using errcode = ''55000'';
    end if;
    -- D31-E1: the assigned route is confirmed before leaving.', 1);

-- The state every side of the trip reads.
drop function public.trip_cargo_insurance(uuid);
create function public.trip_cargo_insurance(p_trip_id uuid)
returns table (
  required boolean,
  blocks_departure boolean,
  trip_policy_at timestamptz,
  annual_policy_expires_at timestamptz,
  annual_policy_approved_at timestamptz,
  confirmation_required boolean,
  confirmed_at timestamptz
)
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(r.is_required, false),
         coalesce(r.blocks_departure, false),
         (select min(d.created_at) from public.trip_documents d
          where d.trip_id = t.id and d.kind = 'cargo_insurance'),
         a.expires_at,
         a.approved_at,
         public.trip_coverage_required(t.id),
         public.trip_coverage_confirmed_at(t.id)
  from public.trips t
  left join public.trip_document_requirements r on r.kind = 'cargo_insurance'
  left join lateral public.annual_cargo_policy(t.id) a on true
  where t.id = p_trip_id
    and public.can_see_trip(t.id);
$$;

revoke all on function public.trip_cargo_insurance(uuid) from public, anon;
grant execute on function public.trip_cargo_insurance(uuid) to authenticated, service_role;

select pg_temp.patch_function('public.trip_checklist(uuid)',
  '    union all
    -- Evidence (B23)',
  '    union all
    -- N2: Logística confirms the coverage, right after the policy it checks.
    select ''cargo_insurance_confirmation'', r.stage::text, ''logistics'', true,
           public.trip_coverage_confirmed_at(t.id), 0, r.sort_order
    from public.trip_document_requirements r, trip
    join public.trips t on t.id = trip.id
    where r.kind = ''cargo_insurance'' and public.trip_coverage_required(t.id)
    union all
    -- Evidence (B23)', 1);

-- What Logística needs to check it: the declared value and the conditions of
-- the client, and the policy that covers the trip now.
create function public.logistics_trip_coverage(p_trip_id uuid)
returns table (
  confirmation_required boolean,
  confirmed_at timestamptz,
  confirmed_by_name text,
  -- The policy to confirm: the latest of the trip, else the annual one.
  document_id uuid,
  document_source text,
  document_date timestamptz,
  shipper_company_id uuid,
  declared_value_cents bigint,
  insurance_requirements text,
  requirements_text text,
  can_confirm boolean
)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
begin
  if not public.logistics_reads_trip(p_trip_id) then
    raise exception 'only Logística reads the coverage of a trip' using errcode = '42501';
  end if;
  return query
  select public.trip_coverage_required(t.id),
         public.trip_coverage_confirmed_at(t.id),
         (select p.full_name from public.trip_coverage_confirmations c
          join public.profiles p on p.id = c.confirmed_by where c.trip_id = t.id),
         coalesce(td.id, a.document_id),
         case when td.id is not null then 'trip' when a.document_id is not null then 'annual' end,
         coalesce(td.created_at, a.expires_at),
         t.shipper_company_id,
         d.declared_value_cents, d.insurance_requirements, d.requirements_text,
         public.trip_coverage_required(t.id)
           and t.status in ('pending_assignment', 'assigned')
           and coalesce(td.id, a.document_id) is not null
           and (public.is_logistics() or public.has_logistics_permission('trips.coverage'))
  from public.trips t
  left join public.load_private_details d on d.load_id = t.load_id
  left join lateral (
    select x.id, x.created_at from public.trip_documents x
    where x.trip_id = t.id and x.kind = 'cargo_insurance'
    order by x.created_at desc, x.id limit 1
  ) td on true
  left join lateral public.annual_cargo_policy(t.id) a on true
  where t.id = p_trip_id;
end;
$$;

revoke all on function public.logistics_trip_coverage(uuid) from public, anon;
grant execute on function public.logistics_trip_coverage(uuid) to authenticated;

-- Confirms one policy, the one that was on screen: if the client uploaded
-- another one meanwhile, nothing is confirmed.
create function public.confirm_trip_coverage(p_trip_id uuid, p_document_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_trip public.trips;
  v_trip_document uuid;
  v_annual uuid;
begin
  if (select auth.uid()) is null then
    raise exception 'not authenticated' using errcode = '42501';
  end if;
  if not (public.is_logistics() or public.has_logistics_permission('trips.coverage')) then
    raise exception 'not allowed to confirm the coverage' using errcode = '42501';
  end if;
  if not public.logistics_reads_trip(p_trip_id) then
    raise exception 'trip not found' using errcode = '42501';
  end if;
  select * into v_trip from public.trips where id = p_trip_id for update;
  if not public.trip_coverage_required(v_trip.id) then
    raise exception 'this trip needs no coverage confirmation' using errcode = '55000';
  end if;
  if v_trip.status not in ('pending_assignment', 'assigned') then
    raise exception 'cannot confirm the coverage of a trip in status %', v_trip.status using errcode = '55000';
  end if;

  select x.id into v_trip_document from public.trip_documents x
  where x.trip_id = v_trip.id and x.kind = 'cargo_insurance'
  order by x.created_at desc, x.id limit 1;
  if v_trip_document is null then
    select a.document_id into v_annual from public.annual_cargo_policy(v_trip.id) a;
  end if;
  if p_document_id is null or p_document_id is distinct from coalesce(v_trip_document, v_annual) then
    raise exception 'the policy changed: check the current one' using errcode = '55000';
  end if;

  insert into public.trip_coverage_confirmations
    (trip_id, trip_document_id, company_document_id, declared_value_cents, confirmed_by)
  values (
    v_trip.id, v_trip_document, v_annual,
    (select d.declared_value_cents from public.load_private_details d where d.load_id = v_trip.load_id),
    (select auth.uid())
  )
  on conflict (trip_id) do update
  set trip_document_id = excluded.trip_document_id,
      company_document_id = excluded.company_document_id,
      declared_value_cents = excluded.declared_value_cents,
      confirmed_by = excluded.confirmed_by,
      confirmed_at = now();
end;
$$;

revoke all on function public.confirm_trip_coverage(uuid, uuid) from public, anon;
grant execute on function public.confirm_trip_coverage(uuid, uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- 6. The notice: a policy waits to be checked. Only the route and the trip,
-- never the value nor what the client wrote.
-- ---------------------------------------------------------------------------
select pg_temp.patch_function('public.logistics_notice_perm(public.notification_type)',
  $f$when 'incident_reported' then 'trips.view'$f$,
  $t$when 'incident_reported' then 'trips.view'
    when 'coverage_confirmation_pending' then 'trips.coverage'$t$, 1);

create function public.notify_coverage_pending(p_trip_id uuid, p_since timestamptz default null)
returns void
language sql
set search_path = ''
as $$
  insert into public.notifications (user_id, type, data)
  select r.user_id, 'coverage_confirmation_pending',
         jsonb_build_object('tripId', t.id, 'brokered', true) || public.load_route_data(t.load_id)
  from public.trips t
  cross join public.logistics_recipients('trips.coverage') as r(user_id)
  where t.id = p_trip_id
    and public.trip_coverage_required(t.id)
    and t.status in ('pending_assignment', 'assigned')
    and public.trip_cargo_insured(t.id)
    and public.trip_coverage_confirmed_at(t.id) is null
    and (p_since is null or not exists (
      select 1 from public.notifications n
      where n.user_id = r.user_id
        and n.type = 'coverage_confirmation_pending'
        and n.created_at >= p_since
        and n.data ->> 'tripId' = t.id::text
    ));
$$;

revoke all on function public.notify_coverage_pending(uuid, timestamptz) from public, anon, authenticated, service_role;

-- When the trip is created already covered by the annual policy …
select pg_temp.patch_function('public.notify_cargo_insurance_on_trip_created()',
  '  return null;', '  perform public.notify_coverage_pending(new.id);
  return null;', 1);

-- … when the client uploads the policy of the trip …
create function public.notify_coverage_on_trip_policy()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform public.notify_coverage_pending(new.trip_id);
  return null;
end;
$$;

revoke all on function public.notify_coverage_on_trip_policy() from public, anon, authenticated, service_role;

create trigger trip_documents_notify_coverage
after insert on public.trip_documents
for each row when (new.kind = 'cargo_insurance')
execute function public.notify_coverage_on_trip_policy();

-- … and 24 hours before the pickup if nobody has checked it.
select pg_temp.patch_function('public.remind_cargo_insurance()', '  return v_count;',
  $t$  -- N2: covered, but Logística has not confirmed it. Once in that window.
  perform public.notify_coverage_pending(t.id, l.pickup_window_start - interval '24 hours')
  from public.trips t
  join public.loads l on l.id = t.load_id
  where t.coverage_confirmation_required
    and t.status in ('pending_assignment', 'assigned')
    and l.pickup_window_start > now()
    and l.pickup_window_start <= now() + interval '24 hours';
  return v_count;$t$, 1);

-- ---------------------------------------------------------------------------
-- 7. The history the principal reads of an employee (L3): confirming a
-- coverage is part of the operation.
-- ---------------------------------------------------------------------------
select pg_temp.patch_function('public.logistics_activity_category(text,jsonb,jsonb)',
  $f$when p_table in ('loads', 'trips', 'incidents') then 'operation'$f$,
  $t$when p_table in ('loads', 'trips', 'incidents', 'trip_coverage_confirmations') then 'operation'$t$, 1);

-- ---------------------------------------------------------------------------
-- 8. Opening the policy to confirm. The one of the trip is a trip document
-- (trips.view). The annual one is a file of the client, which only whoever
-- reviews documents opened: whoever confirms the coverage opens that one too,
-- while a trip waits for it, and nothing else of the company. Same audit.
-- ---------------------------------------------------------------------------
create function public.logistics_checks_policy(p_document_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select public.has_logistics_permission('trips.coverage')
    and public.has_logistics_permission('trips.view')
    and exists (
      select 1
      from public.documents d
      join public.trips t on t.shipper_company_id = d.owner_id
      cross join lateral public.annual_cargo_policy(t.id) a
      where d.id = p_document_id
        and d.owner_type = 'company'
        and public.trip_coverage_required(t.id)
        and t.status in ('pending_assignment', 'assigned')
        and a.document_id = d.id
    );
$$;

revoke all on function public.logistics_checks_policy(uuid) from public, anon, authenticated, service_role;

select pg_temp.patch_function('public.logistics_document_file(uuid)',
  'if not public.logistics_can_verify() then',
  'if not (public.logistics_can_verify() or public.logistics_checks_policy(p_document_id)) then', 1);

-- The object still needs the audited opening of that same document, just made.
alter policy documents_bucket_select_logistics on storage.objects
using (
  bucket_id = 'documents'
  and (
    (select public.is_logistics())
    or (select public.has_logistics_permission('directory.verify'))
    or (select public.has_logistics_permission('trips.coverage'))
  )
  and (select public.logistics_document_object_audited(name))
);
