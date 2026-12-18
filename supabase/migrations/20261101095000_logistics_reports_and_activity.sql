-- Logistics reports, activity history and available trucks (read-only).
--
-- Everything here is read-only for the Logistics profile, except the audit
-- triggers, which only append to logistics_activity_log.
--
-- Assumptions about objects created in earlier migrations (see also
-- 20261101090000_logistics_permissions.sql and 20261101092000_margins_and_payments.sql):
--   * public.is_logistics_lead() and public.has_logistics_permission(text) exist and
--     return false for inactive users. The lead (JP) holds every feature.
--   * public.trips(id, load_id, carrier_id, status, agreed_price_cents, created_at)
--   * public.loads(id, shipper_id, origin_city, destination_city)
--   * public.trip_costs(trip_id, amount_cents) holds the final costs of a trip.
--   * public.trucks(id, carrier_id, plate, truck_type, is_available)
-- Money is always stored in cents (bigint).
--
-- Features used by this migration (must exist in packages/shared logistics-permissions):
--   reports.view   -> trip counts
--   activity.view  -> activity history
--   trucks.view    -> available trucks (read-only)
-- Profit reports are lead-only (full finance is JP-exclusive).

-- ---------------------------------------------------------------------------
-- Activity log
-- ---------------------------------------------------------------------------

create table if not exists public.logistics_activity_log (
  id          uuid primary key default gen_random_uuid(),
  actor_id    uuid,
  action      text not null
    check (action in ('price_changed', 'offer_accepted', 'document_approved', 'trip_cancelled')),
  entity_type text not null,
  entity_id   uuid,
  trip_id     uuid,
  load_id     uuid,
  details     jsonb not null default '{}'::jsonb,
  created_at  timestamptz not null default now()
);

create index if not exists logistics_activity_log_created_idx
  on public.logistics_activity_log (created_at desc);
create index if not exists logistics_activity_log_actor_idx
  on public.logistics_activity_log (actor_id, created_at desc);
create index if not exists logistics_activity_log_trip_idx
  on public.logistics_activity_log (trip_id, created_at desc);
create index if not exists logistics_activity_log_action_idx
  on public.logistics_activity_log (action, created_at desc);

alter table public.logistics_activity_log enable row level security;

-- Read only; no direct writes from clients (rows are written by the triggers below).
revoke all on public.logistics_activity_log from anon, authenticated;
grant select on public.logistics_activity_log to authenticated;

drop policy if exists logistics_activity_log_select on public.logistics_activity_log;
create policy logistics_activity_log_select
  on public.logistics_activity_log
  for select
  to authenticated
  using (public.has_logistics_permission('activity.view'));

-- ---------------------------------------------------------------------------
-- Audit trigger function (price changes, accepted offers, approved documents,
-- cancelled trips). Reads columns through jsonb so a missing optional column
-- never breaks the write that is being audited.
-- ---------------------------------------------------------------------------

create or replace function public.log_logistics_activity()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  new_j jsonb := to_jsonb(new);
  old_j jsonb := to_jsonb(old);
  new_status text;
  old_status text;
