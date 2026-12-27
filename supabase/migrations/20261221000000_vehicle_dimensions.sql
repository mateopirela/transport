-- X6 · The real dimensions of each unit (D31-E3; plan-ola-w.md §3).
--   A carrier may record, per unit, its height, width, length, empty weight
--   and maximum gross weight. The route for a truck (HERE or Amazon Location)
--   is then asked for with them; what is empty still comes from the typical
--   values of its kind (packages/shared/src/roads/truck.ts). The axles are
--   vehicles.axle_count, as before.
--
--   * As axle_count, they are of the unit as it travels: a tractor, with its
--     trailer. A trip names one unit, so nothing else could say them.
--   * trip_route_truck adds only the ones recorded: the truck of a unit
--     without them is the same JSON as before, so no stored trace changes.
--   * Editing them before the trip leaves draws its route again, as editing
--     the body or the axles does.
--   No policy changes: vehicles_insert and vehicles_update already keep each
--   company (and each coordinator's business units) to its own rows.

-- ---------------------------------------------------------------------------
-- vehicles
-- ---------------------------------------------------------------------------
-- Ranges that refuse a slip of units (meters for centimeters, tons for
-- kilograms), not legal limits: an oversize unit is recorded as it is.
alter table public.vehicles
  add column height_cm integer constraint vehicles_height_cm_range check (height_cm between 150 and 500),
  add column width_cm integer constraint vehicles_width_cm_range check (width_cm between 150 and 400),
  add column length_cm integer constraint vehicles_length_cm_range check (length_cm between 300 and 3500),
  add column tare_kg integer constraint vehicles_tare_kg_range check (tare_kg between 500 and 60000),
  add column max_gross_kg integer constraint vehicles_max_gross_kg_range check (max_gross_kg between 1000 and 100000),
  add constraint vehicles_tare_below_gross check (tare_kg < max_gross_kg);

comment on column public.vehicles.height_cm is
  'Real height of the unit as it travels (a tractor, with its trailer), in cm. Null = typical of its kind (X6).';
comment on column public.vehicles.width_cm is
  'Real width of the unit as it travels, in cm. Null = typical of its kind (X6).';
comment on column public.vehicles.length_cm is
  'Real length of the unit as it travels, trailers included, in cm. Null = typical of its kind (X6).';
comment on column public.vehicles.tare_kg is
  'Real weight of the unit empty, trailers included, in kg. Null = typical of its kind (X6).';
comment on column public.vehicles.max_gross_kg is
  'Maximum gross weight of the unit, trailers and load included, in kg. Null = the maximum of its kind (X6).';

grant insert (height_cm, width_cm, length_cm, tare_kg, max_gross_kg) on table public.vehicles to authenticated;
grant update (height_cm, width_cm, length_cm, tare_kg, max_gross_kg) on table public.vehicles to authenticated;

-- ---------------------------------------------------------------------------
-- The truck of a trip
-- ---------------------------------------------------------------------------
-- As W5 (20261212000000_truck_route.sql), plus the recorded dimensions.
-- Mirror: TripTruck (packages/shared/src/roads/truck.ts).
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
    'heightCm', v.height_cm,
    'widthCm', v.width_cm,
    'lengthCm', v.length_cm,
    'tareKg', v.tare_kg,
    'maxGrossKg', v.max_gross_kg
  ))
  from public.trips t
  join public.loads l on l.id = t.load_id
  left join public.vehicles v on v.id = t.vehicle_id
  where t.id = p_trip_id;
$$;

-- The same function (20261215000000_amazon_location_route.sql), for the dimensions too.
drop trigger vehicles_redraw_truck_routes on public.vehicles;
create trigger vehicles_redraw_truck_routes
after update of kind, unit_type, axle_count, height_cm, width_cm, length_cm, tare_kg, max_gross_kg on public.vehicles
for each row
when ((old.kind, old.unit_type, old.axle_count, old.height_cm, old.width_cm, old.length_cm, old.tare_kg, old.max_gross_kg)
      is distinct from
      (new.kind, new.unit_type, new.axle_count, new.height_cm, new.width_cm, new.length_cm, new.tare_kg, new.max_gross_kg))
execute function public.vehicles_redraw_truck_routes();
