-- Logistics finance: owner-only expenses and budgets, plus read-only reporting RPCs.
--
-- Assumptions about objects created by earlier migrations (adjust here if the
-- names differ in the schema):
--   * public.is_logistics_owner()            (20270101000000_logistics_permissions.sql)
--   * public.audit_log(actor_id, action, entity_type, entity_id, metadata)
--   * public.trips(id)
--   * public.freight_ledger: the existing freight ledger, one row per entry
--       kind        text   'cobro' (receivable from client) | 'pago' (payable to carrier)
--       trip_id     uuid   nullable
--       amount_cents bigint
--       status      text   'pending' | 'paid' | 'cancelled'
--       paid_at     timestamptz nullable
--       created_at  timestamptz
-- No ledger data is duplicated: every report below reads freight_ledger directly.
--
-- UAFIR (operating profit) = billed to clients - carrier costs - operating expenses,
-- on an accrual basis (ledger entries by created_at, expenses by expense_date).
-- Cash flow uses cash basis (ledger entries by paid_at, expenses by expense_date).
-- All money is stored as integer cents.

-- ---------------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------------

create table public.logistics_expenses (
  id uuid primary key default gen_random_uuid(),
  category text not null
    check (category in (
      'fuel', 'tolls', 'maintenance', 'payroll', 'insurance',
      'rent', 'software', 'taxes', 'other'
    )),
  amount_cents bigint not null check (amount_cents > 0),
  expense_date date not null,
  trip_id uuid references public.trips (id) on delete set null,
  notes text check (notes is null or char_length(notes) <= 2000),
  created_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index logistics_expenses_expense_date_idx
  on public.logistics_expenses (expense_date);
create index logistics_expenses_trip_id_idx
  on public.logistics_expenses (trip_id)
  where trip_id is not null;

create table public.logistics_budgets (
  id uuid primary key default gen_random_uuid(),
  month date not null
    check (month = date_trunc('month', month)::date),
  category text not null
    check (category in (
      'fuel', 'tolls', 'maintenance', 'payroll', 'insurance',
      'rent', 'software', 'taxes', 'other'
    )),
  amount_cents bigint not null check (amount_cents >= 0),
  created_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (month, category)
);

-- ---------------------------------------------------------------------------
-- RLS: owner only. Direct writes are revoked; writes go through the RPCs below.
-- ---------------------------------------------------------------------------

alter table public.logistics_expenses enable row level security;
alter table public.logistics_budgets enable row level security;

create policy logistics_expenses_owner_select on public.logistics_expenses
  for select to authenticated
  using (public.is_logistics_owner());

create policy logistics_expenses_owner_write on public.logistics_expenses
  for all to authenticated
  using (public.is_logistics_owner())
  with check (public.is_logistics_owner());

create policy logistics_budgets_owner_select on public.logistics_budgets
  for select to authenticated
  using (public.is_logistics_owner());

create policy logistics_budgets_owner_write on public.logistics_budgets
  for all to authenticated
  using (public.is_logistics_owner())
  with check (public.is_logistics_owner());

revoke all on public.logistics_expenses from public, anon, authenticated;
revoke all on public.logistics_budgets from public, anon, authenticated;
grant select on public.logistics_expenses to authenticated;
grant select on public.logistics_budgets to authenticated;

-- ---------------------------------------------------------------------------
-- Internal helpers
-- ---------------------------------------------------------------------------

create or replace function public.logistics_finance_assert_owner()
returns void
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
begin
  if auth.uid() is null or not public.is_logistics_owner() then
    raise exception 'forbidden' using errcode = '42501';
  end if;
end;
$$;

revoke all on function public.logistics_finance_assert_owner() from public, anon, authenticated;

create or replace function public.logistics_finance_audit(
  p_action text,
  p_entity_type text,
  p_entity_id uuid,
  p_metadata jsonb
)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  insert into public.audit_log (actor_id, action, entity_type, entity_id, metadata)
  values (auth.uid(), p_action, p_entity_type, p_entity_id, coalesce(p_metadata, '{}'::jsonb));
end;
$$;

revoke all on function public.logistics_finance_audit(text, text, uuid, jsonb)
  from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- Write RPCs (owner only, audited)
-- ---------------------------------------------------------------------------

create or replace function public.create_expense(
  p_category text,
  p_amount_cents bigint,
  p_expense_date date,
  p_trip_id uuid default null,
  p_notes text default null
)
returns uuid
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_id uuid;
begin
  perform public.logistics_finance_assert_owner();

  if p_amount_cents is null or p_amount_cents <= 0 then
    raise exception 'amount must be greater than zero' using errcode = '22023';
  end if;
  if p_expense_date is null then
    raise exception 'expense date is required' using errcode = '22023';
  end if;
  if p_expense_date > (now() at time zone 'America/Monterrey')::date + 1
     or p_expense_date < date '2000-01-01' then
    raise exception 'invalid expense date' using errcode = '22023';
  end if;

  insert into public.logistics_expenses
    (category, amount_cents, expense_date, trip_id, notes, created_by)
  values
    (p_category, p_amount_cents, p_expense_date, p_trip_id, nullif(btrim(p_notes), ''), auth.uid())
  returning id into v_id;

  perform public.logistics_finance_audit(
    'logistics_expense.created', 'logistics_expense', v_id,
    jsonb_build_object(
      'category', p_category,
      'amount_cents', p_amount_cents,
      'expense_date', p_expense_date,
      'trip_id', p_trip_id
    )
  );

  return v_id;
end;
$$;

create or replace function public.update_expense(
  p_id uuid,
  p_category text,
  p_amount_cents bigint,
  p_expense_date date,
  p_trip_id uuid default null,
  p_notes text default null
)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  perform public.logistics_finance_assert_owner();

  if p_amount_cents is null or p_amount_cents <= 0 then
    raise exception 'amount must be greater than zero' using errcode = '22023';
  end if;
  if p_expense_date is null then
    raise exception 'expense date is required' using errcode = '22023';
  end if;
  if p_expense_date > (now() at time zone 'America/Monterrey')::date + 1
     or p_expense_date < date '2000-01-01' then
    raise exception 'invalid expense date' using errcode = '22023';
  end if;

  update public.logistics_expenses
     set category = p_category,
         amount_cents = p_amount_cents,
         expense_date = p_expense_date,
         trip_id = p_trip_id,
         notes = nullif(btrim(p_notes), ''),
         updated_at = now()
   where id = p_id;

  if not found then
    raise exception 'expense not found' using errcode = 'P0002';
  end if;

  perform public.logistics_finance_audit(
    'logistics_expense.updated', 'logistics_expense', p_id,
    jsonb_build_object(
      'category', p_category,
      'amount_cents', p_amount_cents,
      'expense_date', p_expense_date,
      'trip_id', p_trip_id
    )
  );
end;
$$;

create or replace function public.delete_expense(p_id uuid)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_row public.logistics_expenses;
begin
  perform public.logistics_finance_assert_owner();

  delete from public.logistics_expenses
   where id = p_id
  returning * into v_row;

  if not found then
    raise exception 'expense not found' using errcode = 'P0002';
  end if;

  perform public.logistics_finance_audit(
    'logistics_expense.deleted', 'logistics_expense', p_id,
    jsonb_build_object(
      'category', v_row.category,
      'amount_cents', v_row.amount_cents,
      'expense_date', v_row.expense_date
    )
  );
end;
$$;

create or replace function public.upsert_budget(
  p_month date,
  p_category text,
  p_amount_cents bigint
)
returns uuid
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_id uuid;
  v_month date;
begin
  perform public.logistics_finance_assert_owner();

  if p_month is null then
    raise exception 'month is required' using errcode = '22023';
  end if;
  if p_amount_cents is null or p_amount_cents < 0 then
    raise exception 'amount must not be negative' using errcode = '22023';
  end if;

  v_month := date_trunc('month', p_month)::date;

  insert into public.logistics_budgets (month, category, amount_cents, created_by)
  values (v_month, p_category, p_amount_cents, auth.uid())
  on conflict (month, category) do update
    set amount_cents = excluded.amount_cents,
        updated_at = now()
  returning id into v_id;

  perform public.logistics_finance_audit(
    'logistics_budget.upserted', 'logistics_budget', v_id,
    jsonb_build_object(
      'month', v_month,
      'category', p_category,
      'amount_cents', p_amount_cents
    )
  );

  return v_id;
end;
$$;

-- ---------------------------------------------------------------------------
-- Read-only reporting RPCs (owner only)
-- ---------------------------------------------------------------------------

-- Monthly summary. Pending balances are as of now (all open ledger entries).
create or replace function public.logistics_finance_summary(p_month date)
returns table (
  month date,
  billed_cents bigint,
  carrier_costs_cents bigint,
  paid_to_carriers_cents bigint,
  collected_cents bigint,
  expenses_cents bigint,
  pending_receivable_cents bigint,
  pending_payable_cents bigint,
  uafir_cents bigint
)
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_start timestamptz;
  v_end timestamptz;
  v_month date;
  v_billed bigint;
  v_costs bigint;
  v_paid bigint;
  v_collected bigint;
  v_expenses bigint;
  v_receivable bigint;
  v_payable bigint;
begin
  perform public.logistics_finance_assert_owner();

  if p_month is null then
    raise exception 'month is required' using errcode = '22023';
  end if;

  v_month := date_trunc('month', p_month)::date;
  v_start := v_month::timestamp at time zone 'America/Monterrey';
  v_end := (v_month + interval '1 month')::timestamp at time zone 'America/Monterrey';

  select
    coalesce(sum(l.amount_cents) filter (
      where l.kind = 'cobro' and l.created_at >= v_start and l.created_at < v_end), 0),
    coalesce(sum(l.amount_cents) filter (
      where l.kind = 'pago' and l.created_at >= v_start and l.created_at < v_end), 0),
    coalesce(sum(l.amount_cents) filter (
      where l.kind = 'pago' and l.status = 'paid' and l.paid_at >= v_start and l.paid_at < v_end), 0),
    coalesce(sum(l.amount_cents) filter (
      where l.kind = 'cobro' and l.status = 'paid' and l.paid_at >= v_start and l.paid_at < v_end), 0),
    coalesce(sum(l.amount_cents) filter (
      where l.kind = 'cobro' and l.status = 'pending'), 0),
    coalesce(sum(l.amount_cents) filter (
      where l.kind = 'pago' and l.status = 'pending'), 0)
  into v_billed, v_costs, v_paid, v_collected, v_receivable, v_payable
  from public.freight_ledger l
  where l.status <> 'cancelled';

  select coalesce(sum(e.amount_cents), 0)
    into v_expenses
    from public.logistics_expenses e
   where e.expense_date >= v_month
     and e.expense_date < (v_month + interval '1 month')::date;

  return query
  select
    v_month,
    v_billed,
    v_costs,
    v_paid,
    v_collected,
    v_expenses,
    v_receivable,
    v_payable,
    v_billed - v_costs - v_expenses;
end;
$$;

-- Cash flow by month (cash basis), including months with no movement.
create or replace function public.logistics_cash_flow(p_from date, p_to date)
returns table (
  period date,
  inflow_cents bigint,
  outflow_cents bigint,
  net_cents bigint
)
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_from date;
  v_to date;
  v_start timestamptz;
  v_end timestamptz;
begin
  perform public.logistics_finance_assert_owner();

  if p_from is null or p_to is null or p_from > p_to then
    raise exception 'invalid date range' using errcode = '22023';
  end if;
  if p_to - p_from > 366 * 5 then
    raise exception 'date range too large' using errcode = '22023';
  end if;

  v_from := date_trunc('month', p_from)::date;
  v_to := date_trunc('month', p_to)::date;
  v_start := p_from::timestamp at time zone 'America/Monterrey';
  v_end := (p_to + 1)::timestamp at time zone 'America/Monterrey';

  return query
  with months as (
    select generate_series(v_from, v_to, interval '1 month')::date as m
  ),
  ledger as (
    select
      date_trunc('month', l.paid_at at time zone 'America/Monterrey')::date as m,
      sum(l.amount_cents) filter (where l.kind = 'cobro') as inflow,
      sum(l.amount_cents) filter (where l.kind = 'pago') as outflow
    from public.freight_ledger l
    where l.status = 'paid'
      and l.paid_at >= v_start
      and l.paid_at < v_end
    group by 1
  ),
  exp as (
    select date_trunc('month', e.expense_date)::date as m,
           sum(e.amount_cents) as outflow
    from public.logistics_expenses e
    where e.expense_date >= p_from
      and e.expense_date <= p_to
    group by 1
  )
  select
    months.m,
    coalesce(ledger.inflow, 0)::bigint,
    (coalesce(ledger.outflow, 0) + coalesce(exp.outflow, 0))::bigint,
    (coalesce(ledger.inflow, 0) - coalesce(ledger.outflow, 0) - coalesce(exp.outflow, 0))::bigint
  from months
  left join ledger on ledger.m = months.m
  left join exp on exp.m = months.m
  order by months.m;
end;
$$;

-- Margin per trip: billed - carrier cost - trip-linked expenses.
create or replace function public.logistics_trip_margins(p_from date, p_to date)
returns table (
  trip_id uuid,
  revenue_cents bigint,
  cost_cents bigint,
  expenses_cents bigint,
  margin_cents bigint,
  margin_pct numeric
)
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_start timestamptz;
  v_end timestamptz;
begin
  perform public.logistics_finance_assert_owner();

  if p_from is null or p_to is null or p_from > p_to then
    raise exception 'invalid date range' using errcode = '22023';
  end if;

  v_start := p_from::timestamp at time zone 'America/Monterrey';
  v_end := (p_to + 1)::timestamp at time zone 'America/Monterrey';

  return query
  with led as (
    select
      l.trip_id as tid,
      coalesce(sum(l.amount_cents) filter (where l.kind = 'cobro'), 0) as revenue,
      coalesce(sum(l.amount_cents) filter (where l.kind = 'pago'), 0) as cost
    from public.freight_ledger l
    where l.trip_id is not null
      and l.status <> 'cancelled'
      and l.created_at >= v_start
      and l.created_at < v_end
    group by l.trip_id
  ),
  exp as (
    select e.trip_id as tid, sum(e.amount_cents) as total
    from public.logistics_expenses e
    where e.trip_id is not null
      and e.expense_date >= p_from
      and e.expense_date <= p_to
    group by e.trip_id
  ),
  joined as (
    select
      coalesce(led.tid, exp.tid) as tid,
      coalesce(led.revenue, 0) as revenue,
      coalesce(led.cost, 0) as cost,
      coalesce(exp.total, 0) as expenses
    from led
    full join exp on exp.tid = led.tid
  )
  select
    j.tid,
    j.revenue::bigint,
    j.cost::bigint,
    j.expenses::bigint,
    (j.revenue - j.cost - j.expenses)::bigint,
    case
      when j.revenue = 0 then null
      else round((j.revenue - j.cost - j.expenses)::numeric * 100 / j.revenue, 2)
    end
  from joined j
  order by (j.revenue - j.cost - j.expenses) desc, j.tid;
end;
$$;

-- ---------------------------------------------------------------------------
-- Function privileges: authenticated only (the owner check runs inside).
-- ---------------------------------------------------------------------------

revoke all on function public.create_expense(text, bigint, date, uuid, text) from public, anon;
revoke all on function public.update_expense(uuid, text, bigint, date, uuid, text) from public, anon;
revoke all on function public.delete_expense(uuid) from public, anon;
revoke all on function public.upsert_budget(date, text, bigint) from public, anon;
revoke all on function public.logistics_finance_summary(date) from public, anon;
revoke all on function public.logistics_cash_flow(date, date) from public, anon;
revoke all on function public.logistics_trip_margins(date, date) from public, anon;

grant execute on function public.create_expense(text, bigint, date, uuid, text) to authenticated;
grant execute on function public.update_expense(uuid, text, bigint, date, uuid, text) to authenticated;
grant execute on function public.delete_expense(uuid) to authenticated;
grant execute on function public.upsert_budget(date, text, bigint) to authenticated;
grant execute on function public.logistics_finance_summary(date) to authenticated;
grant execute on function public.logistics_cash_flow(date, date) to authenticated;
grant execute on function public.logistics_trip_margins(date, date) to authenticated;