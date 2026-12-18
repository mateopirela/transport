-- Margins, final trip costs, payables and receivables for the Logística profile.
--
-- Security model:
--   * Full finance is visible only to the Logística lead (JP): RLS on every table
--     is gated by public.is_logistics_lead() (defined in 20261101090000).
--   * No direct writes: INSERT/UPDATE/DELETE are revoked and every transition
--     goes through a SECURITY DEFINER RPC that re-checks the caller.
--   * Employees never read margin_settings; they only get the effective minimum
--     margin through effective_min_margin_pct() and can ask for an override.
--
-- Money is stored in cents (bigint). Margin percentages use numeric(7,2).
-- UAFIR / budgets are intentionally not modelled here: their definition is not
-- confirmed yet (see docs/decisiones.md).

-- ---------------------------------------------------------------------------
-- Shared helpers
-- ---------------------------------------------------------------------------

create or replace function public.finance_set_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

-- ---------------------------------------------------------------------------
-- margin_settings: minimum margin (global, per client, per route)
-- ---------------------------------------------------------------------------

create table public.margin_settings (
  id uuid primary key default gen_random_uuid(),
  scope text not null check (scope in ('global', 'client', 'route')),
  client_id uuid,
  origin text,
  destination text,
  min_margin_pct numeric(5,2) not null check (min_margin_pct >= 0 and min_margin_pct <= 100),
  created_by uuid references auth.users (id) on delete set null,
  updated_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint margin_settings_scope_shape check (
    (scope = 'global' and client_id is null and origin is null and destination is null)
    or (scope = 'client' and client_id is not null and origin is null and destination is null)
    or (scope = 'route' and origin is not null and destination is not null)
  )
);

create unique index margin_settings_global_uidx
  on public.margin_settings (scope) where scope = 'global';
create unique index margin_settings_client_uidx
  on public.margin_settings (client_id) where scope = 'client';
create unique index margin_settings_route_uidx
  on public.margin_settings (
    coalesce(client_id, '00000000-0000-0000-0000-000000000000'::uuid),
    origin,
    destination
  ) where scope = 'route';

create trigger margin_settings_set_updated_at
  before update on public.margin_settings
  for each row execute function public.finance_set_updated_at();

-- Default global minimum margin (the JP can change it through set_minimum_margin).
insert into public.margin_settings (scope, min_margin_pct)
values ('global', 10.00);

-- ---------------------------------------------------------------------------
-- margin_override_requests: employee asks the JP to accept below the minimum
-- ---------------------------------------------------------------------------

create table public.margin_override_requests (
  id uuid primary key default gen_random_uuid(),
  offer_id uuid not null,
  requested_by uuid not null references auth.users (id) on delete restrict,
  client_id uuid,
  origin text,
  destination text,
  offer_price_cents bigint not null check (offer_price_cents > 0),
  cost_cents bigint not null check (cost_cents >= 0),
  margin_pct numeric(7,2) not null,
  min_margin_pct numeric(5,2) not null,
  reason text not null check (char_length(btrim(reason)) between 3 and 1000),
  status text not null default 'pending' check (status in ('pending', 'approved', 'rejected')),
  resolved_by uuid references auth.users (id) on delete set null,
  resolved_at timestamptz,
  resolution_note text check (resolution_note is null or char_length(resolution_note) <= 1000),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint margin_override_resolution_consistent check (
    (status = 'pending' and resolved_by is null and resolved_at is null)
    or (status <> 'pending' and resolved_by is not null and resolved_at is not null)
  )
);

create unique index margin_override_requests_one_pending_uidx
  on public.margin_override_requests (offer_id) where status = 'pending';
create index margin_override_requests_status_idx
  on public.margin_override_requests (status, created_at desc);
create index margin_override_requests_offer_idx
  on public.margin_override_requests (offer_id);

create trigger margin_override_requests_set_updated_at
  before update on public.margin_override_requests
  for each row execute function public.finance_set_updated_at();

-- ---------------------------------------------------------------------------
-- trip_costs: final costs per trip
-- ---------------------------------------------------------------------------

