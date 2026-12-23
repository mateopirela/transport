-- N3 · Which carriers a published load reaches (docs/plan-ola-n.md §2, N-D16 to
-- N-D20 of docs/decisiones.md).
--
--   * load_unit_matches is THE rule: the units of each approved carrier that
--     may take a load. Everything that shows or announces an open load to a
--     carrier reads it: loads_select (list, detail, map and road), make_offer,
--     match_pairs (suggestions, return loads, and the load_match and
--     backhaul_suggestions notices, with their push and email), the internal
--     share links and the count Logística sees. What else decides whether a
--     company receives loads goes there, in the companies it starts from.
--   * A unit is left out only when something KNOWN of it conflicts with what
--     the client asked. What is not recorded is returned in `missing`: the
--     company still sees the load, with a notice to complete the unit.
--   * A load without truck_type (from before N2) asks nothing of the unit: it
--     reaches every approved carrier, and is suggested by unit_type, as before.
--   * Whoever already negotiates a load, or has its trip, keeps it: those
--     branches of loads_select and of make_offer do not change. That covers a
--     carrier the platform contracted directly (admin_create_offer).
--   * JP's "peso máximo" is gross weight: the cargo is compared with the
--     capacity of the unit, and with its gross limit less its empty weight.
--   No table is new.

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
-- 1. The rule
-- ---------------------------------------------------------------------------
-- One row per load, company and unit that may take it. p_load_id null: every
-- open load; a given one is answered whatever its status, so Logística knows
-- before publishing (who may ask is up to each caller). p_company_id null:
-- every approved carrier.
--
--   vehicle_id       null when the load asks nothing of the unit.
--   missing          what is not recorded of that unit and the load asks for:
--                    trailer, truck_type, body, length, double_trailer, axles.
--   data_vehicle_id  the unit to complete: its tractor, when what is missing
--                    is the tractor's.
--
-- A tractor and its trailer may be registered apart, and a trip names only the
-- trailer. So a trailer is tried as it is recorded and with each tractor of
-- the company: the trailer says the body, the length, the capacity and its own
-- axles; the tractor, its axles and, if recorded, the gross weight. A tractor
-- alone counts only while the company has no trailer: its trailer is missing.
--
-- Length and axles are minimums: a longer box or one more axle also takes it.
create function public.load_unit_matches(p_load_id uuid default null, p_company_id uuid default null)
returns table (load_id uuid, company_id uuid, vehicle_id uuid, missing text[], data_vehicle_id uuid)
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
  -- The companies that receive loads.
  carriers as (
    select c.id
    from public.companies c
    where c.type = 'carrier' and c.status = 'approved' and c.archived_at is null
      and (p_company_id is null or c.id = p_company_id)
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
  select a.id, k.id, null::uuid, '{}'::text[], null::uuid
  from asked a
  cross join carriers k
  where a.truck_type is null
  union all
  (
    select distinct on (f.load_id, f.vehicle_id)
           f.load_id, f.company_id, f.vehicle_id, f.missing_body || f.missing_axles,
           case when cardinality(f.missing_body) = 0 then coalesce(f.tractor_id, f.vehicle_id) else f.vehicle_id end
    from fits f
    order by f.load_id, f.vehicle_id, cardinality(f.missing_body || f.missing_axles), f.tractor_id nulls first
  );
$$;

comment on function public.load_unit_matches(uuid, uuid) is
  'N3: THE rule of which carriers a load reaches, and with which units. A unit is left out only when a known value conflicts; what is not recorded comes in `missing`. Internal: each caller checks who asks.';

revoke all on function public.load_unit_matches(uuid, uuid) from public, anon, authenticated, service_role;

create function public.load_reaches_company(p_load_id uuid, p_company_id uuid)
returns boolean
language sql
stable
set search_path = ''
as $$
  -- A null company is nobody, not every carrier.
  select p_load_id is not null and p_company_id is not null
    and exists (select 1 from public.load_unit_matches(p_load_id, p_company_id));
$$;

revoke all on function public.load_reaches_company(uuid, uuid) from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 2. What a carrier reads
-- ---------------------------------------------------------------------------
-- The open loads that reach the caller's company: one evaluation per query in
-- loads_select. Empty for whoever is not staff of an approved carrier.
create function public.auth_reached_load_ids()
returns uuid[]
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(array_agg(distinct m.load_id), '{}')
  from (select public.auth_carrier_company_id() as id) me
  cross join lateral public.load_unit_matches(null, me.id) m
  where me.id is not null;
$$;

revoke all on function public.auth_reached_load_ids() from public, anon;
grant execute on function public.auth_reached_load_ids() to authenticated;

-- Same as G1a.2 (20261026020100_business_unit_policies.sql), except an open
-- load is read by the carriers it reaches and not by every approved one.
alter policy loads_select on public.loads
using (
  shipper_company_id = (select public.auth_shipper_company_id())
  or (select public.is_admin())
  or (
    (select public.auth_carrier_company_id()) is not null
    and (
      (
        status in ('published', 'negotiating')
        and archived_at is null
        and (select public.is_company_approved())
        and id = any ((select public.auth_reached_load_ids())::uuid[])
      )
      or (
        (carrier_company_id is null or carrier_company_id = (select public.auth_carrier_company_id()))
        and exists (
          select 1 from public.negotiations n
          where n.load_id = loads.id
            and n.carrier_company_id = (select public.auth_carrier_company_id())
            and (
              n.carrier_company_id = (select public.auth_fleet_company_id())
              or n.business_unit_id = any ((select public.auth_business_unit_ids())::uuid[])
            )
        )
      )
      or (
        carrier_company_id = (select public.auth_carrier_company_id())
        and exists (
          select 1 from public.trips t
          where t.load_id = loads.id
            and t.business_unit_id = any ((select public.auth_business_unit_ids())::uuid[])
        )
      )
    )
  )
  or (
    (select public.auth_operator_id()) is not null
    and exists (
      select 1 from public.trips t
      where t.load_id = loads.id and t.operator_id = (select public.auth_operator_id())
    )
  )
);

-- Of the open loads given that reach the caller's company, those it sees only
-- because its units lack data: what is missing of the unit closest to taking
-- it, and that unit when the caller may edit it.
create function public.carrier_load_missing_data(p_load_ids uuid[])
returns table (load_id uuid, missing text[], vehicle_id uuid)
language sql
stable
security definer
set search_path = ''
as $$
  select best.load_id, best.missing, case when best.editable then best.data_vehicle_id end
  from (
    select distinct on (m.load_id) m.load_id, m.missing, m.data_vehicle_id,
           coalesce(public.can_operate_unit(v.business_unit_id), false) as editable
    from (select public.auth_carrier_company_id() as id) me
    -- Only open loads: a given id would also answer for a draft.
    cross join lateral public.load_unit_matches(null, me.id) m
    left join public.vehicles v on v.id = m.data_vehicle_id
    where me.id is not null and m.load_id = any (p_load_ids)
    order by m.load_id, cardinality(m.missing),
             coalesce(public.can_operate_unit(v.business_unit_id), false) desc, m.vehicle_id
  ) best
  where cardinality(best.missing) > 0;
$$;

comment on function public.carrier_load_missing_data(uuid[]) is
  'N3: the open loads the caller''s company sees although its units lack data the load asks for, and what to complete.';

revoke all on function public.carrier_load_missing_data(uuid[]) from public, anon;
grant execute on function public.carrier_load_missing_data(uuid[]) to authenticated;

-- ---------------------------------------------------------------------------
-- 3. Offers and internal links
-- ---------------------------------------------------------------------------
-- Before the lock and again under it. The same error as a load that does not
-- exist. A company that already negotiates the load goes on.
select pg_temp.patch_function(
  'public.make_offer(uuid, bigint, text, uuid, uuid)',
  $f$        l.status in ('published', 'negotiating')
        or exists ($f$,
  $t$        (l.status in ('published', 'negotiating') and public.load_reaches_company(l.id, v_carrier_id))
        or exists ($t$, 1);
select pg_temp.patch_function(
  'public.make_offer(uuid, bigint, text, uuid, uuid)',
  $f$  if v_load.pickup_window_end <= clock_timestamp() then$f$,
  $t$  if v_negotiation.id is null and not public.load_reaches_company(v_load.id, v_carrier_id) then
    raise exception 'load not found' using errcode = '42501';
  end if;
  if v_load.pickup_window_end <= clock_timestamp() then$t$, 1);

select pg_temp.patch_function(
  'public.create_share_link(public.share_link_kind, uuid, uuid, integer)',
  $f$             l.status in ('published', 'negotiating')
             or exists ($f$,
  $t$             (l.status in ('published', 'negotiating') and public.load_reaches_company(l.id, v_company_id))
             or exists ($t$, 1);

-- A link the company made while the load reached it stops opening when it no
-- longer does, unless the company negotiates it. A company that is no longer
-- approved still opens its own links, without the way to offer (71_access_audit).
select pg_temp.patch_function(
  'public.open_internal_share(text)',
  $f$    and (l.carrier_company_id is null or l.carrier_company_id = v_link.company_id);$f$,
  $t$    and (l.carrier_company_id is null or l.carrier_company_id = v_link.company_id)
    and (
      not public.is_company_approved()
      or public.load_reaches_company(l.id, v_link.company_id)
      or exists (select 1 from public.negotiations n
                 where n.load_id = l.id and n.carrier_company_id = v_link.company_id)
    );$t$, 1);

-- ---------------------------------------------------------------------------
-- 4. Suggestions, return loads and notices: match_pairs
-- ---------------------------------------------------------------------------
-- A load that asks for a truck is matched by the rule; one from before N2, by
-- its unit_type as before, and the rule still says whether its company
-- receives loads.
select pg_temp.patch_function(
  'public.match_pairs(uuid, uuid, numeric, uuid)',
  $f$   and l.unit_type = s.unit_type
$f$,
  $t$   and (l.truck_type is not null or l.unit_type = s.unit_type)
$t$, 1);
select pg_temp.patch_function(
  'public.match_pairs(uuid, uuid, numeric, uuid)',
  $f$  where not exists (
    select 1 from public.negotiations n where n.load_id = l.id and n.carrier_company_id = s.company_id
  )$f$,
  $t$  where not exists (
    select 1 from public.negotiations n where n.load_id = l.id and n.carrier_company_id = s.company_id
  )
  and exists (
    select 1 from public.load_unit_matches(l.id, s.company_id) m
    where m.vehicle_id is null or m.vehicle_id = s.id
  )$t$, 1);

-- ---------------------------------------------------------------------------
-- 5. How many companies a load reaches, for Logística
-- ---------------------------------------------------------------------------
-- Only counts: which companies is not said. Also for a load being quoted, to
-- know it before publishing.
create function public.logistics_load_reach(p_load_id uuid)
returns table (companies integer, incomplete integer, carriers integer)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if (select auth.uid()) is null then
    raise exception 'not authenticated' using errcode = '42501';
  end if;
  if not (public.is_admin() or public.is_logistics() or public.has_logistics_permission('loads.view')) then
    raise exception 'only Logística reads the reach of a load' using errcode = '42501';
  end if;
  if not exists (select 1 from public.loads l where l.id = p_load_id and l.brokered and l.archived_at is null) then
    return;
  end if;
  return query
  select count(*)::integer,
         count(*) filter (where r.missing > 0)::integer,
         (select count(*)::integer from public.companies c
          where c.type = 'carrier' and c.status = 'approved' and c.archived_at is null)
  from (
    select m.company_id, min(cardinality(m.missing)) as missing
    from public.load_unit_matches(p_load_id, null) m
    group by m.company_id
  ) r;
end;
$$;

comment on function public.logistics_load_reach(uuid) is
  'N3: how many approved carriers a brokered load reaches (companies), how many of them only because their data is incomplete, and how many carriers there are.';

revoke all on function public.logistics_load_reach(uuid) from public, anon;
grant execute on function public.logistics_load_reach(uuid) to authenticated;
