-- N1 · Registering a truck (N-D2 and N-D3 of docs/decisiones.md).
--   JP asked that a truck be registered with its type (fifth wheel, torton …),
--   its body (dry van, flatbed …), length in feet, capacity, single or double
--   trailer, axles, year, camera and GPS.
--
--   * vehicles.unit_type mixed both things: `torton` and `rabon` next to
--     `dry_van`. truck_type and body_type say each one apart. unit_type stays
--     as what a load is matched with (loads.unit_type) until N2 and N3 give
--     loads the same split; vehicles_sync_configuration derives it.
--   * axle_configurations: the combinations of NOM-012-SCT-2-2017 with their
--     maximum GROSS weight on ET and A roads. Gross is truck,
--     trailers and load together: it is not the capacity of the unit. They are
--     a reference, not a promise about each road.
--   * axle_count (the toll class) follows the configuration. A unit whose
--     configuration is not in the catalog keeps a typed axle_count.
--   * An installed app that does not know these columns keeps working: the
--     trigger reads what it writes in unit_type and axle_count.
--   * Everything new is nullable, except the type of truck, which is inferred.
--   * The usual height of a box (2.70 m) is never written to height_cm, the
--     height on the road that the truck route is asked with (X6).

create type public.truck_type as enum ('fifth_wheel', 'torton', 'rabon', 'pickup_3_5t', 'other');

-- ---------------------------------------------------------------------------
-- The catalog. Mirror: AXLE_CONFIGURATIONS (packages/shared/src/axle-configurations.ts).
-- ---------------------------------------------------------------------------
create table public.axle_configurations (
  code text primary key constraint axle_configurations_code_format check (code ~ '^[A-Z0-9-]{2,12}$'),
  truck_types public.truck_type[] not null
    constraint axle_configurations_truck_types_some check (cardinality(truck_types) > 0),
  -- Axles of the truck or tractor, and of everything it pulls.
  truck_axles smallint not null constraint axle_configurations_truck_axles_range check (truck_axles between 2 and 3),
  trailer_axles smallint not null constraint axle_configurations_trailer_axles_range check (trailer_axles between 0 and 6),
  axles smallint generated always as (truck_axles + trailer_axles) stored,
  -- "Full": a tractor with two trailers.
  double_trailer boolean not null,
  max_gross_kg integer not null constraint axle_configurations_gross_range check (max_gross_kg between 1000 and 100000)
);

comment on table public.axle_configurations is
  'Truck configurations of NOM-012-SCT-2-2017: axles, and maximum gross weight (table B-2) on ET and A roads. Reference values (N1).';
comment on column public.axle_configurations.max_gross_kg is
  'Maximum gross weight: truck, trailers and load together. Not the capacity of the unit.';

insert into public.axle_configurations
  (code, truck_types, truck_axles, trailer_axles, double_trailer, max_gross_kg)
values
  ('C2', '{rabon,pickup_3_5t,other}', 2, 0, false, 19000),
  ('C2-R2', '{rabon,other}', 2, 2, false, 37500),
  ('C2-R3', '{rabon,other}', 2, 3, false, 44500),
  ('C3-8', '{torton,other}', 3, 0, false, 24000),
  ('C3-10', '{torton,other}', 3, 0, false, 27500),
  ('C3-R2', '{torton,other}', 3, 2, false, 44500),
  ('C3-R3', '{torton,other}', 3, 3, false, 51500),
  ('T2-S1', '{fifth_wheel}', 2, 1, false, 30000),
  ('T2-S2', '{fifth_wheel}', 2, 2, false, 38000),
  ('T2-S3', '{fifth_wheel}', 2, 3, false, 45500),
  ('T3-S1', '{fifth_wheel}', 3, 1, false, 38500),
  ('T3-S2', '{fifth_wheel}', 3, 2, false, 46500),
  ('T3-S3', '{fifth_wheel}', 3, 3, false, 54000),
  ('T2-S1-R2', '{fifth_wheel}', 2, 3, true, 47500),
  ('T2-S1-R3', '{fifth_wheel}', 2, 4, true, 54500),
  ('T2-S2-R2', '{fifth_wheel}', 2, 4, true, 54500),
  ('T2-S2-S2', '{fifth_wheel}', 2, 4, true, 51500),
  ('T3-S1-R2', '{fifth_wheel}', 3, 3, true, 54500),
  ('T3-S1-R3', '{fifth_wheel}', 3, 4, true, 60500),
  ('T3-S2-R2', '{fifth_wheel}', 3, 4, true, 60500),
  ('T3-S2-S2', '{fifth_wheel}', 3, 4, true, 58500),
  ('T3-S2-R3', '{fifth_wheel}', 3, 5, true, 63000),
  ('T3-S3-S2', '{fifth_wheel}', 3, 5, true, 60000),
  ('T3-S2-R4', '{fifth_wheel}', 3, 6, true, 66500);

