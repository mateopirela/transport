-- Y4 · The unit of a contracted trip matches what the load asked for (Y4-D1
-- to Y4-D4 of docs/decisiones.md; completes N-D34).
--
-- Since N11 a carrier does not offer with a unit of its own known not to match
-- the load, but assign_trip took any other afterwards. Now it takes the same
-- ones: what is not recorded still does not exclude a unit (N-D16), and a load
-- that asked for no truck takes any.
--
-- Not judged again: the unit the trip already has, and the one of the accepted
-- offer (N-D34), which is what was contracted. assign_trip is the only function
-- that writes the unit of a trip, so the rule is there, for every caller. A
-- trip that already set off is not touched.
--
-- The comparison of load_unit_fits moves, unchanged, to load_unit_comparison,
-- which also says what conflicts. No table is new.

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

-- ---------------------------------------------------------------------------
-- 1. The rule, with what conflicts
-- ---------------------------------------------------------------------------
-- One row per load that asks for a truck and unit, alone or with each tractor
-- of its company (tractor_id). See load_unit_matches in
-- 20270111000000_load_matching.sql for what is compared and why.
-- p_receiving false: also the units of a company that receives no loads now.
-- p_fitting: only the ones without a conflict.
create function public.load_unit_comparison(
  p_load_id uuid, p_company_id uuid, p_receiving boolean, p_fitting boolean
)
returns table (
  load_id uuid, company_id uuid, vehicle_id uuid, tractor_id uuid, missing_body text[], missing_axles text[],
  conflicts text[]
)
language sql
stable
set search_path = ''
as $$
  with asked as (
    select l.id, l.truck_type, l.body_type, l.body_length_ft, coalesce(l.double_trailer, false) as double_trailer,
           l.weight_kg, l.volume_m3, c.truck_axles, c.trailer_axles
    from public.loads l
    left join public.axle_configurations c on c.code = l.axle_configuration
    where case when p_load_id is null then l.status in ('published', 'negotiating') and l.archived_at is null
               else l.id = p_load_id end
  ),
  -- p_receiving: the companies that receive loads, approved and not paused by
  -- Logística (N7).
  carriers as (
    select c.id
    from public.companies c
    where c.type = 'carrier' and (p_company_id is null or c.id = p_company_id)
      and (not p_receiving
           or (c.status = 'approved' and c.archived_at is null and public.carrier_receives_loads(c.id)))
  ),
  units as (
    select v.id, v.company_id, v.kind, v.body_type, v.body_length_ft, v.double_trailer, v.capacity_kg, v.capacity_m3,
           v.axle_count, c.truck_axles, c.trailer_axles, v.tare_kg,
           -- "Otro" with a length was answered; without one it was inferred (N1).
           case when v.truck_type = 'other' and v.body_length_ft is null then null else v.truck_type end as truck_type,
           -- grossCeilingKg of packages/shared/src/axle-configurations.ts.
           least(v.max_gross_kg,
                 c.max_gross_kg + case when c.double_trailer
                   then (c.truck_axles - 1) * 1500 + c.trailer_axles * 1000 else 0 end) as gross_kg
    from public.vehicles v
    join carriers k on k.id = v.company_id
    left join public.axle_configurations c on c.code = v.axle_configuration
    where v.archived_at is null
  ),
  travelling as (
    select u.id, u.company_id, null::uuid as tractor_id, u.kind, u.truck_type, u.body_type, u.body_length_ft,
           u.capacity_kg, u.capacity_m3, u.double_trailer, u.truck_axles, u.trailer_axles, u.axle_count,
           u.tare_kg, u.gross_kg
    from units u
    where u.kind <> 'tractor'
       or not exists (select 1 from units t where t.company_id = u.company_id and t.kind = 'trailer')
    union all
    select u.id, u.company_id, t.id, u.kind, u.truck_type, u.body_type, u.body_length_ft,
           u.capacity_kg, u.capacity_m3, coalesce(t.double_trailer, u.double_trailer),
           t.truck_axles, coalesce(u.trailer_axles, t.trailer_axles), t.axle_count,
           -- Both weights from the same record: each one is of the whole unit.
           case when t.gross_kg is not null then t.tare_kg else u.tare_kg end, coalesce(t.gross_kg, u.gross_kg)
    from units u
    join units t on t.company_id = u.company_id and t.kind = 'tractor'
    where u.kind = 'trailer'
      -- One recorded with two trailers and the other with one do not travel together.
      and (t.double_trailer = u.double_trailer) is not false
  ),
  compared as (
    select a.id as load_id, u.company_id, u.id as vehicle_id, u.tractor_id,
           array_remove(array[
             case when u.kind = 'tractor' then 'trailer' end,
             case when u.truck_type is null then 'truck_type' end,
             case when u.kind <> 'tractor' and u.body_type is null and a.body_type is not null then 'body' end,
             case when u.kind <> 'tractor' and u.body_length_ft is null and a.body_length_ft is not null then 'length' end
           ], null) as missing_body,
           array_remove(array[
             case when a.truck_type = 'fifth_wheel' and u.double_trailer is null then 'double_trailer' end,
             case when a.truck_axles is not null and u.axle_count is null
                       and (u.truck_axles is null or u.trailer_axles is null) then 'axles' end
           ], null) as missing_axles,
           -- Each comparison with something unknown is null, which is not a conflict.
           array_remove(array[
             case when ((a.truck_type = 'fifth_wheel') = (u.kind <> 'rigid')
                        and (a.truck_type = 'fifth_wheel' or u.truck_type = a.truck_type)) is false then 'truck_type' end,
             case when (u.body_type = a.body_type) is false then 'body' end,
             case when (u.body_length_ft >= a.body_length_ft) is false then 'length' end,
             case when (a.truck_type <> 'fifth_wheel' or u.double_trailer = a.double_trailer) is false
                  then 'double_trailer' end,
             case when (u.truck_axles >= a.truck_axles
                        and u.trailer_axles >= a.trailer_axles
                        and (u.truck_axles + u.trailer_axles is not null
                             or u.axle_count >= a.truck_axles + a.trailer_axles)) is false then 'axles' end,
             case when (u.capacity_kg >= a.weight_kg
                        and u.gross_kg - coalesce(u.tare_kg, 0) >= a.weight_kg) is false then 'weight' end,
             case when (u.capacity_m3 >= a.volume_m3) is false then 'volume' end
           ], null) as conflicts
    from asked a
    cross join travelling u
    where a.truck_type is not null
  )
  select c.load_id, c.company_id, c.vehicle_id, c.tractor_id, c.missing_body, c.missing_axles, c.conflicts
  from compared c
  where not p_fitting or cardinality(c.conflicts) = 0;
