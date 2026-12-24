-- Default truck per operator.
--
-- Assumes the existing schema exposes public.companies, public.profiles,
-- public.vehicles (company_id) and public.company_members (company_id, user_id, role).
-- Unassigned operators simply have no row, so there is no nullable column to keep in sync.
-- All writes go through public.assign_operator_truck.

create table public.operator_default_vehicles (
  operator_id uuid primary key references public.profiles (id) on delete cascade,
  company_id uuid not null references public.companies (id) on delete cascade,
  vehicle_id uuid not null references public.vehicles (id) on delete cascade,
  assigned_by uuid references auth.users (id) on delete set null,
  updated_at timestamptz not null default now()
);

create index operator_default_vehicles_company_id_idx
  on public.operator_default_vehicles (company_id);

create index operator_default_vehicles_vehicle_id_idx
  on public.operator_default_vehicles (vehicle_id);

alter table public.operator_default_vehicles enable row level security;

-- Members of the company can read the assignments; nobody writes directly.
create policy operator_default_vehicles_select_company_members
  on public.operator_default_vehicles
  for select
  to authenticated
  using (
    exists (
      select 1
      from public.company_members cm
      where cm.company_id = operator_default_vehicles.company_id
        and cm.user_id = (select auth.uid())
    )
  );

revoke all on public.operator_default_vehicles from anon, authenticated;
grant select on public.operator_default_vehicles to authenticated;

-- Assigns (or clears, when p_vehicle_id is null) the default truck of an operator.
create or replace function public.assign_operator_truck(
  p_operator_id uuid,
  p_vehicle_id uuid default null
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_caller uuid := auth.uid();
  v_company_id uuid;
begin
  if v_caller is null then
    raise exception 'not_authenticated' using errcode = '42501';
  end if;

  if p_operator_id is null then
    raise exception 'operator_required' using errcode = '22023';
  end if;

  -- Caller must be an owner or manager of the company that the operator belongs to.
  select cm.company_id
    into v_company_id
  from public.company_members cm
  where cm.user_id = p_operator_id
    and exists (
      select 1
      from public.company_members caller_cm
      where caller_cm.company_id = cm.company_id
        and caller_cm.user_id = v_caller
        and caller_cm.role in ('owner', 'manager')
    )
  limit 1;

  if v_company_id is null then
    raise exception 'not_authorized' using errcode = '42501';
  end if;

  -- Unassign.
  if p_vehicle_id is null then
    delete from public.operator_default_vehicles
    where operator_id = p_operator_id
      and company_id = v_company_id;
    return;
  end if;

  -- The vehicle must belong to the same company as the operator.
  if not exists (
    select 1
    from public.vehicles v
    where v.id = p_vehicle_id
      and v.company_id = v_company_id
  ) then
    raise exception 'vehicle_not_found' using errcode = 'P0002';
  end if;

  insert into public.operator_default_vehicles (
    operator_id, company_id, vehicle_id, assigned_by, updated_at
  )
  values (p_operator_id, v_company_id, p_vehicle_id, v_caller, now())
  on conflict (operator_id) do update
    set vehicle_id = excluded.vehicle_id,
        company_id = excluded.company_id,
        assigned_by = excluded.assigned_by,
        updated_at = excluded.updated_at;
end;
$$;

revoke all on function public.assign_operator_truck(uuid, uuid) from public, anon;
grant execute on function public.assign_operator_truck(uuid, uuid) to authenticated;