revoke all on table public.axle_configurations from public, anon, authenticated;
grant select on table public.axle_configurations to authenticated;
alter table public.axle_configurations enable row level security;

create policy axle_configurations_select
on public.axle_configurations
for select
to authenticated
using ((select auth.uid()) is not null);

-- ---------------------------------------------------------------------------
-- vehicles
-- ---------------------------------------------------------------------------
alter table public.vehicles
  add column truck_type public.truck_type,
  add column body_type public.unit_type
    constraint vehicles_body_type_is_body check (body_type not in ('torton', 'rabon', 'pickup_3_5t')),
  add column body_length_ft smallint
    constraint vehicles_body_length_ft_range check (body_length_ft between 6 and 60),
  add column axle_configuration text references public.axle_configurations (code),
  add column double_trailer boolean,
  add column has_camera boolean,
  add column has_gps boolean;

comment on column public.vehicles.truck_type is 'Type of truck (N1): a tractor and a trailer are fifth_wheel. Inferred when a client does not send it.';
comment on column public.vehicles.body_type is 'Body that carries the cargo (N1). Null for a tractor, and for a rigid truck registered before N1 until it is edited.';
comment on column public.vehicles.body_length_ft is 'Length of the body in feet (40, 48, 53 …); of each trailer when there are two (N1).';
comment on column public.vehicles.axle_configuration is 'Configuration of the unit as it travels (axle_configurations). Null = not recorded, or not in the catalog (then axle_count is typed).';
comment on column public.vehicles.double_trailer is 'Two trailers ("full"). Follows axle_configuration when there is one.';
comment on column public.vehicles.has_camera is 'The carrier declares the unit has a camera. Null = not answered (N1).';
comment on column public.vehicles.has_gps is 'The carrier declares the unit has its own GPS. Null = not answered (N1).';
comment on column public.vehicles.unit_type is 'What a load is matched with: the truck for a torton, rabon or 3.5 t pickup, the body otherwise. Derived from truck_type and body_type (N1).';

grant insert (truck_type, body_type, body_length_ft, axle_configuration, double_trailer, has_camera, has_gps)
  on table public.vehicles to authenticated;
grant update (truck_type, body_type, body_length_ft, axle_configuration, double_trailer, has_camera, has_gps)
  on table public.vehicles to authenticated;

-- The units there are. No user trigger: nothing a person did, nothing to audit or redraw.
alter table public.vehicles disable trigger user;
update public.vehicles
set truck_type = case
      when kind <> 'rigid' then 'fifth_wheel'::public.truck_type
      when unit_type in ('torton', 'rabon', 'pickup_3_5t') then unit_type::text::public.truck_type
      else 'other'::public.truck_type
    end,
    body_type = case when unit_type not in ('torton', 'rabon', 'pickup_3_5t') then unit_type end;
alter table public.vehicles enable trigger user;

alter table public.vehicles
  add constraint vehicles_truck_type_matches_kind check (
    (kind = 'rigid') = (truck_type <> 'fifth_wheel')
  ),
  add constraint vehicles_tractor_has_no_body check (
    kind <> 'tractor' or (body_type is null and body_length_ft is null)
  );

-- ---------------------------------------------------------------------------
-- Keeps the split columns, unit_type and axle_count saying the same thing,
-- whoever writes: a client that knows the new columns, or an older one that
-- only writes unit_type and axle_count.
-- ---------------------------------------------------------------------------
create function public.vehicles_sync_configuration()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_named constant public.unit_type[] := array['torton', 'rabon', 'pickup_3_5t']::public.unit_type[];
  v_old_body_write boolean;
  v_old_axle_write boolean := false;
  v_config public.axle_configurations;
