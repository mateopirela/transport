-- Logística-only publishing.
--
-- Assumptions about the existing schema (adjust the names if they differ):
--   * public.loads(id, shipper_id, status, weight_kg, equipment_type,
--     trailer_length_ft, trailer_axles, tractor_axles, extra_requirements,
--     manager_notes, ...) from 20270101000000_client_load_requirements.sql
--   * public.load_quotes(load_id, status, ...) from 20270101000100_logistics_quotes.sql
--   * public.vehicles(id, company_id, equipment_type, trailer_length_ft,
--     trailer_axles, tractor_axles, capacity_kg, plates)
--   * public.trips(id, load_id, company_id, vehicle_id, operator_id, status)
--   * public.company_members(user_id, company_id, role) with role in
--     ('manager', 'coordinator', 'operator')
--   * public.companies(id, name), public.profiles(id, full_name)
--   * public.is_logistics_staff() returns boolean (JP owner profile + authorised
--     employees), defined in the quotes migration.
--
-- If loads.status is a text column with a CHECK constraint instead of an enum,
-- add 'pending_logistics' to that constraint in the block that owns the column.

-- ---------------------------------------------------------------------------
-- 1. Status 'pending_logistics' (enum case only)
-- ---------------------------------------------------------------------------
do $$
declare
  v_type_schema text;
  v_type_name text;
begin
  select tn.nspname, t.typname
    into v_type_schema, v_type_name
  from pg_attribute a
  join pg_class c on c.oid = a.attrelid
  join pg_namespace n on n.oid = c.relnamespace
  join pg_type t on t.oid = a.atttypid
  join pg_namespace tn on tn.oid = t.typnamespace
  where n.nspname = 'public'
    and c.relname = 'loads'
    and a.attname = 'status'
    and t.typtype = 'e';

  if v_type_name is not null then
    execute format(
      'alter type %I.%I add value if not exists %L',
      v_type_schema, v_type_name, 'pending_logistics'
    );
  end if;
end
$$;

-- ---------------------------------------------------------------------------
-- 2. Helper functions (security definer, fixed search_path)
-- ---------------------------------------------------------------------------

-- True when the current user belongs to any carrier company.
create or replace function public.is_carrier_member()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.company_members m
    where m.user_id = auth.uid()
  );
$$;

-- Full compatibility between a vehicle and the load requirements: type, size,
-- axle configuration (tractor and trailer) and capacity versus weight.
-- A requirement left null on the load means "no restriction".
create or replace function public.vehicle_compatible_with_load(
  p_vehicle_id uuid,
  p_load_id uuid
)
returns boolean
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_ok boolean;
begin
  select
    (l.equipment_type is null or v.equipment_type::text = l.equipment_type::text)
    and (l.trailer_length_ft is null or v.trailer_length_ft = l.trailer_length_ft)
    and (l.trailer_axles is null or v.trailer_axles = l.trailer_axles)
    and (l.tractor_axles is null or v.tractor_axles = l.tractor_axles)
    and (l.weight_kg is null or v.capacity_kg >= l.weight_kg)
  into v_ok
  from public.vehicles v, public.loads l
  where v.id = p_vehicle_id
    and l.id = p_load_id;

  return coalesce(v_ok, false);
end;
$$;

-- A carrier user can see a load when:
--   * it is assigned to a trip of their company (or they are the operator), or
--   * it is published AND the company (manager/coordinator) has a compatible
--     unit in its fleet.
create or replace function public.carrier_can_see_load(p_load_id uuid)
returns boolean
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if auth.uid() is null then
    return false;
  end if;

  if exists (
    select 1
    from public.trips t
    left join public.company_members m
      on m.company_id = t.company_id and m.user_id = auth.uid()
    where t.load_id = p_load_id
      and (m.user_id is not null or t.operator_id = auth.uid())
  ) then
    return true;
  end if;

  return exists (
    select 1
    from public.loads l
    join public.vehicles v on true
    join public.company_members m
      on m.company_id = v.company_id
     and m.user_id = auth.uid()
     and m.role in ('manager', 'coordinator')
    where l.id = p_load_id
      and l.status::text = 'published'
      and public.vehicle_compatible_with_load(v.id, l.id)
  );
