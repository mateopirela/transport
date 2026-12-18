-- Logistics load ownership: responsible per load, mandatory cancel reason,
-- rate/margin limit checks and filter support for the Cargas tab.
--
-- Depends on 20270101090000_logistics_team.sql, which provides:
--   * public.logistics_staff (profile_id, is_primary, active, permissions,
--     max_rate_change_pct, min_margin_pct)
--   * public.logistics_action_log (actor_id, action, entity_type, entity_id, detail)
--   * public.has_logistics_permission(perm text)
--
-- Assumes the existing loads table exposes: id, shipper_id, origin_city,
-- destination_city, pickup_date and status.

-- ---------------------------------------------------------------------------
-- Columns
-- ---------------------------------------------------------------------------

alter table public.loads
  add column if not exists responsible_id uuid references public.profiles (id) on delete set null,
  add column if not exists cancel_reason text,
  add column if not exists cancelled_at timestamptz,
  add column if not exists cancelled_by uuid references public.profiles (id) on delete set null;

-- A cancelled load must carry a reason. NOT VALID keeps historical rows intact
-- while enforcing the rule for every new write.
alter table public.loads
  drop constraint if exists loads_cancel_reason_required;
alter table public.loads
  add constraint loads_cancel_reason_required
  check (status::text <> 'cancelled' or length(btrim(coalesce(cancel_reason, ''))) >= 5)
  not valid;

-- ---------------------------------------------------------------------------
-- Indexes for Cargas filters (responsible, client, origin, destination, date)
-- ---------------------------------------------------------------------------

create index if not exists loads_responsible_id_idx on public.loads (responsible_id);
create index if not exists loads_shipper_id_idx on public.loads (shipper_id);
create index if not exists loads_origin_city_idx on public.loads (origin_city);
create index if not exists loads_destination_city_idx on public.loads (destination_city);
create index if not exists loads_pickup_date_idx on public.loads (pickup_date);
create index if not exists loads_status_pickup_date_idx on public.loads (status, pickup_date);

-- ---------------------------------------------------------------------------
-- View for the Cargas list. security_invoker makes the underlying RLS of
-- loads and profiles apply to the caller. It exposes no pricing or margin data.
-- ---------------------------------------------------------------------------

create or replace view public.logistics_loads_overview
with (security_invoker = true) as
select
  l.*,
  rp.full_name as responsible_name
from public.loads l
left join public.profiles rp on rp.id = l.responsible_id;

revoke all on public.logistics_loads_overview from public, anon;
grant select on public.logistics_loads_overview to authenticated;

-- ---------------------------------------------------------------------------
-- Rate / margin limit guard.
-- Called by the quote and counter-offer RPCs before persisting a price.
-- The primary profile has no limits. A null limit means "no limit".
-- ---------------------------------------------------------------------------

create or replace function public.logistics_enforce_rate_limits(
  p_previous_rate numeric,
  p_new_rate numeric,
  p_client_price numeric
)
returns void
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_staff public.logistics_staff%rowtype;
  v_change_pct numeric;
  v_margin_pct numeric;
begin
  select * into v_staff
  from public.logistics_staff
  where profile_id = auth.uid() and active;

  if not found then
    raise exception 'logistics_access_denied' using errcode = '42501';
  end if;

  if p_new_rate is null or p_new_rate < 0 then
    raise exception 'invalid_rate' using errcode = '22023';
  end if;

  if v_staff.is_primary then
    return;
  end if;

  if v_staff.max_rate_change_pct is not null
     and p_previous_rate is not null
     and p_previous_rate > 0 then
    v_change_pct := abs(p_new_rate - p_previous_rate) / p_previous_rate * 100;
    if v_change_pct > v_staff.max_rate_change_pct then
      raise exception 'rate_change_limit_exceeded' using errcode = 'P0001';
    end if;
  end if;

  if v_staff.min_margin_pct is not null
     and p_client_price is not null
     and p_client_price > 0 then
    v_margin_pct := (p_client_price - p_new_rate) / p_client_price * 100;
    if v_margin_pct < v_staff.min_margin_pct then
      raise exception 'margin_limit_exceeded' using errcode = 'P0001';
    end if;
  end if;