create table public.trip_costs (
  id uuid primary key default gen_random_uuid(),
  trip_id uuid not null unique references public.trips (id) on delete restrict,
  carrier_cost_cents bigint not null check (carrier_cost_cents >= 0),
  other_costs_cents bigint not null default 0 check (other_costs_cents >= 0),
  notes text check (notes is null or char_length(notes) <= 1000),
  recorded_by uuid references auth.users (id) on delete set null,
  recorded_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create trigger trip_costs_set_updated_at
  before update on public.trip_costs
  for each row execute function public.finance_set_updated_at();

-- ---------------------------------------------------------------------------
-- payables (to carriers) and receivables (from clients)
-- ---------------------------------------------------------------------------

create table public.payables (
  id uuid primary key default gen_random_uuid(),
  trip_id uuid not null references public.trips (id) on delete restrict,
  carrier_id uuid not null,
  amount_cents bigint not null check (amount_cents > 0),
  due_date date not null,
  status text not null default 'pending' check (status in ('pending', 'paid', 'cancelled')),
  authorized_by uuid references auth.users (id) on delete set null,
  authorized_at timestamptz,
  paid_at timestamptz,
  created_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint payables_paid_requires_authorization check (
    status <> 'paid' or (authorized_by is not null and authorized_at is not null and paid_at is not null)
  )
);

create index payables_status_due_idx on public.payables (status, due_date);
create index payables_trip_idx on public.payables (trip_id);
create index payables_carrier_idx on public.payables (carrier_id);

create trigger payables_set_updated_at
  before update on public.payables
  for each row execute function public.finance_set_updated_at();

create table public.receivables (
  id uuid primary key default gen_random_uuid(),
  trip_id uuid not null references public.trips (id) on delete restrict,
  client_id uuid not null,
  amount_cents bigint not null check (amount_cents > 0),
  due_date date not null,
  status text not null default 'pending' check (status in ('pending', 'paid', 'cancelled')),
  paid_at timestamptz,
  created_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint receivables_paid_requires_date check (status <> 'paid' or paid_at is not null)
);

create index receivables_status_due_idx on public.receivables (status, due_date);
create index receivables_trip_idx on public.receivables (trip_id);
create index receivables_client_idx on public.receivables (client_id);

create trigger receivables_set_updated_at
  before update on public.receivables
  for each row execute function public.finance_set_updated_at();

-- Views with pending / overdue / paid computed from the due date.
create view public.payables_with_status
with (security_invoker = true) as
select
  p.*,
  case
    when p.status = 'paid' then 'paid'
    when p.status = 'cancelled' then 'cancelled'
    when p.due_date < current_date then 'overdue'
    else 'pending'
  end as effective_status
from public.payables p;

create view public.receivables_with_status
with (security_invoker = true) as
select
  r.*,
  case
    when r.status = 'paid' then 'paid'
    when r.status = 'cancelled' then 'cancelled'
    when r.due_date < current_date then 'overdue'
    else 'pending'
  end as effective_status
from public.receivables r;

-- ---------------------------------------------------------------------------
-- RLS: finance is JP-only; requesters can read their own override requests
-- ---------------------------------------------------------------------------

alter table public.margin_settings enable row level security;
alter table public.margin_override_requests enable row level security;
alter table public.trip_costs enable row level security;
alter table public.payables enable row level security;
alter table public.receivables enable row level security;

revoke all on public.margin_settings from anon, authenticated;
revoke all on public.margin_override_requests from anon, authenticated;
revoke all on public.trip_costs from anon, authenticated;
revoke all on public.payables from anon, authenticated;
revoke all on public.receivables from anon, authenticated;
revoke all on public.payables_with_status from anon, authenticated;
revoke all on public.receivables_with_status from anon, authenticated;

grant select on public.margin_settings to authenticated;
grant select on public.margin_override_requests to authenticated;
grant select on public.trip_costs to authenticated;
grant select on public.payables to authenticated;
grant select on public.receivables to authenticated;
grant select on public.payables_with_status to authenticated;
grant select on public.receivables_with_status to authenticated;

create policy margin_settings_select_lead
  on public.margin_settings for select to authenticated
  using (public.is_logistics_lead());

create policy margin_override_requests_select
  on public.margin_override_requests for select to authenticated
  using (
    public.is_logistics_lead()
    or requested_by = (select auth.uid())
  );

create policy trip_costs_select_lead
  on public.trip_costs for select to authenticated
  using (public.is_logistics_lead());

create policy payables_select_lead
  on public.payables for select to authenticated
  using (public.is_logistics_lead());

create policy receivables_select_lead
  on public.receivables for select to authenticated
  using (public.is_logistics_lead());

-- ---------------------------------------------------------------------------
-- Margin helpers
-- ---------------------------------------------------------------------------

-- Effective minimum margin: route+client > route > client > global.
-- Callable by the JP and by employees allowed to work with loads, so the UI can
-- warn before an offer is accepted without exposing margin_settings.
create or replace function public.effective_min_margin_pct(
  p_client_id uuid default null,
  p_origin text default null,
  p_destination text default null
)
returns numeric
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_pct numeric;
begin
  if auth.uid() is null
     or not (public.is_logistics_lead() or public.has_logistics_permission('loads.manage')) then
    raise exception 'forbidden' using errcode = '42501';
  end if;

  select ms.min_margin_pct
    into v_pct
    from public.margin_settings ms
   where ms.scope = 'global'
      or (ms.scope = 'client' and ms.client_id = p_client_id)
      or (
        ms.scope = 'route'
        and ms.origin = p_origin
        and ms.destination = p_destination
        and (ms.client_id is null or ms.client_id = p_client_id)
      )
   order by case
              when ms.scope = 'route' and ms.client_id is not null then 1
              when ms.scope = 'route' then 2
              when ms.scope = 'client' then 3
              else 4
            end
   limit 1;

  return coalesce(v_pct, 0);
end;
$$;

-- Whether an offer has an approved override for the given price.
-- Used by the offer margin gate (20261101093000).
create or replace function public.has_approved_margin_override(
  p_offer_id uuid,
  p_offer_price_cents bigint
)
returns boolean
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if auth.uid() is null
     or not (public.is_logistics_lead() or public.has_logistics_permission('loads.manage')) then
    raise exception 'forbidden' using errcode = '42501';
  end if;

  return exists (
    select 1
      from public.margin_override_requests r
     where r.offer_id = p_offer_id
       and r.status = 'approved'
       and r.offer_price_cents = p_offer_price_cents
  );
end;
$$;

-- ---------------------------------------------------------------------------
-- RPC: set_minimum_margin (JP only)
-- ---------------------------------------------------------------------------

create or replace function public.set_minimum_margin(
  p_scope text,
  p_min_margin_pct numeric,
  p_client_id uuid default null,
  p_origin text default null,
  p_destination text default null
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_id uuid;
begin
  if auth.uid() is null or not public.is_logistics_lead() then
    raise exception 'forbidden' using errcode = '42501';
  end if;

  if p_scope not in ('global', 'client', 'route') then
    raise exception 'invalid_scope' using errcode = '22023';
  end if;
  if p_min_margin_pct is null or p_min_margin_pct < 0 or p_min_margin_pct > 100 then
    raise exception 'invalid_margin' using errcode = '22023';
  end if;

  if p_scope = 'global' then
    select id into v_id from public.margin_settings where scope = 'global' for update;
  elsif p_scope = 'client' then
    select id into v_id from public.margin_settings
     where scope = 'client' and client_id = p_client_id for update;
  else
    select id into v_id from public.margin_settings
     where scope = 'route'
       and origin = p_origin
       and destination = p_destination
       and client_id is not distinct from p_client_id
       for update;
  end if;

  if v_id is not null then
    update public.margin_settings
       set min_margin_pct = p_min_margin_pct,
           updated_by = auth.uid()
     where id = v_id;
  else
    insert into public.margin_settings
      (scope, client_id, origin, destination, min_margin_pct, created_by, updated_by)
    values
      (
        p_scope,
        case when p_scope = 'global' then null else p_client_id end,
        case when p_scope = 'route' then p_origin else null end,
        case when p_scope = 'route' then p_destination else null end,
        p_min_margin_pct,
        auth.uid(),
        auth.uid()
      )
    returning id into v_id;
  end if;

  return v_id;
end;
$$;

-- ---------------------------------------------------------------------------
-- RPC: request_margin_override / resolve_margin_override
-- ---------------------------------------------------------------------------

create or replace function public.request_margin_override(
  p_offer_id uuid,
  p_offer_price_cents bigint,
  p_cost_cents bigint,
  p_reason text,
  p_client_id uuid default null,
  p_origin text default null,
  p_destination text default null
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_min numeric;
  v_margin numeric;
  v_id uuid;
begin
  if auth.uid() is null
     or not (public.is_logistics_lead() or public.has_logistics_permission('loads.manage')) then
    raise exception 'forbidden' using errcode = '42501';
  end if;

  if p_offer_id is null or p_offer_price_cents is null or p_offer_price_cents <= 0
     or p_cost_cents is null or p_cost_cents < 0 then
    raise exception 'invalid_amounts' using errcode = '22023';
  end if;

  v_min := public.effective_min_margin_pct(p_client_id, p_origin, p_destination);
  v_margin := round(((p_offer_price_cents - p_cost_cents)::numeric / p_offer_price_cents) * 100, 2);

  if v_margin >= v_min then
    raise exception 'override_not_required' using errcode = '22023';
  end if;

  -- Idempotent: reuse the pending request for the same offer.
  select id into v_id
    from public.margin_override_requests
   where offer_id = p_offer_id and status = 'pending'
   for update;

  if v_id is not null then
    update public.margin_override_requests
       set offer_price_cents = p_offer_price_cents,
           cost_cents = p_cost_cents,
           margin_pct = v_margin,
           min_margin_pct = v_min,
           reason = p_reason,
           requested_by = auth.uid()
     where id = v_id;
    return v_id;
  end if;

  insert into public.margin_override_requests
    (offer_id, requested_by, client_id, origin, destination,
     offer_price_cents, cost_cents, margin_pct, min_margin_pct, reason)
  values
    (p_offer_id, auth.uid(), p_client_id, p_origin, p_destination,
     p_offer_price_cents, p_cost_cents, v_margin, v_min, p_reason)
  returning id into v_id;

  return v_id;
end;
$$;

create or replace function public.resolve_margin_override(
  p_request_id uuid,
  p_approve boolean,
  p_note text default null
)
returns public.margin_override_requests
language plpgsql
security definer
set search_path = public
as $$
declare
  v_row public.margin_override_requests;
begin
  if auth.uid() is null or not public.is_logistics_lead() then
    raise exception 'forbidden' using errcode = '42501';
  end if;

  if p_approve is null then
    raise exception 'invalid_decision' using errcode = '22023';
  end if;

  select * into v_row
    from public.margin_override_requests
   where id = p_request_id
   for update;

  if not found then
    raise exception 'request_not_found' using errcode = 'P0002';
  end if;
  if v_row.status <> 'pending' then
    raise exception 'request_already_resolved' using errcode = '55000';
  end if;

  update public.margin_override_requests
     set status = case when p_approve then 'approved' else 'rejected' end,
         resolved_by = auth.uid(),
         resolved_at = now(),
         resolution_note = p_note
   where id = p_request_id
  returning * into v_row;

  return v_row;
end;
$$;

-- ---------------------------------------------------------------------------
-- RPC: final costs, payables, receivables, payment authorization (JP only)
-- ---------------------------------------------------------------------------

create or replace function public.record_trip_costs(
  p_trip_id uuid,
  p_carrier_cost_cents bigint,
  p_other_costs_cents bigint default 0,
  p_notes text default null
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_id uuid;
begin
  if auth.uid() is null or not public.is_logistics_lead() then
    raise exception 'forbidden' using errcode = '42501';
  end if;

  if p_carrier_cost_cents is null or p_carrier_cost_cents < 0
     or p_other_costs_cents is null or p_other_costs_cents < 0 then
    raise exception 'invalid_amounts' using errcode = '22023';
  end if;

  insert into public.trip_costs
    (trip_id, carrier_cost_cents, other_costs_cents, notes, recorded_by, recorded_at)
  values
    (p_trip_id, p_carrier_cost_cents, p_other_costs_cents, p_notes, auth.uid(), now())
  on conflict (trip_id) do update
    set carrier_cost_cents = excluded.carrier_cost_cents,
        other_costs_cents = excluded.other_costs_cents,
        notes = excluded.notes,
        recorded_by = excluded.recorded_by,
        recorded_at = excluded.recorded_at
  returning id into v_id;

  return v_id;
end;
$$;

create or replace function public.create_payable(
  p_trip_id uuid,
  p_carrier_id uuid,
  p_amount_cents bigint,
  p_due_date date
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_id uuid;
begin
  if auth.uid() is null or not public.is_logistics_lead() then
    raise exception 'forbidden' using errcode = '42501';
  end if;

  if p_amount_cents is null or p_amount_cents <= 0 or p_due_date is null then
    raise exception 'invalid_amounts' using errcode = '22023';
  end if;

  insert into public.payables (trip_id, carrier_id, amount_cents, due_date, created_by)
  values (p_trip_id, p_carrier_id, p_amount_cents, p_due_date, auth.uid())
  returning id into v_id;

  return v_id;
end;
$$;

create or replace function public.create_receivable(
  p_trip_id uuid,
  p_client_id uuid,
  p_amount_cents bigint,
  p_due_date date
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_id uuid;
begin
  if auth.uid() is null or not public.is_logistics_lead() then
    raise exception 'forbidden' using errcode = '42501';
  end if;

  if p_amount_cents is null or p_amount_cents <= 0 or p_due_date is null then
    raise exception 'invalid_amounts' using errcode = '22023';
  end if;

  insert into public.receivables (trip_id, client_id, amount_cents, due_date, created_by)
  values (p_trip_id, p_client_id, p_amount_cents, p_due_date, auth.uid())
  returning id into v_id;

  return v_id;
end;
$$;

-- Only the JP authorizes payments. Authorizing a pending payable marks it paid.
create or replace function public.authorize_payment(p_payable_id uuid)
returns public.payables
language plpgsql
security definer
set search_path = public
as $$
declare
  v_row public.payables;
begin
  if auth.uid() is null or not public.is_logistics_lead() then
    raise exception 'forbidden' using errcode = '42501';
  end if;

  select * into v_row from public.payables where id = p_payable_id for update;

  if not found then
    raise exception 'payable_not_found' using errcode = 'P0002';
  end if;
  if v_row.status <> 'pending' then
    raise exception 'payable_not_pending' using errcode = '55000';
  end if;

  update public.payables
     set status = 'paid',
         authorized_by = auth.uid(),
         authorized_at = now(),
         paid_at = now()
   where id = p_payable_id
  returning * into v_row;

  return v_row;
end;
$$;

create or replace function public.mark_receivable_paid(p_receivable_id uuid)
returns public.receivables
language plpgsql
security definer
set search_path = public
as $$
declare
  v_row public.receivables;
begin
  if auth.uid() is null or not public.is_logistics_lead() then
    raise exception 'forbidden' using errcode = '42501';
  end if;

  select * into v_row from public.receivables where id = p_receivable_id for update;

  if not found then
    raise exception 'receivable_not_found' using errcode = 'P0002';
  end if;
  if v_row.status <> 'pending' then
    raise exception 'receivable_not_pending' using errcode = '55000';
  end if;

  update public.receivables
     set status = 'paid',
         paid_at = now()
   where id = p_receivable_id
  returning * into v_row;

  return v_row;
end;
$$;

-- ---------------------------------------------------------------------------
-- Function privileges: authenticated only (each function re-checks the caller)
-- ---------------------------------------------------------------------------

revoke all on function public.effective_min_margin_pct(uuid, text, text) from public, anon;
revoke all on function public.has_approved_margin_override(uuid, bigint) from public, anon;
revoke all on function public.set_minimum_margin(text, numeric, uuid, text, text) from public, anon;
revoke all on function public.request_margin_override(uuid, bigint, bigint, text, uuid, text, text) from public, anon;
revoke all on function public.resolve_margin_override(uuid, boolean, text) from public, anon;
revoke all on function public.record_trip_costs(uuid, bigint, bigint, text) from public, anon;
revoke all on function public.create_payable(uuid, uuid, bigint, date) from public, anon;
revoke all on function public.create_receivable(uuid, uuid, bigint, date) from public, anon;
revoke all on function public.authorize_payment(uuid) from public, anon;
revoke all on function public.mark_receivable_paid(uuid) from public, anon;

grant execute on function public.effective_min_margin_pct(uuid, text, text) to authenticated;
grant execute on function public.has_approved_margin_override(uuid, bigint) to authenticated;
grant execute on function public.set_minimum_margin(text, numeric, uuid, text, text) to authenticated;
grant execute on function public.request_margin_override(uuid, bigint, bigint, text, uuid, text, text) to authenticated;
grant execute on function public.resolve_margin_override(uuid, boolean, text) to authenticated;
grant execute on function public.record_trip_costs(uuid, bigint, bigint, text) to authenticated;
grant execute on function public.create_payable(uuid, uuid, bigint, date) to authenticated;
grant execute on function public.create_receivable(uuid, uuid, bigint, date) to authenticated;
grant execute on function public.authorize_payment(uuid) to authenticated;
grant execute on function public.mark_receivable_paid(uuid) to authenticated;