end;
$$;

-- True when the current user is the manager of the company contracted for the load.
create or replace function public.is_contracted_manager_for_load(p_load_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.trips t
    join public.company_members m
      on m.company_id = t.company_id
     and m.user_id = auth.uid()
     and m.role = 'manager'
    where t.load_id = p_load_id
  );
$$;

revoke all on function public.is_carrier_member() from public, anon;
revoke all on function public.vehicle_compatible_with_load(uuid, uuid) from public, anon;
revoke all on function public.carrier_can_see_load(uuid) from public, anon;
revoke all on function public.is_contracted_manager_for_load(uuid) from public, anon;
grant execute on function public.is_carrier_member() to authenticated;
grant execute on function public.vehicle_compatible_with_load(uuid, uuid) to authenticated;
grant execute on function public.carrier_can_see_load(uuid) to authenticated;
grant execute on function public.is_contracted_manager_for_load(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- 3. Carrier visibility on loads (restrictive policy)
--    Combined with every existing permissive policy using AND, so a carrier
--    user never reads an unpublished or incompatible load, regardless of the
--    legacy policies or the direct_publishing setting.
-- ---------------------------------------------------------------------------
alter table public.loads enable row level security;

drop policy if exists loads_carrier_published_compatible_only on public.loads;
create policy loads_carrier_published_compatible_only
  on public.loads
  as restrictive
  for select
  to authenticated
  using (
    public.is_logistics_staff()
    or not public.is_carrier_member()
    or public.carrier_can_see_load(id)
  );

-- ---------------------------------------------------------------------------
-- 4. Shipper loads enter 'pending_logistics' and are published only by
--    Logística after an accepted quote. The direct_publishing setting is
--    ignored for shipper loads: this trigger does not read it.
-- ---------------------------------------------------------------------------
create or replace function public.enforce_logistics_only_publishing()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_is_staff boolean;
begin
  -- Service role / internal jobs (no JWT user) are not restricted here.
  if auth.uid() is null then
    return new;
  end if;

  v_is_staff := public.is_logistics_staff();

  if tg_op = 'INSERT' then
    if not v_is_staff then
      -- Whatever the client sends, the load waits for Logística.
      new.status := 'pending_logistics';
      return new;
    end if;
  end if;

  if new.status::text = 'published'
     and (tg_op = 'INSERT' or old.status::text is distinct from 'published') then
    if not v_is_staff then
      raise exception 'Only Logística can publish loads'
        using errcode = '42501';
    end if;

    if new.shipper_id is not null
       and not exists (
         select 1
         from public.load_quotes q
         where q.load_id = new.id
           and q.status::text = 'accepted'
       ) then
      raise exception 'The client must accept the quote before the load is published'
        using errcode = 'P0001';
    end if;
  end if;

  return new;
end;
$$;

drop trigger if exists loads_logistics_only_publishing on public.loads;
create trigger loads_logistics_only_publishing
  before insert or update of status on public.loads
  for each row
  execute function public.enforce_logistics_only_publishing();

-- ---------------------------------------------------------------------------
-- 5. manager_notes: not readable straight from the table.
--    Column-level SELECT is granted on every column except manager_notes;
--    the notes are exposed through the views below, only to Logística and the
--    contracted company's manager. Write privileges are untouched.
--    NOTE: queries must select explicit columns (no `select *`), and columns
--    added to loads later need an explicit column grant.
-- ---------------------------------------------------------------------------
do $$
declare
  v_cols text;
begin
  select string_agg(quote_ident(column_name), ', ' order by ordinal_position)
    into v_cols
  from information_schema.columns
  where table_schema = 'public'
    and table_name = 'loads'
    and column_name <> 'manager_notes';

  execute 'revoke select on public.loads from anon, authenticated';
  execute format('grant select (%s) on public.loads to authenticated', v_cols);
end
$$;

-- ---------------------------------------------------------------------------
-- 6. Carrier-facing view of requirements for published/compatible/assigned loads.
--    Runs with the owner's privileges (it must read manager_notes) and filters
--    rows itself. No client data and no rates are exposed here.
-- ---------------------------------------------------------------------------
drop view if exists public.carrier_load_requirements;
create view public.carrier_load_requirements as
select
  l.id as load_id,
  l.status,
  l.equipment_type,
  l.trailer_length_ft,
  l.trailer_axles,
  l.tractor_axles,
  l.extra_requirements,
  l.loading_minutes,
  l.unloading_minutes,
  l.include_tolls,
  l.toll_estimate_cents,
  l.declared_value_cents,
  l.insurance_requirements,
  case
    when public.is_logistics_staff()
      or public.is_contracted_manager_for_load(l.id)
    then l.manager_notes
    else null
  end as manager_notes
from public.loads l
where public.is_logistics_staff()
   or public.carrier_can_see_load(l.id);

revoke all on public.carrier_load_requirements from public, anon;
grant select on public.carrier_load_requirements to authenticated;

-- ---------------------------------------------------------------------------
-- 7. Trip view for manager, coordinator and operator: extra_requirements for
--    all of them, manager_notes only for the manager of the contracted company.
-- ---------------------------------------------------------------------------
drop view if exists public.carrier_trip_requirements;
create view public.carrier_trip_requirements as
select
  t.id as trip_id,
  t.load_id,
  t.company_id,
  l.extra_requirements,
  l.loading_minutes,
  l.unloading_minutes,
  l.include_tolls,
  l.toll_estimate_cents,
  l.declared_value_cents,
  l.insurance_requirements,
  case
    when public.is_logistics_staff()
      or exists (
        select 1
        from public.company_members mm
        where mm.company_id = t.company_id
          and mm.user_id = auth.uid()
          and mm.role = 'manager'
      )
    then l.manager_notes
    else null
  end as manager_notes
from public.trips t
join public.loads l on l.id = t.load_id
where public.is_logistics_staff()
   or t.operator_id = auth.uid()
   or exists (
     select 1
     from public.company_members m
     where m.company_id = t.company_id
       and m.user_id = auth.uid()
   );

revoke all on public.carrier_trip_requirements from public, anon;
grant select on public.carrier_trip_requirements to authenticated;

-- ---------------------------------------------------------------------------
-- 8. Truck details for the client, only after assignment.
-- ---------------------------------------------------------------------------
create or replace function public.client_get_assigned_truck(p_load_id uuid)
returns table (
  trip_id uuid,
  trip_status text,
  equipment_type text,
  trailer_length_ft integer,
  trailer_axles integer,
  tractor_axles integer,
  plates text,
  company_name text,
  operator_name text
)
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if auth.uid() is null then
    raise exception 'Not authenticated' using errcode = '28000';
  end if;

  if not exists (
    select 1
    from public.loads l
    where l.id = p_load_id
      and l.shipper_id = auth.uid()
  ) then
    raise exception 'Load not found' using errcode = '42501';
  end if;

  return query
  select
    t.id,
    t.status::text,
    v.equipment_type::text,
    v.trailer_length_ft::integer,
    v.trailer_axles::integer,
    v.tractor_axles::integer,
    v.plates::text,
    c.name::text,
    p.full_name::text
  from public.trips t
  join public.vehicles v on v.id = t.vehicle_id
  join public.companies c on c.id = t.company_id
  left join public.profiles p on p.id = t.operator_id
  where t.load_id = p_load_id;
end;
$$;

revoke all on function public.client_get_assigned_truck(uuid) from public, anon;
grant execute on function public.client_get_assigned_truck(uuid) to authenticated;

comment on function public.client_get_assigned_truck(uuid) is
  'Truck details (type, size, plates, company, operator) for the load owner; returns rows only once a trip is assigned.';