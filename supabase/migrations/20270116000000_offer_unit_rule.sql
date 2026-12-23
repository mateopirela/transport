-- N11 · Closeout of wave N (docs/plan-ola-n.md §2; N-D34 and N-D35 of
-- docs/decisiones.md): two gaps left by N3 and N7.
--
--   * A carrier that sees a load no longer offers it, nor counters, with a unit
--     of its own that is known not to match. What is not recorded still does
--     not exclude a unit (N-D16).
--   * The platform admin no longer opens a negotiation with a carrier Logística
--     paused (N7). One already open goes on, as for the carrier (N-D22).
--
-- The comparison of N3 moves, unchanged, from load_unit_matches to
-- load_unit_fits, so that both questions read the same rule: which carriers a
-- load reaches, and whether one unit may take it. The second also has to
-- answer for a carrier paused in the middle of a negotiation. No table is new.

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
-- 1. The rule, by unit
-- ---------------------------------------------------------------------------
-- One row per load that asks for a truck and unit that may take it, alone or
-- with each tractor of its company (tractor_id). See load_unit_matches in
-- 20270111000000_load_matching.sql for what is compared and why.
-- p_receiving false: also the units of a company that receives no loads now.
create function public.load_unit_fits(p_load_id uuid, p_company_id uuid, p_receiving boolean)
returns table (
  load_id uuid, company_id uuid, vehicle_id uuid, tractor_id uuid, missing_body text[], missing_axles text[]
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
  fits as (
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
           ], null) as missing_axles
    from asked a
    cross join travelling u
    where a.truck_type is not null
      -- Each comparison with something unknown is null, which is not a conflict.
      and (a.truck_type = 'fifth_wheel') = (u.kind <> 'rigid')
      and (a.truck_type = 'fifth_wheel' or u.truck_type = a.truck_type) is not false
      and (u.body_type = a.body_type) is not false
      and (u.body_length_ft >= a.body_length_ft) is not false
      and (a.truck_type <> 'fifth_wheel' or u.double_trailer = a.double_trailer) is not false
      and (u.truck_axles >= a.truck_axles) is not false
      and (u.trailer_axles >= a.trailer_axles) is not false
      and (u.truck_axles + u.trailer_axles is not null
           or u.axle_count >= a.truck_axles + a.trailer_axles) is not false
      and (u.capacity_kg >= a.weight_kg) is not false
      and (u.capacity_m3 >= a.volume_m3) is not false
      and (u.gross_kg - coalesce(u.tare_kg, 0) >= a.weight_kg) is not false
  )
  select f.load_id, f.company_id, f.vehicle_id, f.tractor_id, f.missing_body, f.missing_axles
  from fits f;
$$;

comment on function public.load_unit_fits(uuid, uuid, boolean) is
  'N11: the comparison of N3 between a load and each unit. A unit is left out only when a known value conflicts. Internal: load_unit_matches and unit_may_take_load read it.';

revoke all on function public.load_unit_fits(uuid, uuid, boolean) from public, anon, authenticated, service_role;

-- Same answer and grants as before.
create or replace function public.load_unit_matches(p_load_id uuid default null, p_company_id uuid default null)
returns table (load_id uuid, company_id uuid, vehicle_id uuid, missing text[], data_vehicle_id uuid)
language sql
stable
set search_path = ''
as $$
  select l.id, c.id, null::uuid, '{}'::text[], null::uuid
  from public.loads l
  cross join public.companies c
  where case when p_load_id is null then l.status in ('published', 'negotiating') and l.archived_at is null
             else l.id = p_load_id end
    and l.truck_type is null
    and c.type = 'carrier' and c.status = 'approved' and c.archived_at is null
    and (p_company_id is null or c.id = p_company_id)
    and public.carrier_receives_loads(c.id)
  union all
  (
    select distinct on (f.load_id, f.vehicle_id)
           f.load_id, f.company_id, f.vehicle_id, f.missing_body || f.missing_axles,
           case when cardinality(f.missing_body) = 0 then coalesce(f.tractor_id, f.vehicle_id) else f.vehicle_id end
    from public.load_unit_fits(p_load_id, p_company_id, true) f
    order by f.load_id, f.vehicle_id, cardinality(f.missing_body || f.missing_axles), f.tractor_id nulls first
  );
