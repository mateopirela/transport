-- L6 · Camiones disponibles (L-D1, docs/plan-logistica.md §2).
--
-- What Logística reads in Cargas about the trucks the carriers marked as free:
-- one read-only RPC, logistics_available_trucks. It never opens
-- vehicle_availability, vehicles or companies (plan §0.2.3), and it returns only
-- what the matrix of §1.2 allows: the kind and body of the unit, its capacity,
-- the city and state where it is free (not the point), from when, and the name
-- of the carrier company. No plate, VIN, fleet number, model year, operator,
-- features or ids of the unit or the company.
--
-- A unit counts as available only if it could take a load: its availability is
-- active and it clears the document, owner-operator and release gates that
-- match_pairs applies, so a unit blocked after it was marked free is not listed.
--
-- Who: the principal (is_logistics) and an employee with loads.view
-- (has_logistics_permission); both need aal2 through those helpers. Nobody
-- else, the admin included (the admin has its own screens).
--
-- To revert: drop the function. Nothing else changes.

create function public.logistics_available_trucks(
  p_unit_type public.unit_type default null,
  p_location text default null,
  p_limit integer default 25,
  p_offset integer default 0
)
returns table (
  kind public.vehicle_kind,
  unit_type public.unit_type,
  capacity_kg integer,
  city text,
  state text,
  available_from timestamptz,
  company_name text,
  total_count bigint
)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_limit integer := least(greatest(coalesce(p_limit, 25), 1), 100);
  v_offset integer := greatest(coalesce(p_offset, 0), 0);
  -- The text filter matches a part of the city or state; the wildcards of LIKE are literal.
  v_location text := nullif(btrim(p_location), '');
begin
  if (select auth.uid()) is null then
    raise exception 'not authenticated' using errcode = '42501';
  end if;
  if not (public.is_logistics() or public.has_logistics_permission('loads.view')) then
    raise exception 'only Logística reads the available trucks' using errcode = '42501';
  end if;
  if char_length(coalesce(v_location, '')) > 100 then
    raise exception 'filter is too long' using errcode = '22023';
  end if;

  return query
  select v.kind, v.unit_type, v.capacity_kg, a.city, a.state, a.available_from, c.legal_name,
         count(*) over ()
  from public.vehicle_availability a
  join public.vehicles v on v.id = a.vehicle_id
  join public.companies c on c.id = a.company_id
  where a.archived_at is null
    and v.archived_at is null
    and c.archived_at is null
    and c.status = 'approved'
    -- The same gate as matching (match_pairs): a unit whose required documents are missing or
    -- expired, whose owner-operator is not ready or that waits to be released cannot take a load,
    -- whatever its availability row says.
    and not exists (select 1 from public.vehicle_missing_requirements(v.id))
    and public.owner_operator_ready(c.id)
    and not public.vehicle_pending_release(v.id)
    and (p_unit_type is null or v.unit_type = p_unit_type)
    and (v_location is null
         or (a.city || ' ' || a.state) ilike '%' || replace(replace(replace(v_location, '\', '\\'), '%', '\%'), '_', '\_') || '%')
  order by a.available_from, c.legal_name, a.id
  limit v_limit offset v_offset;
end;
$$;

comment on function public.logistics_available_trucks(public.unit_type, text, integer, integer) is
  'L6: the units the carriers marked as available, without private fleet data (no plate, operator or ids). Read-only; the principal and employees with loads.view.';

revoke all on function public.logistics_available_trucks(public.unit_type, text, integer, integer)
  from public, anon;
grant execute on function public.logistics_available_trucks(public.unit_type, text, integer, integer)
  to authenticated;
