-- L10 · Finanzas de Logística, base de datos (L-D2, docs/plan-logistica.md).
--
-- Everything here belongs to the principal of Logística (JP, role `logistics`,
-- aal2) and to the platform admin. No employee of Logística reads or writes any
-- of it, whatever permission they hold: Finanzas is not delegable (§1.1) and
-- `has_logistics_permission` is never asked. A client, a carrier, an operator
-- and anon touch nothing.
--
--   * Tables with RLS (select for the principal and the admin; every write is
--     an RPC, audited in audit_log): finance_expenses (a cost with its date and
--     optionally the trip it belongs to), finance_fixed_costs (recurring
--     monthly costs) and finance_budgets (a monthly amount per cost type, or
--     the revenue target).
--   * Reads, as security definer RPCs that return only aggregates and the
--     columns the principal needs. Accrual (devengado) and cash (flujo) are
--     separate functions on purpose, so one never hides in the other:
--       - logistics_finance_accrual: revenue at the delivery month, carrier
--         cost, direct trip expenses, margin, operating expenses, fixed costs,
--         UAFIR (monthly and cumulative) and the result after taxes and
--         financing;
--       - logistics_finance_cashflow: what was collected from clients, paid to
--         carriers and paid in expenses (by the date it was paid);
--       - logistics_finance_open_items: receivables and payables with their
--         due date, the days overdue and the aging bucket;
--       - logistics_finance_trip_margins: margin per delivered trip;
--       - logistics_finance_budget_vs_actual: a month against its budget.
--   * Authorizing payments (L-D2): the decision that today belongs to the admin
--     (approve or reject a quick pay request) also becomes an RPC of the
--     principal alone (logistics_approve_quick_pay, logistics_reject_quick_pay),
--     with logistics_payment_inbox and logistics_quick_pay_exposure to read what
--     waits. The admin keeps admin_approve_quick_pay and admin_reject_quick_pay
--     with the same rules: both pairs call one shared function each, so the rule
--     lives once. Nothing of admin_freight_ledger changes.
--
-- Revert: drop the new functions and tables and restore the bodies of
-- admin_approve_quick_pay / admin_reject_quick_pay from I4 and I5.
--
-- Months are calendar months in America/Mexico_City (D02). Amounts are cents.

-- ---------------------------------------------------------------------------
-- Gate and lists
-- ---------------------------------------------------------------------------

-- The only callers of Finanzas: the principal (aal2) and the admin. An employee
-- of Logística is neither. Invoker rights: it only composes two helpers that
-- the clients already execute.
create function public.logistics_finance_allowed()
returns boolean
language sql
stable
set search_path = ''
as $$
  select public.is_logistics() or public.is_admin();
$$;

revoke all on function public.logistics_finance_allowed() from public, anon;
grant execute on function public.logistics_finance_allowed() to authenticated;

-- The cost types. `taxes` and `financial` are below the UAFIR line (before
-- financing and taxes); the rest are operating. A new type is a new element
-- here, nothing else. An expense may also be a `fixed_payment`, the payment of
-- a recurring cost (finance_fixed_costs): it moves cash on its paid_on and never
-- accrues (the fixed cost already did), so it is not a type for budgets or fixed
-- costs.
create function public.finance_expense_kinds()
returns text[]
language sql
immutable
set search_path = ''
as $$
  select array['fuel', 'tolls', 'maintenance', 'payroll', 'insurance', 'rent', 'software', 'marketing',
               'taxes', 'financial', 'other'];
$$;

revoke all on function public.finance_expense_kinds() from public, anon;
grant execute on function public.finance_expense_kinds() to authenticated;

-- The months of a range (first days), at most 60. Internal.
create function public.finance_range_months(p_from date, p_to date)
returns setof date
language plpgsql
stable
set search_path = ''
as $$
declare
  v_from date;
  v_to date;
begin
  if p_from is null or p_to is null then
    raise exception 'a range of months is required' using errcode = '22023';
  end if;
  v_from := date_trunc('month', p_from)::date;
  v_to := date_trunc('month', p_to)::date;
  if v_to < v_from then
    raise exception 'the range ends before it starts' using errcode = '22023';
  end if;
  if (extract(year from v_to) - extract(year from v_from)) * 12 + extract(month from v_to) - extract(month from v_from) > 59 then
    raise exception 'the range is longer than 60 months' using errcode = '22023';
  end if;
  return query select m::date from generate_series(v_from, v_to, interval '1 month') m;
end;
$$;