end;
$$;

revoke all on function public.logistics_enforce_rate_limits(numeric, numeric, numeric) from public, anon;
grant execute on function public.logistics_enforce_rate_limits(numeric, numeric, numeric) to authenticated;

-- Validation entry point used by the quote / counter-offer RPCs. It requires
-- the `loads` permission and applies the limits of the acting employee.
create or replace function public.logistics_validate_quote(
  p_load_id uuid,
  p_previous_rate numeric,
  p_new_rate numeric,
  p_client_price numeric
)
returns void
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if not public.has_logistics_permission('loads') then
    raise exception 'logistics_permission_denied' using errcode = '42501';
  end if;

  if not exists (select 1 from public.loads where id = p_load_id) then
    raise exception 'load_not_found' using errcode = 'P0002';
  end if;

  perform public.logistics_enforce_rate_limits(p_previous_rate, p_new_rate, p_client_price);
end;
$$;

revoke all on function public.logistics_validate_quote(uuid, numeric, numeric, numeric) from public, anon;
grant execute on function public.logistics_validate_quote(uuid, numeric, numeric, numeric) to authenticated;

-- ---------------------------------------------------------------------------
-- assign_load_responsible
-- ---------------------------------------------------------------------------

create or replace function public.assign_load_responsible(
  p_load_id uuid,
  p_responsible_id uuid
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_previous uuid;
  v_target public.logistics_staff%rowtype;
begin
  if not public.has_logistics_permission('loads') then
    raise exception 'logistics_permission_denied' using errcode = '42501';
  end if;

  select responsible_id into v_previous
  from public.loads
  where id = p_load_id
  for update;

  if not found then
    raise exception 'load_not_found' using errcode = 'P0002';
  end if;

  if p_responsible_id is not null then
    select * into v_target
    from public.logistics_staff
    where profile_id = p_responsible_id and active;

    if not found
       or not (v_target.is_primary or coalesce((v_target.permissions ->> 'loads')::boolean, false)) then
      raise exception 'invalid_responsible' using errcode = '22023';
    end if;
  end if;

  update public.loads
  set responsible_id = p_responsible_id
  where id = p_load_id;

  insert into public.logistics_action_log (actor_id, action, entity_type, entity_id, detail)
  values (
    auth.uid(),
    'load.assign_responsible',
    'load',
    p_load_id,
    jsonb_build_object('previous_responsible_id', v_previous, 'responsible_id', p_responsible_id)
  );
end;
$$;

revoke all on function public.assign_load_responsible(uuid, uuid) from public, anon;
grant execute on function public.assign_load_responsible(uuid, uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- cancel_load: now requires a reason and records it in the action log.
-- The previous single-argument version is replaced.
-- ---------------------------------------------------------------------------

drop function if exists public.cancel_load(uuid);

create or replace function public.cancel_load(
  p_load_id uuid,
  p_reason text
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_status text;
  v_reason text := btrim(coalesce(p_reason, ''));
begin
  if not public.has_logistics_permission('loads') then
    raise exception 'logistics_permission_denied' using errcode = '42501';
  end if;

  if length(v_reason) < 5 then
    raise exception 'cancel_reason_required' using errcode = '22023';
  end if;

  select status::text into v_status
  from public.loads
  where id = p_load_id
  for update;

  if not found then
    raise exception 'load_not_found' using errcode = 'P0002';
  end if;

  if v_status in ('cancelled', 'completed', 'delivered') then
    raise exception 'load_not_cancellable' using errcode = 'P0001';
  end if;

  update public.loads
  set status = 'cancelled',
      cancel_reason = v_reason,
      cancelled_at = now(),
      cancelled_by = auth.uid()
  where id = p_load_id;

  insert into public.logistics_action_log (actor_id, action, entity_type, entity_id, detail)
  values (
    auth.uid(),
    'load.cancel',
    'load',
    p_load_id,
    jsonb_build_object('previous_status', v_status, 'reason', v_reason)
  );
end;
$$;

revoke all on function public.cancel_load(uuid, text) from public, anon;
grant execute on function public.cancel_load(uuid, text) to authenticated;