begin
  if tg_op = 'INSERT' then
    v_old_body_write := new.truck_type is null and new.body_type is null;
  else
    v_old_body_write := (new.kind, new.unit_type) is distinct from (old.kind, old.unit_type)
      and new.truck_type is not distinct from old.truck_type
      and new.body_type is not distinct from old.body_type;
    v_old_axle_write := new.axle_count is distinct from old.axle_count
      and new.axle_configuration is not distinct from old.axle_configuration;
  end if;

  if new.kind <> 'rigid' then
    -- Only the server changes a kind: what the unit was says nothing of it now.
    new.truck_type := case when v_old_body_write then 'fifth_wheel' else coalesce(new.truck_type, 'fifth_wheel') end;
  elsif v_old_body_write then
    new.truck_type := case
      when new.unit_type = any (v_named) then new.unit_type::text::public.truck_type
      else 'other'
    end;
  else
    new.truck_type := coalesce(new.truck_type, 'other');
  end if;

  if v_old_body_write then
    if new.unit_type is null or not (new.unit_type = any (v_named)) then
      new.body_type := new.unit_type;
    end if;
    if new.kind = 'tractor' and tg_op = 'UPDATE' and old.kind <> 'tractor' then
      new.body_length_ft := null;
    end if;
  elsif new.truck_type in ('torton', 'rabon', 'pickup_3_5t') then
    new.unit_type := new.truck_type::text::public.unit_type;
  elsif new.kind <> 'tractor' then
    new.unit_type := coalesce(new.body_type, new.unit_type);
  end if;

  if v_old_axle_write then
    new.axle_configuration := null;
  end if;
  if new.axle_configuration is not null then
    select * into v_config from public.axle_configurations c where c.code = new.axle_configuration;
    if found and not (new.truck_type = any (v_config.truck_types)) then
      if not v_old_body_write then
        raise exception 'axle configuration does not match the truck type' using errcode = '23514';
      end if;
      -- An older client changed the truck: its configuration is no longer known.
      new.axle_configuration := null;
      new.axle_count := null;
      new.double_trailer := null;
    elsif found then
      new.axle_count := v_config.axles;
      new.double_trailer := v_config.double_trailer;
    end if;
  end if;
  return new;
end;
$$;

revoke all on function public.vehicles_sync_configuration() from public, anon, authenticated, service_role;

create trigger vehicles_sync_configuration
before insert or update on public.vehicles
for each row execute function public.vehicles_sync_configuration();

-- As X6, without the list of columns: unit_type and axle_count may now change
-- in the trigger above, and `update of` only looks at what the client wrote.
drop trigger vehicles_redraw_truck_routes on public.vehicles;
create trigger vehicles_redraw_truck_routes
after update on public.vehicles
for each row
when ((old.kind, old.unit_type, old.axle_count, old.axle_configuration, old.double_trailer, old.height_cm, old.width_cm, old.length_cm, old.tare_kg, old.max_gross_kg)
      is distinct from
      (new.kind, new.unit_type, new.axle_count, new.axle_configuration, new.double_trailer, new.height_cm, new.width_cm, new.length_cm, new.tare_kg, new.max_gross_kg))
execute function public.vehicles_redraw_truck_routes();

-- As X6 (20261221000000_vehicle_dimensions.sql), plus what the configuration
-- says that the number of axles does not: the axles of a rigid truck alone, and
-- how many trailers the unit pulls. Only when recorded, so the truck of a unit
-- registered before N1 is the same JSON and no stored route changes.
create or replace function public.trip_route_truck(p_trip_id uuid)
returns jsonb
language sql
stable
set search_path = ''
as $$
  select jsonb_build_object(
    'kind', v.kind,
    'unitType', coalesce(v.unit_type, l.unit_type),
    'axles', substr(public.vehicle_toll_class(t.vehicle_id)::text, 2)::integer,
    'cargoKg', l.weight_kg,
    'hazmat', 'hazmat_permit' = any (l.special_requirements)
  ) || jsonb_strip_nulls(jsonb_build_object(
    'truckAxles', case when v.kind = 'rigid' then c.truck_axles end,
    'trailers', case
      when v.kind = 'rigid' then case when c.trailer_axles > 0 then 1 when c.trailer_axles = 0 then 0 end
      when v.double_trailer then 2
      when not v.double_trailer then 1
    end,
    'heightCm', v.height_cm,
    'widthCm', v.width_cm,
    'lengthCm', v.length_cm,
    'tareKg', v.tare_kg,
    'maxGrossKg', v.max_gross_kg
  ))
  from public.trips t
  join public.loads l on l.id = t.load_id
  left join public.vehicles v on v.id = t.vehicle_id
  left join public.axle_configurations c on c.code = v.axle_configuration
  where t.id = p_trip_id;
$$;