begin
  if tg_table_name = 'loads' then
    if (new_j ->> 'price_cents') is distinct from (old_j ->> 'price_cents') then
      insert into public.logistics_activity_log
        (actor_id, action, entity_type, entity_id, load_id, details)
      values (
        auth.uid(), 'price_changed', 'load', (new_j ->> 'id')::uuid, (new_j ->> 'id')::uuid,
        jsonb_build_object(
          'old_price_cents', old_j ->> 'price_cents',
          'new_price_cents', new_j ->> 'price_cents'
        )
      );
    end if;

  elsif tg_table_name = 'offers' then
    new_status := new_j ->> 'status';
    old_status := old_j ->> 'status';
    if new_status = 'accepted' and old_status is distinct from 'accepted' then
      insert into public.logistics_activity_log
        (actor_id, action, entity_type, entity_id, load_id, details)
      values (
        auth.uid(), 'offer_accepted', 'offer', (new_j ->> 'id')::uuid,
        (new_j ->> 'load_id')::uuid,
        jsonb_build_object('previous_status', old_status)
      );
    end if;

  elsif tg_table_name = 'trip_documents' then
    new_status := coalesce(new_j ->> 'review_status', new_j ->> 'status');
    old_status := coalesce(old_j ->> 'review_status', old_j ->> 'status');
    if new_status = 'approved' and old_status is distinct from 'approved' then
      insert into public.logistics_activity_log
        (actor_id, action, entity_type, entity_id, trip_id, details)
      values (
        auth.uid(), 'document_approved', 'trip_document', (new_j ->> 'id')::uuid,
        (new_j ->> 'trip_id')::uuid,
        jsonb_build_object('previous_status', old_status)
      );
    end if;

  elsif tg_table_name = 'trips' then
    new_status := new_j ->> 'status';
    old_status := old_j ->> 'status';
    if new_status = 'cancelled' and old_status is distinct from 'cancelled' then
      insert into public.logistics_activity_log
        (actor_id, action, entity_type, entity_id, trip_id, load_id, details)
      values (
        auth.uid(), 'trip_cancelled', 'trip', (new_j ->> 'id')::uuid,
        (new_j ->> 'id')::uuid, (new_j ->> 'load_id')::uuid,
        jsonb_build_object('previous_status', old_status)
      );
    end if;
  end if;

  return new;
end;
$$;

revoke all on function public.log_logistics_activity() from public, anon, authenticated;

-- Attach the trigger only where the table exists.
do $$
declare
  t text;
begin
  foreach t in array array['loads', 'offers', 'trip_documents', 'trips']
  loop
    if to_regclass('public.' || t) is not null then
      execute format('drop trigger if exists %I on public.%I', 'trg_' || t || '_logistics_activity', t);
      execute format(
        'create trigger %I after update on public.%I for each row execute function public.log_logistics_activity()',
        'trg_' || t || '_logistics_activity', t
      );
    end if;
  end loop;
end;
$$;

-- ---------------------------------------------------------------------------
-- Profit report (lead only): by client, carrier, route or trip
-- ---------------------------------------------------------------------------

create or replace function public.logistics_profit_report(
  p_group_by text,
  p_from timestamptz default null,
  p_to timestamptz default null
)
returns table (
  group_key     text,
  group_label   text,
  trips_count   bigint,
  revenue_cents bigint,
  cost_cents    bigint,
  profit_cents  bigint,
  margin_bps    integer
)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not public.is_logistics_lead() then
    raise exception 'forbidden' using errcode = '42501';
  end if;

  if p_group_by is null or p_group_by not in ('client', 'carrier', 'route', 'trip') then
    raise exception 'invalid group_by: %', p_group_by using errcode = '22023';
  end if;

  return query
  with base as (
    select
      t.id as trip_id,
      l.shipper_id,
      t.carrier_id,
      concat_ws(' → ', l.origin_city, l.destination_city) as route,
      coalesce(t.agreed_price_cents, 0)::bigint as revenue,
      coalesce(c.cost, 0)::bigint as cost
    from public.trips t
    join public.loads l on l.id = t.load_id
    left join lateral (
      select sum(tc.amount_cents) as cost
      from public.trip_costs tc
      where tc.trip_id = t.id
    ) c on true
    where t.status in ('delivered', 'closed')
      and (p_from is null or t.created_at >= p_from)
      and (p_to is null or t.created_at < p_to)
  ),
  keyed as (
    select
      case p_group_by
        when 'client' then shipper_id::text
        when 'carrier' then carrier_id::text
        when 'route' then route
        else trip_id::text
      end as k,
      revenue,
      cost
    from base
  )
  select
    k as group_key,
    k as group_label,
    count(*)::bigint as trips_count,
    sum(revenue)::bigint as revenue_cents,
    sum(cost)::bigint as cost_cents,
    (sum(revenue) - sum(cost))::bigint as profit_cents,
    case
      when sum(revenue) = 0 then null
      else round((sum(revenue) - sum(cost)) * 10000.0 / sum(revenue))::integer
    end as margin_bps
  from keyed
  group by k
  order by (sum(revenue) - sum(cost)) desc, k;
