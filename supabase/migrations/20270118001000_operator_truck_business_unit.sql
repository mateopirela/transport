-- Q2 · The truck of an operator (vehicles.current_operator_id, B04)
--
-- The carrier's web now sets who drives each unit. The column, its foreign key
-- (same company), its grants and vehicles_update (the Gerente, or the
-- Coordinador of the unit's business unit) were there since B04 and G1a. What
-- nothing checked was the business unit of the operator: a plain update could
-- give a unit to an operator of another one, whom the coordinator does not even
-- see. move_vehicle_to_unit and move_operator_to_unit (G4) already keep both
-- together; this trigger holds the writes of the clients to the same rule.
--
-- Only a new assignment is checked, so units already saved can still be edited.
-- After the row, once RLS accepted the write and the default business unit of a
-- new unit (G1a) is in place. security definer because a Coordinador cannot
-- read the operators of other business units, and an operator they cannot see
-- is exactly the one to refuse. It answers nothing about other companies: those
-- are refused by vehicles_current_operator_fkey.
--
-- FOR SHARE, as in vehicles_check_operator: a move of the same operator
-- (move_operator_to_unit locks the row) and an assignment go one after the
-- other, and the second one sees what the first one left.
--
-- Revert: drop the trigger and the function. No data changes.
create function public.vehicles_check_operator_business_unit()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_company_id uuid;
  v_business_unit_id uuid;
begin
  if new.current_operator_id is null
     or (tg_op = 'UPDATE' and new.current_operator_id is not distinct from old.current_operator_id) then
    return null;
  end if;
  select o.company_id, o.business_unit_id into v_company_id, v_business_unit_id
  from public.operators o
  where o.id = new.current_operator_id
  for share;
  if v_company_id = new.company_id and v_business_unit_id <> new.business_unit_id then
    raise exception 'operator belongs to another business unit' using errcode = '23514';
  end if;
  return null;
end;
$$;

revoke all on function public.vehicles_check_operator_business_unit() from public, anon, authenticated, service_role;

create trigger vehicles_check_operator_business_unit
after insert or update of current_operator_id on public.vehicles
for each row execute function public.vehicles_check_operator_business_unit();
