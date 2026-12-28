-- L12 · Inicio de Logística (L-D1, L-D2): what the board of /logistica reads.
--   * logistics_home(): one row of counts, each one only for who may read what
--     it counts. The caller needs the principal role or `home.view`; the loads
--     (to quote, quotes waiting, pending offers) need `loads.view` and the trips
--     (active, delayed, open incidents) need `trips.view`. What the caller may
--     not read comes back null, not zero, so the screen draws no tile for it.
--   * logistics_home_urgent_loads(p_limit): the brokered loads that still have no
--     carrier and must be picked up within 48 hours (or are late), for the
--     direct link. Same gate, with `loads.view`.
-- Both are read-only, return no price and no table (the finance tiles of the
-- principal read logistics_finance_accrual of L10, not these), and are revoked
-- from public and anon. Nothing existing is relaxed.
--
-- Revert: drop the two functions.

create function public.logistics_home_allowed()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select public.is_logistics() or public.has_logistics_permission('home.view');
$$;

revoke all on function public.logistics_home_allowed() from public, anon;
grant execute on function public.logistics_home_allowed() to authenticated;

create function public.logistics_home()
returns table (
  to_quote bigint,
  quotes_waiting bigint,
  pending_offers bigint,
  urgent_loads bigint,
  active_trips bigint,
  delayed_trips bigint,
  open_incidents bigint
)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_loads boolean;
  v_trips boolean;
begin
  if (select auth.uid()) is null then
    raise exception 'not authenticated' using errcode = '42501';
  end if;
  if not public.logistics_home_allowed() then
    raise exception 'only Logística reads the board' using errcode = '42501';
  end if;
  v_loads := public.is_logistics() or public.has_logistics_permission('loads.view');
  v_trips := public.logistics_reads_trips();

  return query
  select
    case when v_loads then (
      select count(*) from public.loads l
      join public.load_client_prices p on p.load_id = l.id
      where l.brokered and l.archived_at is null and l.status = 'draft'
        and p.status in ('requested', 'rejected')
    ) end,
    case when v_loads then (
      select count(*) from public.loads l
      join public.load_client_prices p on p.load_id = l.id
      where l.brokered and l.archived_at is null and l.status = 'draft' and p.status = 'quoted'
    ) end,
    case when v_loads then (
      select count(*) from public.offers o
      join public.loads l on l.id = o.load_id
      where l.brokered and l.archived_at is null and l.status in ('published', 'negotiating')
        and o.status = 'pending' and o.side = 'carrier'
    ) end,
    case when v_loads then (
      select count(*) from public.loads l
      where l.brokered and l.archived_at is null and l.status in ('draft', 'published', 'negotiating')
        and l.pickup_window_start < now() + interval '48 hours'
    ) end,
    case when v_trips then (
      select count(*) from public.trips t
      join public.loads l on l.id = t.load_id and l.brokered
      where t.status not in ('closed', 'cancelled')
    ) end,
    case when v_trips then (
      select count(*) from public.trips t
      join public.loads l on l.id = t.load_id and l.brokered
      where (t.status in ('pending_assignment', 'assigned', 'en_route_to_pickup') and l.pickup_window_end < now())
         or (t.status in ('at_pickup', 'loading', 'in_transit', 'at_delivery', 'unloading')
             and l.delivery_window_end < now())
    ) end,
    case when v_trips then (
      select count(*) from public.incidents i
      join public.trips t on t.id = i.trip_id
      join public.loads l on l.id = t.load_id and l.brokered
      where i.status = 'open'
    ) end;
end;
$$;

revoke all on function public.logistics_home() from public, anon;
grant execute on function public.logistics_home() to authenticated;

create function public.logistics_home_urgent_loads(p_limit integer default 5)
returns table (
  load_id uuid,
  load_status public.load_status,
  quote_status public.brokered_quote_status,
  shipper_name text,
  origin_city text,
  destination_city text,
  pickup_window_start timestamptz,
  pending_offers bigint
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
  if not public.logistics_home_allowed()
     or not (public.is_logistics() or public.has_logistics_permission('loads.view')) then
    raise exception 'only Logística reads the loads' using errcode = '42501';
  end if;
  if p_limit is null or p_limit not between 1 and 20 then
    raise exception 'invalid page' using errcode = '22023';
  end if;
  return query
  select l.id, l.status, p.status, c.legal_name, l.origin_city, l.destination_city, l.pickup_window_start,
         (select count(*) from public.offers o where o.load_id = l.id and o.status = 'pending' and o.side = 'carrier')
  from public.loads l
  join public.load_client_prices p on p.load_id = l.id
  join public.companies c on c.id = l.shipper_company_id
  where l.brokered and l.archived_at is null and l.status in ('draft', 'published', 'negotiating')
    and l.pickup_window_start < now() + interval '48 hours'
  order by l.pickup_window_start, l.id
  limit p_limit;
end;
$$;

revoke all on function public.logistics_home_urgent_loads(integer) from public, anon;
grant execute on function public.logistics_home_urgent_loads(integer) to authenticated;