end;
$$;

-- ---------------------------------------------------------------------------
-- Trip counts: total, delivered and cancelled
-- ---------------------------------------------------------------------------

create or replace function public.logistics_trip_counts(
  p_from timestamptz default null,
  p_to timestamptz default null
)
returns table (
  trips_total     bigint,
  trips_delivered bigint,
  trips_cancelled bigint
)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not public.has_logistics_permission('reports.view') then
    raise exception 'forbidden' using errcode = '42501';
  end if;

  return query
  select
    count(*)::bigint,
    (count(*) filter (where t.status in ('delivered', 'closed')))::bigint,
    (count(*) filter (where t.status = 'cancelled'))::bigint
  from public.trips t
  where (p_from is null or t.created_at >= p_from)
    and (p_to is null or t.created_at < p_to);
end;
$$;

-- ---------------------------------------------------------------------------
-- Paginated activity history
-- ---------------------------------------------------------------------------

create or replace function public.logistics_activity_history(
  p_actor_id uuid default null,
  p_action text default null,
  p_trip_id uuid default null,
  p_limit integer default 50,
  p_offset integer default 0
)
returns table (
  id          uuid,
  actor_id    uuid,
  action      text,
  entity_type text,
  entity_id   uuid,
  trip_id     uuid,
  load_id     uuid,
  details     jsonb,
  created_at  timestamptz,
  total_count bigint
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_limit integer := least(greatest(coalesce(p_limit, 50), 1), 200);
  v_offset integer := greatest(coalesce(p_offset, 0), 0);
begin
  if not public.has_logistics_permission('activity.view') then
    raise exception 'forbidden' using errcode = '42501';
  end if;

  return query
  select
    a.id, a.actor_id, a.action, a.entity_type, a.entity_id, a.trip_id, a.load_id,
    a.details, a.created_at,
    count(*) over ()::bigint as total_count
  from public.logistics_activity_log a
  where (p_actor_id is null or a.actor_id = p_actor_id)
    and (p_action is null or a.action = p_action)
    and (p_trip_id is null or a.trip_id = p_trip_id)
  order by a.created_at desc, a.id
  limit v_limit offset v_offset;
end;
$$;

-- ---------------------------------------------------------------------------
-- Available trucks (read-only): only units marked as available, no fleet admin data
-- ---------------------------------------------------------------------------

create or replace function public.logistics_available_trucks()
returns table (
  id         uuid,
  carrier_id uuid,
  plate      text,
  truck_type text
)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not public.has_logistics_permission('trucks.view') then
    raise exception 'forbidden' using errcode = '42501';
  end if;

  return query
  select tr.id, tr.carrier_id, tr.plate::text, tr.truck_type::text
  from public.trucks tr
  where tr.is_available is true
  order by tr.plate;
end;
$$;

-- ---------------------------------------------------------------------------
-- Grants: authenticated only; each function enforces its own permission.
-- ---------------------------------------------------------------------------

revoke all on function public.logistics_profit_report(text, timestamptz, timestamptz) from public, anon;
revoke all on function public.logistics_trip_counts(timestamptz, timestamptz) from public, anon;
revoke all on function public.logistics_activity_history(uuid, text, uuid, integer, integer) from public, anon;
revoke all on function public.logistics_available_trucks() from public, anon;

grant execute on function public.logistics_profit_report(text, timestamptz, timestamptz) to authenticated;
grant execute on function public.logistics_trip_counts(timestamptz, timestamptz) to authenticated;
grant execute on function public.logistics_activity_history(uuid, text, uuid, integer, integer) to authenticated;
grant execute on function public.logistics_available_trucks() to authenticated;