$$;

comment on function public.load_unit_comparison(uuid, uuid, boolean, boolean) is
  'Y4: the comparison of N3 between a load and each unit, with what conflicts. Internal: load_unit_fits and load_unit_conflicts read it.';

revoke all on function public.load_unit_comparison(uuid, uuid, boolean, boolean)
  from public, anon, authenticated, service_role;

-- Same answer and grants as before.
create or replace function public.load_unit_fits(p_load_id uuid, p_company_id uuid, p_receiving boolean)
returns table (
  load_id uuid, company_id uuid, vehicle_id uuid, tractor_id uuid, missing_body text[], missing_axles text[]
)
language sql
stable
set search_path = ''
as $$
  select c.load_id, c.company_id, c.vehicle_id, c.tractor_id, c.missing_body, c.missing_axles
  from public.load_unit_comparison(p_load_id, p_company_id, p_receiving, true) c;
$$;

-- The units of a company that unit_may_take_load refuses for a load, with what
-- conflicts in the combination that comes closest. Empty conflicts: a tractor
-- that travels with none of the trailers of its company.
create function public.load_unit_conflicts(p_load_id uuid, p_company_id uuid)
returns table (vehicle_id uuid, conflicts text[])
language sql
stable
set search_path = ''
as $$
  with compared as (
    select c.vehicle_id, c.tractor_id, c.conflicts
    from public.load_unit_comparison(p_load_id, p_company_id, false, false) c
  ),
  closest as (
    select distinct on (n.id) n.id, n.conflicts
    from (
      select c.vehicle_id as id, c.conflicts from compared c
      union all
      select c.tractor_id, c.conflicts from compared c where c.tractor_id is not null
    ) n
    order by n.id, cardinality(n.conflicts), n.conflicts
  )
  select v.id, coalesce(b.conflicts, '{}')
  from public.loads l
  join public.vehicles v on v.company_id = p_company_id and v.archived_at is null
  left join closest b on b.id = v.id
  where l.id = p_load_id and l.truck_type is not null and coalesce(cardinality(b.conflicts), 1) > 0;