$$;

-- Whether a company may name this unit of its own for a load. A tractor may
-- when some trailer of the company fits with it. A load that asks for no truck
-- (from before N2) takes any.
create function public.unit_may_take_load(p_load_id uuid, p_company_id uuid, p_vehicle_id uuid)
returns boolean
language sql
stable
set search_path = ''
as $$
  select exists (select 1 from public.loads l where l.id = p_load_id and l.truck_type is null)
    or exists (
      select 1 from public.load_unit_fits(p_load_id, p_company_id, false) f
      where p_vehicle_id in (f.vehicle_id, f.tractor_id)
    );
$$;

revoke all on function public.unit_may_take_load(uuid, uuid, uuid) from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 2. Offers and counteroffers of the carrier
-- ---------------------------------------------------------------------------
-- After assert_vehicle_in_unit, which locks the unit: its data cannot change
-- between this check and the offer.
select pg_temp.patch_function(
  'public.make_offer(uuid, bigint, text, uuid, uuid, timestamptz)',
  '  perform public.assert_vehicle_in_unit(p_vehicle_id, v_unit_id);
',
  '  perform public.assert_vehicle_in_unit(p_vehicle_id, v_unit_id);
  if p_vehicle_id is not null and not public.unit_may_take_load(v_load.id, v_carrier_id, p_vehicle_id) then
    raise exception ''vehicle does not match the load'' using errcode = ''22023'';
  end if;
', 1);
select pg_temp.patch_function(
  'public.counter_offer(uuid, bigint, text, uuid)',
  'n.id = v_offer.negotiation_id)
  );
',
  'n.id = v_offer.negotiation_id)
  );
  if p_vehicle_id is not null
     and not public.unit_may_take_load(v_offer.load_id, v_offer.carrier_company_id, p_vehicle_id) then
    raise exception ''vehicle does not match the load'' using errcode = ''22023'';
  end if;
', 1);

-- The units of the caller's company it may name in an offer on an open load,
-- for the forms. Empty when the caller could not offer on the load.
create function public.carrier_offer_units(p_load_id uuid)
returns setof uuid
language sql
stable
security definer
set search_path = ''
as $$
  select v.id
  from (select public.auth_carrier_company_id() as id) me
  join public.loads l on l.id = p_load_id and l.archived_at is null and l.status in ('published', 'negotiating')
  join public.vehicles v on v.company_id = me.id and v.archived_at is null
  where public.can_operate_unit(v.business_unit_id)
    and (
      (public.is_company_approved() and public.load_reaches_company(l.id, me.id))
      or exists (
        select 1 from public.negotiations n
        where n.load_id = l.id and n.carrier_company_id = me.id and n.load_changed_at is null
          and public.can_operate_unit(n.business_unit_id)
      )
    )
    -- The business unit that negotiates the load goes on with it, also after a
    -- correction (N10): make_offer and counter_offer refuse the others.
    and not exists (
      select 1 from public.negotiations n
      where n.load_id = l.id and n.carrier_company_id = me.id and n.business_unit_id <> v.business_unit_id
    )
    and public.unit_may_take_load(l.id, me.id, v.id);
$$;

comment on function public.carrier_offer_units(uuid) is
  'N11: the units of the caller that may be named in an offer on this load: the ones make_offer and counter_offer accept.';

revoke all on function public.carrier_offer_units(uuid) from public, anon;
grant execute on function public.carrier_offer_units(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- 3. The admin and a paused carrier
-- ---------------------------------------------------------------------------
-- As in make_offer: a negotiation of the load before a correction (N10) is not
-- an open one. An offer already made can still be accepted.
select pg_temp.patch_function(
  'public.admin_create_offer(uuid, uuid, bigint, text, uuid, boolean, timestamptz)',
  '  perform public.check_offer_fields(p_carrier_company_id,',
  '  if not public.carrier_receives_loads(p_carrier_company_id) and not exists (
    select 1 from public.negotiations n
    where n.load_id = v_load.id and n.carrier_company_id = p_carrier_company_id and n.load_changed_at is null
  ) then
    raise exception ''publishing to this carrier is stopped'' using errcode = ''55000'';
  end if;
  perform public.check_offer_fields(p_carrier_company_id,', 1);
