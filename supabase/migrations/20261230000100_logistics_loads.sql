-- L4 · Cargas: operación (L-D1, L-D3, L-D6, docs/plan-logistica.md).
--
--   * The client rejects the quote: reject_brokered_quote. The quote goes to
--     `rejected` (with the client's optional reason), the load stays a draft
--     and admin_quote_brokered_load can quote it again. Logística and the
--     admins are told (brokered_quote_rejected).
--   * Logística cancels a load with a mandatory reason: logistics_cancel_load
--     (the principal, or an employee with loads.cancel). Before it is
--     contracted (draft, published, negotiating) and only a brokered load, with
--     the same effect on the pending offers as cancel_load. cancel_load itself
--     is unchanged: it stays the client's and the admin's.
--   * What Cargas reads, as RPCs (no table is opened, plan §0.2.3): the list
--     with its filters (logistics_loads), the load's data with its trip
--     (logistics_load_facts) and its offers (logistics_load_offers). Only the
--     principal and an employee with loads.view; both prices are theirs to see
--     (matrix §1.2), the client and the carrier still see only their own.
--   * To revert: drop these functions and the two columns; the enum values stay.

-- ---------------------------------------------------------------------------
-- load_client_prices: the rejection
-- ---------------------------------------------------------------------------
alter table public.load_client_prices
  add column rejected_at timestamptz,
  add column rejection_reason text constraint load_client_prices_rejection_reason_length
    check (char_length(rejection_reason) <= 1000),
  add constraint load_client_prices_rejected check ((status = 'rejected') = (rejected_at is not null));

comment on column public.load_client_prices.rejected_at is
  'When the client rejected the quote (L4); null unless the status is rejected. A new quote clears it (audit_log keeps the history).';

-- ---------------------------------------------------------------------------
-- RPC: the client rejects the price Transport quoted (the one it saw: if
-- Logística changed it meanwhile, it fails and the client sees the new one).
-- Only while the load is a draft with a quote waiting.
-- ---------------------------------------------------------------------------
create function public.reject_brokered_quote(
  p_load_id uuid,
  p_client_price_cents bigint,
  p_reason text default null
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_load public.loads;
  v_quote public.load_client_prices;
  v_reason text := nullif(btrim(p_reason), '');
begin
  select * into v_load from public.loads
  where id = p_load_id and shipper_company_id = public.auth_shipper_company_id() and brokered and archived_at is null
  for update;
  if not found then
    raise exception 'load not found' using errcode = '42501';
  end if;
  select * into v_quote from public.load_client_prices where load_id = v_load.id for update;
  if char_length(v_reason) > 1000 then
    raise exception 'reason is too long' using errcode = '22023';
  end if;
  if v_load.status <> 'draft' or v_quote.status <> 'quoted' then
    raise exception 'there is no quote to reject' using errcode = '55000';
  end if;
  if p_client_price_cents is distinct from v_quote.client_price_cents then
    raise exception 'the quote changed' using errcode = '55000';
  end if;

  update public.load_client_prices
  set status = 'rejected', rejected_at = now(), rejection_reason = v_reason
  where id = v_quote.id;

  -- The admins and Logística: the principal and the employees who read loads.
  insert into public.notifications (user_id, type, data)
  select r.user_id, 'brokered_quote_rejected',
         jsonb_build_object('amountCents', v_quote.client_price_cents, 'brokered', true)
           || public.load_route_data(v_load.id)
           || case when v_reason is null then '{}'::jsonb else jsonb_build_object('reason', v_reason) end
  from (
    select p.id as user_id from public.profiles p where p.role = 'admin'
    union
    select u from public.logistics_recipients('loads.view') u
  ) r;
end;
$$;

revoke all on function public.reject_brokered_quote(uuid, bigint, text) from public, anon;
grant execute on function public.reject_brokered_quote(uuid, bigint, text) to authenticated;

-- Same as W2 (20261211000200_logistics.sql), except a quote the client rejected
-- can be quoted again (it goes back to `quoted`, and the client is told even if
-- the price is the same).
create or replace function public.admin_quote_brokered_load(
  p_load_id uuid,
  p_client_price_cents bigint,
  p_carrier_price_cents bigint
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_load public.loads;
  v_quote public.load_client_prices;
begin
  if not (public.is_admin() or public.is_logistics()) then
    raise exception 'only admins and logistics quote brokered loads' using errcode = '42501';
  end if;
  if p_client_price_cents is null or p_client_price_cents <= 0 or p_client_price_cents > 10000000000
     or p_carrier_price_cents is null or p_carrier_price_cents <= 0 or p_carrier_price_cents > 10000000000 then
    raise exception 'invalid quote: prices out of range' using errcode = '22023';
  end if;
  if p_carrier_price_cents > p_client_price_cents then
    raise exception 'invalid quote: the carrier price cannot be over the client price' using errcode = '22023';
  end if;

  select * into v_load from public.loads where id = p_load_id and brokered and archived_at is null for update;
  if not found then
    raise exception 'load not found' using errcode = 'P0002';
  end if;
  select * into v_quote from public.load_client_prices where load_id = v_load.id for update;
  if v_load.pickup_window_end <= clock_timestamp() then
    raise exception 'pickup window already ended' using errcode = '55000';
  end if;

  if v_load.status = 'draft' and v_quote.status in ('requested', 'quoted', 'rejected') then
    update public.loads set proposed_price_cents = p_carrier_price_cents where id = v_load.id;
    update public.load_client_prices
    set status = 'quoted', client_price_cents = p_client_price_cents, quoted_at = now(), quoted_by = (select auth.uid()),
        rejected_at = null, rejection_reason = null
    where id = v_quote.id;
    if v_quote.client_price_cents is distinct from p_client_price_cents or v_quote.status = 'rejected' then
      perform public.notify_company(
        v_load.shipper_company_id, 'shipper', 'brokered_load_quoted',
        jsonb_build_object('amountCents', p_client_price_cents) || public.load_route_data(v_load.id)
      );
    end if;
  elsif v_load.status in ('published', 'negotiating') and v_quote.status = 'approved' then
    if p_client_price_cents <> v_quote.client_price_cents then
      raise exception 'the client already approved its price' using errcode = '55000';
    end if;
    update public.loads set proposed_price_cents = p_carrier_price_cents
    where id = v_load.id and proposed_price_cents <> p_carrier_price_cents;
  else
    raise exception 'cannot quote a load in status %', v_load.status using errcode = '55000';
  end if;
end;
$$;

revoke all on function public.admin_quote_brokered_load(uuid, bigint, bigint) from public, anon;
grant execute on function public.admin_quote_brokered_load(uuid, bigint, bigint) to authenticated;

-- ---------------------------------------------------------------------------
-- RPC: Logística cancels a brokered load before it is contracted (draft,
-- published or negotiating -> cancelled), with a mandatory reason. The
-- principal, or an employee with loads.cancel. Pending offers are closed as
-- rejected, as cancel_load does. The loads trigger audits who did it.
-- ---------------------------------------------------------------------------
create function public.logistics_cancel_load(p_load_id uuid, p_reason text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_load public.loads;
  v_reason text := nullif(btrim(p_reason), '');
begin
  if (select auth.uid()) is null then
    raise exception 'not authenticated' using errcode = '42501';
  end if;
  if not (public.is_logistics() or public.has_logistics_permission('loads.cancel')) then
    raise exception 'not allowed to cancel a load' using errcode = '42501';
  end if;
  if v_reason is null then
    raise exception 'a reason is required' using errcode = '22023';
  end if;
  if char_length(v_reason) > 1000 then
    raise exception 'reason is too long' using errcode = '22023';
  end if;

  select * into v_load from public.loads
  where id = p_load_id and brokered and archived_at is null
  for update;
  if not found then
    raise exception 'load not found' using errcode = 'P0002';
  end if;
  if v_load.status not in ('draft', 'published', 'negotiating') then
    raise exception 'cannot cancel a load in status %', v_load.status using errcode = '55000';
  end if;

  update public.offers
  set status = 'rejected', status_reason = 'load_cancelled', responded_by = (select auth.uid()), responded_at = now()
  where load_id = v_load.id and status = 'pending';

  update public.loads
  set status = 'cancelled', cancelled_at = now(), cancellation_reason = v_reason
  where id = v_load.id;
end;
$$;

revoke all on function public.logistics_cancel_load(uuid, text) from public, anon;
grant execute on function public.logistics_cancel_load(uuid, text) to authenticated;

-- ---------------------------------------------------------------------------
-- RPC: the loads of Cargas, with their filters. One row per brokered load with
-- both prices (matrix §1.2: loads.view sees them), the person in charge and the
-- client's rejection. total_count is the size of the whole filtered list, for
-- the pager. Filters (all optional): the load status and quote status lists
-- (the stage of the screen), the client's name, the person in charge (or none),
-- the origin and the destination (city or state) and the pickup date.
-- ---------------------------------------------------------------------------
create function public.logistics_loads(
  p_load_statuses public.load_status[] default null,
  p_quote_statuses public.brokered_quote_status[] default null,
  p_shipper text default null,
  p_responsible_id uuid default null,
  p_unassigned boolean default false,
  p_origin text default null,
  p_destination text default null,
  p_pickup_from date default null,
  p_pickup_to date default null,
  p_load_id uuid default null,
  p_limit integer default 25,
  p_offset integer default 0
)
returns table (
  load_id uuid,
  load_status public.load_status,
  quote_status public.brokered_quote_status,
  shipper_company_id uuid,
  shipper_name text,
  origin_city text,
  destination_city text,
  pickup_window_start timestamptz,
  pickup_window_end timestamptz,
  target_price_cents bigint,
  client_price_cents bigint,
  carrier_price_cents bigint,
  agreed_price_cents bigint,
  pending_offers bigint,
  requested_at timestamptz,
  responsible_id uuid,
  rejected_at timestamptz,
  rejection_reason text,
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
  -- Text filters match a part of the name; the wildcards of LIKE are literal.
  v_shipper text := nullif(btrim(p_shipper), '');
  v_origin text := nullif(btrim(p_origin), '');
  v_destination text := nullif(btrim(p_destination), '');
begin
  if (select auth.uid()) is null then
    raise exception 'not authenticated' using errcode = '42501';
  end if;
  if not (public.is_logistics() or public.has_logistics_permission('loads.view')) then
    raise exception 'only Logística reads the loads' using errcode = '42501';
  end if;
  if char_length(coalesce(v_shipper, '')) > 100 or char_length(coalesce(v_origin, '')) > 100
     or char_length(coalesce(v_destination, '')) > 100 then
    raise exception 'filter is too long' using errcode = '22023';
  end if;

  return query
  select l.id, l.status, p.status, l.shipper_company_id, c.legal_name, l.origin_city, l.destination_city,
         l.pickup_window_start, l.pickup_window_end,
         p.target_price_cents, p.client_price_cents, nullif(l.proposed_price_cents, 0), l.agreed_price_cents,
         (select count(*) from public.offers o where o.load_id = l.id and o.status = 'pending' and o.side = 'carrier'),
         p.created_at, r.responsible_id, p.rejected_at, p.rejection_reason,
         count(*) over ()
  from public.loads l
  join public.load_client_prices p on p.load_id = l.id
  join public.companies c on c.id = l.shipper_company_id
  left join public.load_responsibles r on r.load_id = l.id
  where l.brokered and l.archived_at is null
    and (p_load_id is null or l.id = p_load_id)
    and (p_load_statuses is null or l.status = any (p_load_statuses))
    and (p_quote_statuses is null or p.status = any (p_quote_statuses))
    and (v_shipper is null
         or c.legal_name ilike '%' || replace(replace(replace(v_shipper, '\', '\\'), '%', '\%'), '_', '\_') || '%')
    and (p_responsible_id is null or r.responsible_id = p_responsible_id)
    and (not coalesce(p_unassigned, false) or r.load_id is null)
    and (v_origin is null
         or (l.origin_city || ' ' || l.origin_state) ilike '%' || replace(replace(replace(v_origin, '\', '\\'), '%', '\%'), '_', '\_') || '%')
    and (v_destination is null
         or (l.destination_city || ' ' || l.destination_state) ilike '%' || replace(replace(replace(v_destination, '\', '\\'), '%', '\%'), '_', '\_') || '%')
    and (p_pickup_from is null or (l.pickup_window_start at time zone 'America/Mexico_City')::date >= p_pickup_from)
    and (p_pickup_to is null or (l.pickup_window_start at time zone 'America/Mexico_City')::date <= p_pickup_to)
  order by (p.status in ('requested', 'rejected')) desc, l.pickup_window_start, l.id
  limit v_limit offset v_offset;
end;
$$;

revoke all on function public.logistics_loads(
  public.load_status[], public.brokered_quote_status[], text, uuid, boolean, text, text, date, date, uuid, integer, integer
) from public, anon;
grant execute on function public.logistics_loads(
  public.load_status[], public.brokered_quote_status[], text, uuid, boolean, text, text, date, date, uuid, integer, integer
) to authenticated;

-- ---------------------------------------------------------------------------
-- RPC: the data of one brokered load and its trip, for its detail.
-- ---------------------------------------------------------------------------
create function public.logistics_load_facts(p_load_id uuid)
returns table (
  id uuid,
  origin_address text,
  origin_city text,
  origin_state text,
  destination_address text,
  destination_city text,
  destination_state text,
  pickup_window_start timestamptz,
  pickup_window_end timestamptz,
  delivery_window_start timestamptz,
  delivery_window_end timestamptz,
  cargo_type public.cargo_type,
  description text,
  weight_kg numeric,
  volume_m3 numeric,
  unit_type public.unit_type,
  special_requirements public.special_requirement[],
  notes text,
  cancellation_reason text,
  trip_id uuid,
  trip_status public.trip_status,
  trip_carrier_name text,
  trip_estimated_unload_end_at timestamptz,
  trip_delivered_at timestamptz
)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
begin
  if (select auth.uid()) is null then
    raise exception 'not authenticated' using errcode = '42501';
  end if;
  if not (public.is_logistics() or public.has_logistics_permission('loads.view')) then
    raise exception 'only Logística reads the loads' using errcode = '42501';
  end if;
  return query
  select l.id, l.origin_address, l.origin_city, l.origin_state,
         l.destination_address, l.destination_city, l.destination_state,
         l.pickup_window_start, l.pickup_window_end, l.delivery_window_start, l.delivery_window_end,
         l.cargo_type, l.description, l.weight_kg, l.volume_m3, l.unit_type, l.special_requirements, l.notes,
         l.cancellation_reason,
         t.id, t.status, tc.legal_name, t.estimated_unload_end_at, t.delivered_at
  from public.loads l
  left join public.trips t on t.load_id = l.id
  left join public.companies tc on tc.id = t.carrier_company_id
  where l.id = p_load_id and l.brokered and l.archived_at is null;
end;
$$;

revoke all on function public.logistics_load_facts(uuid) from public, anon;
grant execute on function public.logistics_load_facts(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- RPC: the offers of a brokered load, newest first, with the carrier's name and
-- the unit type it offered.
-- ---------------------------------------------------------------------------
create function public.logistics_load_offers(p_load_id uuid)
returns table (
  id uuid,
  side public.offer_side,
  amount_cents bigint,
  conditions text,
  status public.offer_status,
  carrier_company_id uuid,
  carrier_name text,
  vehicle_id uuid,
  unit_type public.unit_type,
  created_at timestamptz
)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
begin
  if (select auth.uid()) is null then
    raise exception 'not authenticated' using errcode = '42501';
  end if;
  if not (public.is_logistics() or public.has_logistics_permission('loads.view')) then
    raise exception 'only Logística reads the offers' using errcode = '42501';
  end if;
  return query
  select o.id, o.side, o.amount_cents, o.conditions, o.status, o.carrier_company_id, c.legal_name,
         o.vehicle_id, v.unit_type, o.created_at
  from public.offers o
  join public.loads l on l.id = o.load_id and l.brokered
  join public.companies c on c.id = o.carrier_company_id
  left join public.vehicles v on v.id = o.vehicle_id
  where o.load_id = p_load_id
  order by o.created_at desc, o.id;
end;
$$;

revoke all on function public.logistics_load_offers(uuid) from public, anon;
grant execute on function public.logistics_load_offers(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- The notices of an employee carry the clients' prices (the rejected quote), so
-- they read them with the second factor too, as the principal and the admins do
-- (notifications_select_staff_second_factor, W2, covers only those two roles).
-- ---------------------------------------------------------------------------
create policy notifications_select_employee_second_factor
on public.notifications
as restrictive
for select
to authenticated
using (
  coalesce((select public.auth_role()) <> 'logistics_employee', true)
  or coalesce((select auth.jwt()) ->> 'aal', '') = 'aal2'
);