$$;

revoke all on function public.load_unit_conflicts(uuid, uuid) from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 2. The units a trip does not take
-- ---------------------------------------------------------------------------
-- What assign_trip refuses. The unit the trip has and the one of the accepted
-- offer are never among them.
create function public.trip_refused_units(p_trip_id uuid)
returns table (vehicle_id uuid, conflicts text[])
language sql
stable
set search_path = ''
as $$
  select c.vehicle_id, c.conflicts
  from public.trips t
  join public.offers o on o.id = t.offer_id
  cross join lateral public.load_unit_conflicts(t.load_id, t.carrier_company_id) c
  where t.id = p_trip_id
    and c.vehicle_id is distinct from t.vehicle_id
    and c.vehicle_id is distinct from o.vehicle_id;
$$;

revoke all on function public.trip_refused_units(uuid) from public, anon, authenticated, service_role;

-- After the locks of the unit: its data cannot change between this check and
-- the assignment. The message starts as the one of a unit that is not there,
-- which the app already installed (0.3.0) reads as "Elige otra"; what follows
-- is what conflicts.
select pg_temp.patch_function(
  'public.assign_trip(uuid, uuid, uuid)',
  '  v_previous uuid;
', '  v_previous uuid;
  v_conflicts text;
', 1);
select pg_temp.patch_function(
  'public.assign_trip(uuid, uuid, uuid)',
  '  -- G5: under the unit lock, which release_vehicle and the cancellation take too.
',
  '  -- Y4: the rule of the offers (N-D34).
  select array_to_string(r.conflicts, '', '') into v_conflicts
  from public.trip_refused_units(v_trip.id) r where r.vehicle_id = p_vehicle_id;
  if found then
    raise exception ''vehicle not found: it does not match the load (%)'', v_conflicts using errcode = ''22023'';
  end if;
  -- G5: under the unit lock, which release_vehicle and the cancellation take too.
', 1);

-- The same, for the form: the units of the caller's company that assign_trip
-- would refuse on this trip for what the load asks, and why. Only of a trip it
-- could assign now, and only the units it could name there.
create function public.carrier_trip_refused_units(p_trip_id uuid)
returns table (vehicle_id uuid, conflicts text[])
language sql
stable
security definer
set search_path = ''
as $$
  select r.vehicle_id, r.conflicts
  from public.trips t
  cross join lateral public.trip_refused_units(t.id) r
  join public.vehicles v on v.id = r.vehicle_id
  where t.id = p_trip_id
    and t.carrier_company_id = public.auth_carrier_company_id()
    and public.can_operate_unit(t.business_unit_id)
    and t.status in ('pending_assignment', 'assigned')
    and (t.carrier_company_id = public.auth_fleet_company_id() or v.business_unit_id = t.business_unit_id);
$$;

comment on function public.carrier_trip_refused_units(uuid) is
  'Y4: the units of the caller that assign_trip refuses on this trip because they are known not to match its load, with what conflicts.';

revoke all on function public.carrier_trip_refused_units(uuid) from public, anon;
grant execute on function public.carrier_trip_refused_units(uuid) to authenticated;