revoke all on function public.finance_range_months(date, date) from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------------
create table public.finance_expenses (
  id uuid primary key default gen_random_uuid(),
  -- The day the cost was incurred (accrual). Month of the cost, unless it
  -- belongs to a delivered trip (then the month of that delivery).
  spent_on date not null
    constraint finance_expenses_spent_on_range check (spent_on >= date '2020-01-01'),
  amount_cents bigint not null
    constraint finance_expenses_amount_range check (amount_cents > 0 and amount_cents <= 100000000000),
  kind text not null
    constraint finance_expenses_kind_check check (kind = any (public.finance_expense_kinds() || array['fixed_payment'])),
  description text not null
    constraint finance_expenses_description_length check (char_length(description) between 1 and 200),
  -- A direct cost of this trip (tolls, fuel advance, ...). Null: an operating cost.
  trip_id uuid references public.trips (id) on delete restrict,
  -- The day it was paid (cash). Null: still payable.
  paid_on date
    constraint finance_expenses_paid_on_range check (paid_on is null or paid_on >= date '2020-01-01'),
  created_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

comment on table public.finance_expenses is
  'Costs of the platform (L10): accrual by spent_on (or the delivery month of its trip), cash by paid_on. Principal of Logística and admin only.';

create index finance_expenses_spent_on_idx on public.finance_expenses (spent_on);
create index finance_expenses_paid_on_idx on public.finance_expenses (paid_on) where paid_on is not null;
create index finance_expenses_trip_idx on public.finance_expenses (trip_id) where trip_id is not null;

create table public.finance_fixed_costs (
  id uuid primary key default gen_random_uuid(),
  name text not null
    constraint finance_fixed_costs_name_length check (char_length(name) between 1 and 120),
  kind text not null
    constraint finance_fixed_costs_kind_check check (kind = any (public.finance_expense_kinds())),
  amount_cents bigint not null
    constraint finance_fixed_costs_amount_range check (amount_cents > 0 and amount_cents <= 100000000000),
  -- First and last month it applies (first days of the month, last inclusive).
  starts_on date not null
    constraint finance_fixed_costs_starts_on_month check (starts_on = date_trunc('month', starts_on)::date),
  ends_on date
    constraint finance_fixed_costs_ends_on_month check (ends_on is null or ends_on = date_trunc('month', ends_on)::date),
  created_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint finance_fixed_costs_period check (ends_on is null or ends_on >= starts_on),
  constraint finance_fixed_costs_starts_on_range check (starts_on >= date '2020-01-01')
);

comment on table public.finance_fixed_costs is
  'Recurring monthly costs (L10): accrued and paid in each month of their period. Principal of Logística and admin only.';

create table public.finance_budgets (
  id uuid primary key default gen_random_uuid(),
  month date not null
    constraint finance_budgets_month_first check (month = date_trunc('month', month)::date),
  -- A cost type, or `revenue` for the income target.
  kind text not null
    constraint finance_budgets_kind_check check (kind = any (public.finance_expense_kinds() || array['revenue'])),
  amount_cents bigint not null
    constraint finance_budgets_amount_range check (amount_cents >= 0 and amount_cents <= 100000000000),
  created_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint finance_budgets_month_kind_key unique (month, kind),
  constraint finance_budgets_month_range check (month >= date '2020-01-01')
);

comment on table public.finance_budgets is
  'Monthly budget per cost type, or the revenue target (L10). Principal of Logística and admin only.';

create trigger finance_expenses_set_updated_at
before update on public.finance_expenses
for each row execute function public.set_updated_at();
create trigger finance_fixed_costs_set_updated_at
before update on public.finance_fixed_costs
for each row execute function public.set_updated_at();
create trigger finance_budgets_set_updated_at
before update on public.finance_budgets
for each row execute function public.set_updated_at();

create trigger finance_expenses_audit_admin
after insert or update or delete on public.finance_expenses
for each row execute function public.audit_admin_action();
create trigger finance_fixed_costs_audit_admin
after insert or update or delete on public.finance_fixed_costs
for each row execute function public.audit_admin_action();
create trigger finance_budgets_audit_admin
after insert or update or delete on public.finance_budgets
for each row execute function public.audit_admin_action();

-- ---------------------------------------------------------------------------
-- Privileges and RLS: the principal and the admin read; nobody writes directly.
-- ---------------------------------------------------------------------------
revoke all on table public.finance_expenses, public.finance_fixed_costs, public.finance_budgets
  from anon, authenticated;
grant select on table public.finance_expenses, public.finance_fixed_costs, public.finance_budgets
  to authenticated;

alter table public.finance_expenses enable row level security;
alter table public.finance_fixed_costs enable row level security;
alter table public.finance_budgets enable row level security;

create policy finance_expenses_select
on public.finance_expenses
for select
to authenticated
using ((select public.logistics_finance_allowed()));

create policy finance_fixed_costs_select
on public.finance_fixed_costs
for select
to authenticated
using ((select public.logistics_finance_allowed()));

create policy finance_budgets_select
on public.finance_budgets
for select
to authenticated
using ((select public.logistics_finance_allowed()));

-- ---------------------------------------------------------------------------
-- Writes (principal and admin)
-- ---------------------------------------------------------------------------
create function public.logistics_add_expense(
  p_spent_on date,
  p_amount_cents bigint,
  p_kind text,
  p_description text,
  p_trip_id uuid default null,
  p_paid_on date default null
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_description text := nullif(btrim(p_description), '');
  v_id uuid;
begin
  if not public.logistics_finance_allowed() then
    raise exception 'only the principal of Logística records expenses' using errcode = '42501';
  end if;
  if p_spent_on is null or p_amount_cents is null or p_amount_cents not between 1 and 100000000000 or v_description is null
     or char_length(v_description) > 200 or p_kind is null
     or not (p_kind = any (public.finance_expense_kinds() || array['fixed_payment'])) then
    raise exception 'a date, a positive amount, a known kind and a description are required' using errcode = '22023';
  end if;
  if p_spent_on > public.freight_today() or (p_paid_on is not null and p_paid_on > public.freight_today()) then
    raise exception 'an expense cannot be dated in the future' using errcode = '22023';
  end if;
  if p_trip_id is not null and not exists (select 1 from public.trips t where t.id = p_trip_id) then
    raise exception 'trip not found' using errcode = 'P0002';
  end if;

  insert into public.finance_expenses (spent_on, amount_cents, kind, description, trip_id, paid_on, created_by)
  values (p_spent_on, p_amount_cents, p_kind, v_description, p_trip_id, p_paid_on, (select auth.uid()))
  returning id into v_id;
  return v_id;
end;
$$;

create function public.logistics_update_expense(
  p_id uuid,
  p_spent_on date,
  p_amount_cents bigint,
  p_kind text,
  p_description text,
  p_trip_id uuid default null,
  p_paid_on date default null
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_description text := nullif(btrim(p_description), '');
begin
  if not public.logistics_finance_allowed() then
    raise exception 'only the principal of Logística edits expenses' using errcode = '42501';
  end if;
  if p_spent_on is null or p_amount_cents is null or p_amount_cents not between 1 and 100000000000 or v_description is null
     or char_length(v_description) > 200 or p_kind is null
     or not (p_kind = any (public.finance_expense_kinds() || array['fixed_payment'])) then
    raise exception 'a date, a positive amount, a known kind and a description are required' using errcode = '22023';
  end if;
  if p_spent_on > public.freight_today() or (p_paid_on is not null and p_paid_on > public.freight_today()) then
    raise exception 'an expense cannot be dated in the future' using errcode = '22023';
  end if;
  if p_trip_id is not null and not exists (select 1 from public.trips t where t.id = p_trip_id) then
    raise exception 'trip not found' using errcode = 'P0002';
  end if;

  update public.finance_expenses
  set spent_on = p_spent_on, amount_cents = p_amount_cents, kind = p_kind, description = v_description,
      trip_id = p_trip_id, paid_on = p_paid_on
  where id = p_id;
  if not found then
    raise exception 'expense not found' using errcode = 'P0002';
  end if;
end;
$$;

create function public.logistics_delete_expense(p_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not public.logistics_finance_allowed() then
    raise exception 'only the principal of Logística deletes expenses' using errcode = '42501';
  end if;
  delete from public.finance_expenses where id = p_id;
  if not found then
    raise exception 'expense not found' using errcode = 'P0002';
  end if;
end;
$$;

create function public.logistics_add_fixed_cost(
  p_name text,
  p_kind text,
  p_amount_cents bigint,
  p_starts_on date,
  p_ends_on date default null
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_name text := nullif(btrim(p_name), '');
  v_start date := date_trunc('month', p_starts_on)::date;
  v_end date := date_trunc('month', p_ends_on)::date;
  v_id uuid;
begin
  if not public.logistics_finance_allowed() then
    raise exception 'only the principal of Logística records fixed costs' using errcode = '42501';
  end if;
  if v_name is null or char_length(v_name) > 120 or p_amount_cents is null or p_amount_cents not between 1 and 100000000000
     or v_start is null or p_kind is null or not (p_kind = any (public.finance_expense_kinds()))
     or (v_end is not null and v_end < v_start) then
    raise exception 'a name, a known kind, a positive amount and a valid period are required' using errcode = '22023';
  end if;

  insert into public.finance_fixed_costs (name, kind, amount_cents, starts_on, ends_on, created_by)
  values (v_name, p_kind, p_amount_cents, v_start, v_end, (select auth.uid()))
  returning id into v_id;
  return v_id;
end;
$$;

create function public.logistics_update_fixed_cost(
  p_id uuid,
  p_name text,
  p_kind text,
  p_amount_cents bigint,
  p_starts_on date,
  p_ends_on date default null
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_name text := nullif(btrim(p_name), '');
  v_start date := date_trunc('month', p_starts_on)::date;
  v_end date := date_trunc('month', p_ends_on)::date;
begin
  if not public.logistics_finance_allowed() then
    raise exception 'only the principal of Logística edits fixed costs' using errcode = '42501';
  end if;
  if v_name is null or char_length(v_name) > 120 or p_amount_cents is null or p_amount_cents not between 1 and 100000000000
     or v_start is null or p_kind is null or not (p_kind = any (public.finance_expense_kinds()))
     or (v_end is not null and v_end < v_start) then
    raise exception 'a name, a known kind, a positive amount and a valid period are required' using errcode = '22023';
  end if;

  update public.finance_fixed_costs
  set name = v_name, kind = p_kind, amount_cents = p_amount_cents, starts_on = v_start, ends_on = v_end
  where id = p_id;
  if not found then
    raise exception 'fixed cost not found' using errcode = 'P0002';
  end if;
end;
$$;

-- Sets the budget of a month and a type (a cost type or `revenue`); sets it
-- again to change it. Returns the budget's id.
create function public.logistics_set_budget(p_month date, p_kind text, p_amount_cents bigint)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_month date := date_trunc('month', p_month)::date;
  v_id uuid;
begin
  if not public.logistics_finance_allowed() then
    raise exception 'only the principal of Logística sets budgets' using errcode = '42501';
  end if;
  if v_month is null or p_kind is null or not (p_kind = any (public.finance_expense_kinds() || array['revenue']))
     or p_amount_cents is null or p_amount_cents < 0 or p_amount_cents > 100000000000 then
    raise exception 'a month, a known kind and an amount of zero or more are required' using errcode = '22023';
  end if;

  insert into public.finance_budgets (month, kind, amount_cents, created_by)
  values (v_month, p_kind, p_amount_cents, (select auth.uid()))
  on conflict (month, kind) do update set amount_cents = excluded.amount_cents
  returning id into v_id;
  return v_id;
end;
$$;

create function public.logistics_delete_budget(p_month date, p_kind text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not public.logistics_finance_allowed() then
    raise exception 'only the principal of Logística deletes budgets' using errcode = '42501';
  end if;
  delete from public.finance_budgets where month = date_trunc('month', p_month)::date and kind = p_kind;
  if not found then
    raise exception 'budget not found' using errcode = 'P0002';
  end if;
end;
$$;

-- ---------------------------------------------------------------------------
-- Accrual (devengado)
-- ---------------------------------------------------------------------------

-- Each expense with the month it accrues in: the delivery month of its trip
-- when that trip was delivered and not cancelled (the cost sits next to the
-- revenue it earned), else the month of spent_on. Internal.
create function public.finance_expenses_accrued()
returns table (expense_id uuid, accrual_month date, kind text, amount_cents bigint, trip_id uuid, below_line boolean, in_margin boolean)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
begin
  if not public.logistics_finance_allowed() then
    raise exception 'only the principal of Logística reads Finanzas' using errcode = '42501';
  end if;
  return query
  select e.id,
         date_trunc('month', coalesce(
           case when f.client_status is distinct from 'cancelled'::public.freight_client_status
                     and t.delivered_at is not null
                then (t.delivered_at at time zone 'America/Mexico_City')::date
           end,
           e.spent_on))::date,
         e.kind, e.amount_cents, e.trip_id, e.kind in ('taxes', 'financial'),
         -- the cost of a trip counted in the margin: the same trips that have revenue
         (f.client_status is distinct from 'cancelled'::public.freight_client_status and t.delivered_at is not null)
  from public.finance_expenses e
  left join public.trips t on t.id = e.trip_id
  left join public.freight_ledgers f on f.trip_id = e.trip_id
  where e.kind <> 'fixed_payment';
end;
$$;

revoke all on function public.finance_expenses_accrued() from public, anon, authenticated, service_role;

-- Per month: the revenue of the trips delivered in it (what Fulmis invoices the
-- client), the carrier cost (the carrier's net less an approved quick pay fee,
-- which the carrier does not receive), the direct expenses of those trips, the
-- margin (so it adds up the trip margins; the costs of a trip not yet delivered
-- or cancelled are operating expenses until it is), the operating expenses and fixed costs, the UAFIR (before financing
-- and taxes), its running total from the first month of the range, and the
-- result after the `taxes` and `financial` costs. A month with nothing is a
-- row of zeros. Cancelled ledgers are out.
create function public.logistics_finance_accrual(p_from date, p_to date)
returns table (
  month date,
  revenue_cents bigint,
  carrier_cost_cents bigint,
  trip_expenses_cents bigint,
  margin_cents bigint,
  margin_bps integer,
  operating_expenses_cents bigint,
  fixed_costs_cents bigint,
  uafir_cents bigint,
  uafir_cumulative_cents bigint,
  below_line_cents bigint,
  net_result_cents bigint
)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
begin
  if not public.logistics_finance_allowed() then
    raise exception 'only the principal of Logística reads Finanzas' using errcode = '42501';
  end if;
  return query
  with months as (
    select m from public.finance_range_months(p_from, p_to) m
  ),
  rev as (
    select date_trunc('month', t.delivered_at at time zone 'America/Mexico_City')::date as m,
           sum(f.client_amount_cents)::bigint as revenue,
           sum(f.carrier_net_cents
               - case when f.quick_pay_approved_at is not null then coalesce(f.quick_pay_fee_cents, 0) else 0 end
           )::bigint as carrier_cost
    from public.freight_ledgers f
    join public.trips t on t.id = f.trip_id
    where f.client_status <> 'cancelled' and t.delivered_at is not null
    group by 1
  ),
  exp as (
    select a.accrual_month as m,
           coalesce(sum(a.amount_cents) filter (where a.in_margin and not a.below_line), 0)::bigint as trip_exp,
           coalesce(sum(a.amount_cents) filter (where not coalesce(a.in_margin, false) and not a.below_line), 0)::bigint as opex,
           coalesce(sum(a.amount_cents) filter (where a.below_line), 0)::bigint as below
    from public.finance_expenses_accrued() a
    group by 1
  ),
  fixed as (
    select ms.m,
           coalesce(sum(c.amount_cents) filter (where c.kind not in ('taxes', 'financial')), 0)::bigint as op,
           coalesce(sum(c.amount_cents) filter (where c.kind in ('taxes', 'financial')), 0)::bigint as below
    from months ms
    join public.finance_fixed_costs c on c.starts_on <= ms.m and (c.ends_on is null or c.ends_on >= ms.m)
    group by ms.m
  ),
  monthly as (
    select ms.m,
           coalesce(r.revenue, 0) as revenue,
           coalesce(r.carrier_cost, 0) as carrier_cost,
           coalesce(e.trip_exp, 0) as trip_exp,
           coalesce(e.opex, 0) as opex,
           coalesce(x.op, 0) as fixed_op,
           coalesce(e.below, 0) + coalesce(x.below, 0) as below
    from months ms
    left join rev r on r.m = ms.m
    left join exp e on e.m = ms.m
    left join fixed x on x.m = ms.m
  ),
  calc as (
    select m, revenue, carrier_cost, trip_exp, opex, fixed_op, below,
           revenue - carrier_cost - trip_exp as margin,
           revenue - carrier_cost - trip_exp - opex - fixed_op as uafir
    from monthly
  )
  select c.m, c.revenue, c.carrier_cost, c.trip_exp, c.margin,
         case when c.revenue > 0 then round(c.margin * 10000.0 / c.revenue)::integer end,
         c.opex, c.fixed_op, c.uafir,
         sum(c.uafir) over (order by c.m)::bigint,
         c.below, c.uafir - c.below
  from calc c
  order by c.m;
end;
$$;

-- ---------------------------------------------------------------------------
-- Cash (flujo)
-- ---------------------------------------------------------------------------

-- Per month, by the day the money moved: collected from clients, paid to
-- carriers (SPEI recorded in freight_payments), expenses paid (paid_on) and the
-- payments of recurring costs (expenses of type `fixed_payment`, by paid_on). A
-- recurring cost alone moves no cash: it has no payment date. Nothing here
-- depends on when a cost was incurred or a trip delivered.
create function public.logistics_finance_cashflow(p_from date, p_to date)
returns table (
  month date,
  collected_cents bigint,
  carrier_paid_cents bigint,
  expenses_paid_cents bigint,
  fixed_costs_paid_cents bigint,
  net_cash_cents bigint,
  net_cash_cumulative_cents bigint
)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
begin
  if not public.logistics_finance_allowed() then
    raise exception 'only the principal of Logística reads Finanzas' using errcode = '42501';
  end if;
  return query
  with months as (
    select m from public.finance_range_months(p_from, p_to) m
  ),
  pay as (
    select date_trunc('month', p.paid_on)::date as m,
           coalesce(sum(p.amount_cents) filter (where p.direction = 'client_to_fulmis'), 0)::bigint as collected,
           coalesce(sum(p.amount_cents) filter (where p.direction = 'fulmis_to_carrier'), 0)::bigint as carrier
    from public.freight_payments p
    group by 1
  ),
  exp as (
    select date_trunc('month', e.paid_on)::date as m,
           coalesce(sum(e.amount_cents) filter (where e.kind <> 'fixed_payment'), 0)::bigint as paid,
           coalesce(sum(e.amount_cents) filter (where e.kind = 'fixed_payment'), 0)::bigint as fixed_paid
    from public.finance_expenses e
    where e.paid_on is not null
    group by 1
  ),
  monthly as (
    select ms.m,
           coalesce(p.collected, 0) as collected,
           coalesce(p.carrier, 0) as carrier,
           coalesce(e.paid, 0) as exp_paid,
           coalesce(e.fixed_paid, 0) as fixed_paid
    from months ms
    left join pay p on p.m = ms.m
    left join exp e on e.m = ms.m
  )
  select c.m, c.collected, c.carrier, c.exp_paid, c.fixed_paid,
         c.collected - c.carrier - c.exp_paid - c.fixed_paid,
         sum(c.collected - c.carrier - c.exp_paid - c.fixed_paid) over (order by c.m)::bigint
  from monthly c
  order by c.m;
end;
$$;

-- ---------------------------------------------------------------------------
-- Receivables and payables
-- ---------------------------------------------------------------------------

-- What clients owe Fulmis (`receivable`) and what Fulmis owes carriers
-- (`payable`) on delivered trips, with the due date, the status as the ledger
-- reads it today, the days past due and the aging bucket (`not_due`, `1_30`,
-- `31_60`, `61_90`, `over_90`, `no_due_date`). A payable is net of an approved
-- quick pay fee. Paid, written off and cancelled sides are out.
create function public.logistics_finance_open_items(p_kind text default null)
returns table (
  kind text,
  ledger_id uuid,
  trip_id uuid,
  counterparty_company_id uuid,
  counterparty_name text,
  open_cents bigint,
  due_on date,
  status text,
  days_overdue integer,
  aging_bucket text
)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
begin
  if not public.logistics_finance_allowed() then
    raise exception 'only the principal of Logística reads Finanzas' using errcode = '42501';
  end if;
  if p_kind is not null and p_kind not in ('receivable', 'payable') then
    raise exception 'the kind is receivable or payable' using errcode = '22023';
  end if;
  return query
  with items as (
    select 'receivable'::text as kind, f.id as ledger_id, t.id as trip_id, t.shipper_company_id as company_id,
           sc.legal_name as company_name,
           (f.client_amount_cents - f.client_paid_cents)::bigint as open_cents,
           f.client_due_on as due_on,
           public.freight_effective_client_status(f.client_status, f.client_due_on)::text as status
    from public.freight_ledgers f
    join public.trips t on t.id = f.trip_id
    join public.companies sc on sc.id = t.shipper_company_id
    where t.delivered_at is not null
      and f.client_status in ('pending', 'invoiced', 'overdue')
      and f.client_amount_cents > f.client_paid_cents
    union all
    select 'payable', f.id, t.id, t.carrier_company_id, cc.legal_name,
           (f.carrier_net_cents
             - case when f.quick_pay_approved_at is not null then coalesce(f.quick_pay_fee_cents, 0) else 0 end
             - f.carrier_paid_cents)::bigint,
           f.carrier_due_on,
           public.freight_effective_carrier_status(f.carrier_status, f.carrier_due_on, f.client_status)::text
    from public.freight_ledgers f
    join public.trips t on t.id = f.trip_id
    join public.companies cc on cc.id = t.carrier_company_id
    where t.delivered_at is not null
      and f.carrier_status in ('pending', 'on_hold', 'quick_pay_requested', 'scheduled')
      and f.carrier_net_cents
          - case when f.quick_pay_approved_at is not null then coalesce(f.quick_pay_fee_cents, 0) else 0 end
          > f.carrier_paid_cents
  ),
  aged as (
    select i.*, case when i.due_on is null then null else greatest(public.freight_today() - i.due_on, 0) end as late
    from items i
    where p_kind is null or i.kind = p_kind
  )
  select a.kind, a.ledger_id, a.trip_id, a.company_id, a.company_name, a.open_cents, a.due_on, a.status,
         coalesce(a.late, 0)::integer,
         case
           when a.due_on is null then 'no_due_date'
           when a.late = 0 then 'not_due'
           when a.late <= 30 then '1_30'
           when a.late <= 60 then '31_60'
           when a.late <= 90 then '61_90'
           else 'over_90'
         end
  from aged a
  order by a.kind, a.due_on nulls last, a.trip_id;
end;
$$;

-- ---------------------------------------------------------------------------
-- Margin per trip
-- ---------------------------------------------------------------------------

-- The trips delivered in the range (not cancelled), each with its revenue, its
-- carrier cost, its direct expenses (finance_expenses.trip_id) and the margin.
-- The margins of a month add up to the month of logistics_finance_accrual.
create function public.logistics_finance_trip_margins(p_from date, p_to date)
returns table (
  trip_id uuid,
  load_id uuid,
  origin_city text,
  destination_city text,
  shipper_name text,
  carrier_name text,
  delivered_at timestamptz,
  revenue_cents bigint,
  carrier_cost_cents bigint,
  trip_expenses_cents bigint,
  margin_cents bigint,
  margin_bps integer
)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_from date;
  v_to date;
begin
  if not public.logistics_finance_allowed() then
    raise exception 'only the principal of Logística reads Finanzas' using errcode = '42501';
  end if;
  select min(m), max(m) + interval '1 month' into v_from, v_to from public.finance_range_months(p_from, p_to) m;
  return query
  with exp as (
    -- The helper runs once; its rows are grouped by trip and joined below.
    select a.trip_id, sum(a.amount_cents)::bigint as total
    from public.finance_expenses_accrued() a
    where a.trip_id is not null and a.in_margin and not a.below_line
    group by a.trip_id
  ), per_trip as (
    select t.id as trip_id, t.load_id, l.origin_city, l.destination_city, sc.legal_name as shipper_name,
           cc.legal_name as carrier_name, t.delivered_at,
           f.client_amount_cents as revenue,
           (f.carrier_net_cents
             - case when f.quick_pay_approved_at is not null then coalesce(f.quick_pay_fee_cents, 0) else 0 end
           ) as carrier_cost,
           coalesce(e.total, 0)::bigint as trip_exp
    from public.freight_ledgers f
    join public.trips t on t.id = f.trip_id
    left join exp e on e.trip_id = t.id
    join public.loads l on l.id = t.load_id
    join public.companies sc on sc.id = t.shipper_company_id
    join public.companies cc on cc.id = t.carrier_company_id
    where f.client_status <> 'cancelled'
      and t.delivered_at is not null
      and (t.delivered_at at time zone 'America/Mexico_City')::date >= v_from
      and (t.delivered_at at time zone 'America/Mexico_City')::date < v_to
  )
  select p.trip_id, p.load_id, p.origin_city, p.destination_city, p.shipper_name, p.carrier_name, p.delivered_at,
         p.revenue, p.carrier_cost::bigint, p.trip_exp, (p.revenue - p.carrier_cost - p.trip_exp)::bigint,
         case when p.revenue > 0
              then round((p.revenue - p.carrier_cost - p.trip_exp) * 10000.0 / p.revenue)::integer end
  from per_trip p
  order by p.delivered_at desc, p.trip_id;
end;
$$;

-- ---------------------------------------------------------------------------
-- A month against its budget
-- ---------------------------------------------------------------------------

-- Per type (and `revenue`): the budget of the month (null if none), what
-- accrued (expenses of the month and the fixed costs of its period; for
-- `revenue`, the revenue of the trips delivered in it) and the difference
-- actual minus budget (null without a budget). Types with neither are left out.
create function public.logistics_finance_budget_vs_actual(p_month date)
returns table (kind text, budget_cents bigint, actual_cents bigint, variance_cents bigint)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_month date := date_trunc('month', p_month)::date;
begin
  if not public.logistics_finance_allowed() then
    raise exception 'only the principal of Logística reads Finanzas' using errcode = '42501';
  end if;
  if v_month is null then
    raise exception 'a month is required' using errcode = '22023';
  end if;
  return query
  with actual as (
    select a.kind, sum(a.amount_cents)::bigint as amount
    from public.finance_expenses_accrued() a
    where a.accrual_month = v_month
    group by a.kind
    union all
    select c.kind, sum(c.amount_cents)::bigint
    from public.finance_fixed_costs c
    where c.starts_on <= v_month and (c.ends_on is null or c.ends_on >= v_month)
    group by c.kind
    union all
    select 'revenue', coalesce(sum(f.client_amount_cents), 0)::bigint
    from public.freight_ledgers f
    join public.trips t on t.id = f.trip_id
    where f.client_status <> 'cancelled' and t.delivered_at is not null
      and date_trunc('month', t.delivered_at at time zone 'America/Mexico_City')::date = v_month
  ),
  summed as (
    select x.kind, sum(x.amount)::bigint as amount from actual x group by x.kind
  )
  select k.kind, b.amount_cents, coalesce(s.amount, 0)::bigint,
         case when b.amount_cents is null then null else coalesce(s.amount, 0) - b.amount_cents end
  from (select unnest(public.finance_expense_kinds() || array['revenue']) as kind) k
  left join public.finance_budgets b on b.month = v_month and b.kind = k.kind
  left join summed s on s.kind = k.kind
  where b.amount_cents is not null or coalesce(s.amount, 0) <> 0
  order by (k.kind = 'revenue') desc, k.kind;
end;
$$;

-- ---------------------------------------------------------------------------
-- Authorizing payments: the principal alone (L-D2)
-- ---------------------------------------------------------------------------

-- The rule of the approval, once. Same as I5 (20261110214100_quick_pay_validated_cfdi.sql
-- admin_approve_quick_pay). The two callers below decide who may; it asks again
-- for the admin or the principal, so it holds even if a grant is ever widened.
-- Nobody calls it directly.
create function public.freight_approve_quick_pay(p_trip_id uuid, p_confirm_over_limit boolean default false)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_ledger public.freight_ledgers;
  v_trip public.trips;
  v_blocker text;
  v_quick_net bigint;
  v_exposure bigint;
  v_limit bigint;
begin
  if not public.logistics_finance_allowed() then
    raise exception 'only the principal of Logística or an admin decides quick pay' using errcode = '42501';
  end if;
  -- One approval at a time: the exposure is a sum over every ledger.
  perform pg_advisory_xact_lock(hashtextextended('public.freight_quick_pay_exposure', 0));

  select * into v_ledger from public.freight_ledgers where trip_id = p_trip_id for update;
  if not found then
    raise exception 'trip not found' using errcode = 'P0002';
  end if;
  if v_ledger.carrier_status <> 'quick_pay_requested' then
    raise exception 'no quick pay request is pending for this trip' using errcode = '55000', detail = 'not_requested';
  end if;
  v_blocker := public.freight_carrier_invoice_blocker(p_trip_id);
  if v_blocker is not null then
    raise exception 'the carrier''s CFDI to Fulmis is not validated' using errcode = '55000', detail = v_blocker;
  end if;

  v_quick_net := v_ledger.carrier_net_cents - v_ledger.quick_pay_fee_cents;
  v_exposure := public.freight_quick_pay_exposure_cents()
    + case when v_ledger.client_status in ('pending', 'invoiced', 'overdue')
           then greatest(v_quick_net - v_ledger.client_paid_cents, 0) else 0 end;
  v_limit := public.freight_quick_pay_exposure_limit_cents();
  if v_limit is not null and v_exposure > v_limit and not coalesce(p_confirm_over_limit, false) then
    raise exception 'the approval goes over the quick pay exposure limit' using errcode = '55000', detail = 'over_limit';
  end if;

  update public.freight_ledgers
  set carrier_status = 'scheduled',
      quick_pay_approved_at = now(),
      quick_pay_approved_by = (select auth.uid())
  where id = v_ledger.id;

  select * into v_trip from public.trips where id = p_trip_id;
  perform public.notify_carrier_staff(
    v_trip.carrier_company_id, v_trip.business_unit_id, 'quick_pay_approved',
    public.freight_notification_data(v_ledger.id, v_quick_net, null)
  );

  return jsonb_build_object('exposureCents', v_exposure, 'limitCents', v_limit);
end;
$$;

revoke all on function public.freight_approve_quick_pay(uuid, boolean) from public, anon, authenticated, service_role;

-- Same as I4 (20261110100100_quick_pay.sql admin_reject_quick_pay), except it
-- asks again for the admin or the principal, as freight_approve_quick_pay does.
-- Nobody calls it directly.
create function public.freight_reject_quick_pay(p_trip_id uuid, p_reason text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_ledger public.freight_ledgers;
  v_trip public.trips;
  v_reason text := nullif(btrim(p_reason), '');
begin
  if not public.logistics_finance_allowed() then
    raise exception 'only the principal of Logística or an admin decides quick pay' using errcode = '42501';
  end if;
  if v_reason is null or char_length(v_reason) > 500 then
    raise exception 'a reason of at most 500 characters is required' using errcode = '22023';
  end if;
  select * into v_ledger from public.freight_ledgers where trip_id = p_trip_id for update;
  if not found then
    raise exception 'trip not found' using errcode = 'P0002';
  end if;
  if v_ledger.carrier_status <> 'quick_pay_requested' then
    raise exception 'no quick pay request is pending for this trip' using errcode = '55000', detail = 'not_requested';
  end if;

  update public.freight_ledgers
  set carrier_status = case
        when client_status = 'paid' then 'scheduled'
        when carrier_due_on < public.freight_today() then 'on_hold'
        else 'pending'
      end::public.freight_carrier_status,
      quick_pay_fee_bps = null,
      quick_pay_fee_cents = null,
      quick_pay_requested_at = null,
      quick_pay_requested_by = null,
      quick_pay_rejected_at = now(),
      quick_pay_rejection_reason = v_reason
  where id = v_ledger.id;

  select * into v_trip from public.trips where id = p_trip_id;
  perform public.notify_carrier_staff(
    v_trip.carrier_company_id, v_trip.business_unit_id, 'quick_pay_rejected',
    public.freight_notification_data(v_ledger.id, v_ledger.carrier_net_cents, jsonb_build_object('reason', v_reason))
  );
end;
$$;

revoke all on function public.freight_reject_quick_pay(uuid, text) from public, anon, authenticated, service_role;

-- Same as I5 (20261110214100_quick_pay_validated_cfdi.sql), except the rule
-- lives in freight_approve_quick_pay. Admins only, as before.
create or replace function public.admin_approve_quick_pay(p_trip_id uuid, p_confirm_over_limit boolean default false)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not public.is_admin() then
    raise exception 'only admins approve quick pay requests' using errcode = '42501';
  end if;
  return public.freight_approve_quick_pay(p_trip_id, p_confirm_over_limit);
end;
$$;

revoke all on function public.admin_approve_quick_pay(uuid, boolean) from public, anon;
grant execute on function public.admin_approve_quick_pay(uuid, boolean) to authenticated;

-- Same as I4 (20261110100100_quick_pay.sql), except the rule lives in
-- freight_reject_quick_pay. Admins only, as before.
create or replace function public.admin_reject_quick_pay(p_trip_id uuid, p_reason text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not public.is_admin() then
    raise exception 'only admins reject quick pay requests' using errcode = '42501';
  end if;
  perform public.freight_reject_quick_pay(p_trip_id, p_reason);
end;
$$;

revoke all on function public.admin_reject_quick_pay(uuid, text) from public, anon;
grant execute on function public.admin_reject_quick_pay(uuid, text) to authenticated;

-- The principal authorizes the early payment of a carrier, with the same rules
-- as the admin (validated CFDI, exposure limit). Not delegable: an employee of
-- Logística is not the principal, whatever they hold. The admin does not come
-- through here (he has admin_approve_quick_pay).
create function public.logistics_approve_quick_pay(p_trip_id uuid, p_confirm_over_limit boolean default false)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not public.is_logistics() then
    raise exception 'only the principal of Logística authorizes payments' using errcode = '42501';
  end if;
  return public.freight_approve_quick_pay(p_trip_id, p_confirm_over_limit);
end;
$$;

create function public.logistics_reject_quick_pay(p_trip_id uuid, p_reason text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not public.is_logistics() then
    raise exception 'only the principal of Logística authorizes payments' using errcode = '42501';
  end if;
  perform public.freight_reject_quick_pay(p_trip_id, p_reason);
end;
$$;

-- What waits for a decision (`quick_pay_request`: the carrier asked for the
-- early payment) and what is authorized and still to be sent (`scheduled`: its
-- payment is scheduled). amount_cents is what the carrier receives (its net less
-- the fee). carrier_invoice_blocker says why a request cannot be approved yet.
create function public.logistics_payment_inbox()
returns table (
  kind text,
  ledger_id uuid,
  trip_id uuid,
  carrier_company_id uuid,
  carrier_name text,
  amount_cents bigint,
  fee_cents bigint,
  due_on date,
  requested_at timestamptz,
  approved_at timestamptz,
  carrier_invoice_blocker text
)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
begin
  if not public.is_logistics() then
    raise exception 'only the principal of Logística authorizes payments' using errcode = '42501';
  end if;
  return query
  select case f.carrier_status when 'quick_pay_requested' then 'quick_pay_request' else 'scheduled' end,
         f.id, t.id, t.carrier_company_id, cc.legal_name,
         (f.carrier_net_cents - coalesce(f.quick_pay_fee_cents, 0) - f.carrier_paid_cents)::bigint,
         f.quick_pay_fee_cents, f.carrier_due_on, f.quick_pay_requested_at, f.quick_pay_approved_at,
         case when f.carrier_status = 'quick_pay_requested' then public.freight_carrier_invoice_blocker(t.id) end
  from public.freight_ledgers f
  join public.trips t on t.id = f.trip_id
  join public.companies cc on cc.id = t.carrier_company_id
  where f.carrier_status in ('quick_pay_requested', 'scheduled')
    and f.carrier_net_cents - coalesce(f.quick_pay_fee_cents, 0) > f.carrier_paid_cents
  order by (f.carrier_status = 'quick_pay_requested') desc, coalesce(f.quick_pay_requested_at, f.updated_at), t.id;
end;
$$;

-- The exposure of the early payments and its limit, for the principal to decide.
create function public.logistics_quick_pay_exposure()
returns table (exposure_cents bigint, limit_cents bigint, fee_bps integer)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not public.is_logistics() then
    raise exception 'only the principal of Logística authorizes payments' using errcode = '42501';
  end if;
  return query
  select public.freight_quick_pay_exposure_cents(), public.freight_quick_pay_exposure_limit_cents(),
         public.freight_quick_pay_fee_bps();
end;
$$;

-- ---------------------------------------------------------------------------
-- Grants: signed in only; each function checks who is calling.
-- ---------------------------------------------------------------------------
revoke all on function
  public.logistics_add_expense(date, bigint, text, text, uuid, date),
  public.logistics_update_expense(uuid, date, bigint, text, text, uuid, date),
  public.logistics_delete_expense(uuid),
  public.logistics_add_fixed_cost(text, text, bigint, date, date),
  public.logistics_update_fixed_cost(uuid, text, text, bigint, date, date),
  public.logistics_set_budget(date, text, bigint),
  public.logistics_delete_budget(date, text),
  public.logistics_finance_accrual(date, date),
  public.logistics_finance_cashflow(date, date),
  public.logistics_finance_open_items(text),
  public.logistics_finance_trip_margins(date, date),
  public.logistics_finance_budget_vs_actual(date),
  public.logistics_approve_quick_pay(uuid, boolean),
  public.logistics_reject_quick_pay(uuid, text),
  public.logistics_payment_inbox(),
  public.logistics_quick_pay_exposure()
  from public, anon;
grant execute on function
  public.logistics_add_expense(date, bigint, text, text, uuid, date),
  public.logistics_update_expense(uuid, date, bigint, text, text, uuid, date),
  public.logistics_delete_expense(uuid),
  public.logistics_add_fixed_cost(text, text, bigint, date, date),
  public.logistics_update_fixed_cost(uuid, text, text, bigint, date, date),
  public.logistics_set_budget(date, text, bigint),
  public.logistics_delete_budget(date, text),
  public.logistics_finance_accrual(date, date),
  public.logistics_finance_cashflow(date, date),
  public.logistics_finance_open_items(text),
  public.logistics_finance_trip_margins(date, date),
  public.logistics_finance_budget_vs_actual(date),
  public.logistics_approve_quick_pay(uuid, boolean),
  public.logistics_reject_quick_pay(uuid, text),
  public.logistics_payment_inbox(),
  public.logistics_quick_pay_exposure()
  to authenticated;
