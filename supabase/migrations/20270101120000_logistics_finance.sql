-- Block: Finance. Expenses, recurring costs, budgets, trip settlements and
-- cash movements for the Logistics operations center.
--
-- Rules:
--   * Every table is read-only for clients: RLS allows SELECT only to Logistics
--     staff with the `finance` permission. All writes go through RPCs.
--   * Accrual basis (devengado) and cash basis (caja) are kept separate:
--       - accrual: invoiced_on / cost_accrued_on / accrued_on
--       - cash:    logistics_cash_movements.moved_on / expenses.paid_on
--   * Depends on: public.trips, public.has_logistics_permission(text) and
--     public.logistics_action_log (from the logistics team migration).

-- ---------------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------------

create table public.logistics_recurring_costs (
  id uuid primary key default gen_random_uuid(),
  expense_type text not null
    check (expense_type in (
      'payroll', 'rent', 'utilities', 'software', 'marketing',
      'insurance', 'taxes', 'professional_fees', 'travel', 'other'
    )),
  description text not null check (length(btrim(description)) between 1 and 200),
  amount numeric(14, 2) not null check (amount > 0),
  start_month date not null
    check (start_month = (start_month - (extract(day from start_month)::int - 1))),
  end_month date
    check (end_month is null or end_month = (end_month - (extract(day from end_month)::int - 1))),
  day_of_month int not null default 1 check (day_of_month between 1 and 28),
  active boolean not null default true,
  created_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (end_month is null or end_month >= start_month)
);

create table public.logistics_expenses (
  id uuid primary key default gen_random_uuid(),
  expense_type text not null
    check (expense_type in (
      'payroll', 'rent', 'utilities', 'software', 'marketing',
      'insurance', 'taxes', 'professional_fees', 'travel', 'other'
    )),
  description text not null check (length(btrim(description)) between 1 and 200),
  amount numeric(14, 2) not null check (amount > 0),
  -- Accrual date (devengado). The accounting month is derived from it.
  accrued_on date not null,
  month date generated always as (accrued_on - (extract(day from accrued_on)::int - 1)) stored,
  due_on date,
  -- Cash date (caja). Null while the expense is unpaid.
  paid_on date,
  recurring_cost_id uuid references public.logistics_recurring_costs (id) on delete set null,
  created_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index logistics_expenses_month_idx on public.logistics_expenses (month);
create index logistics_expenses_paid_on_idx on public.logistics_expenses (paid_on);
create unique index logistics_expenses_recurring_month_uidx
  on public.logistics_expenses (recurring_cost_id, month)
  where recurring_cost_id is not null;

create table public.logistics_budgets (
  id uuid primary key default gen_random_uuid(),
  month date not null unique
    check (month = (month - (extract(day from month)::int - 1))),
  revenue_target numeric(14, 2) not null default 0 check (revenue_target >= 0),
  created_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.logistics_budget_lines (
  id uuid primary key default gen_random_uuid(),
  budget_id uuid not null references public.logistics_budgets (id) on delete cascade,
  expense_type text not null
    check (expense_type in (
      'payroll', 'rent', 'utilities', 'software', 'marketing',
      'insurance', 'taxes', 'professional_fees', 'travel', 'other'
    )),
  amount numeric(14, 2) not null check (amount >= 0),
  unique (budget_id, expense_type)
);

-- Per-trip accounting record: what was invoiced to the client (receivable) and
-- what is owed to the carrier (payable), both on accrual basis.
create table public.logistics_trip_settlements (
  id uuid primary key default gen_random_uuid(),
  trip_id uuid not null unique references public.trips (id) on delete restrict,
  invoiced_amount numeric(14, 2) not null check (invoiced_amount >= 0),
  invoiced_on date not null,
  due_on date,
  carrier_cost numeric(14, 2) not null default 0 check (carrier_cost >= 0),
  cost_accrued_on date not null,
  carrier_due_on date,
  created_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index logistics_trip_settlements_invoiced_on_idx
  on public.logistics_trip_settlements (invoiced_on);
create index logistics_trip_settlements_cost_accrued_on_idx
  on public.logistics_trip_settlements (cost_accrued_on);

-- Cash basis: money actually collected from the client ('in') or paid to the
-- carrier ('out').
create table public.logistics_cash_movements (
  id uuid primary key default gen_random_uuid(),
  settlement_id uuid not null references public.logistics_trip_settlements (id) on delete cascade,
  direction text not null check (direction in ('in', 'out')),
  amount numeric(14, 2) not null check (amount > 0),
  moved_on date not null,
  created_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now()
);

create index logistics_cash_movements_settlement_idx
  on public.logistics_cash_movements (settlement_id);
create index logistics_cash_movements_moved_on_idx
  on public.logistics_cash_movements (moved_on);

-- ---------------------------------------------------------------------------
-- updated_at maintenance
-- ---------------------------------------------------------------------------

create function public.logistics_finance_touch_updated_at()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

create trigger logistics_recurring_costs_touch
  before update on public.logistics_recurring_costs
  for each row execute function public.logistics_finance_touch_updated_at();
create trigger logistics_expenses_touch
  before update on public.logistics_expenses
  for each row execute function public.logistics_finance_touch_updated_at();
create trigger logistics_budgets_touch
  before update on public.logistics_budgets
  for each row execute function public.logistics_finance_touch_updated_at();
create trigger logistics_trip_settlements_touch
  before update on public.logistics_trip_settlements
  for each row execute function public.logistics_finance_touch_updated_at();

-- ---------------------------------------------------------------------------
-- RLS: read-only, Logistics staff with the `finance` permission only.
-- No INSERT/UPDATE/DELETE policies: writes happen through the RPCs below.
-- ---------------------------------------------------------------------------

alter table public.logistics_recurring_costs enable row level security;
alter table public.logistics_expenses enable row level security;
alter table public.logistics_budgets enable row level security;
alter table public.logistics_budget_lines enable row level security;
alter table public.logistics_trip_settlements enable row level security;
alter table public.logistics_cash_movements enable row level security;

revoke all on public.logistics_recurring_costs from anon, authenticated;
revoke all on public.logistics_expenses from anon, authenticated;
revoke all on public.logistics_budgets from anon, authenticated;
revoke all on public.logistics_budget_lines from anon, authenticated;
revoke all on public.logistics_trip_settlements from anon, authenticated;
revoke all on public.logistics_cash_movements from anon, authenticated;

grant select on public.logistics_recurring_costs to authenticated;
grant select on public.logistics_expenses to authenticated;
grant select on public.logistics_budgets to authenticated;
grant select on public.logistics_budget_lines to authenticated;
grant select on public.logistics_trip_settlements to authenticated;
grant select on public.logistics_cash_movements to authenticated;

create policy logistics_recurring_costs_select on public.logistics_recurring_costs
  for select to authenticated
  using (public.has_logistics_permission('finance'));

create policy logistics_expenses_select on public.logistics_expenses
  for select to authenticated
  using (public.has_logistics_permission('finance'));

create policy logistics_budgets_select on public.logistics_budgets
  for select to authenticated
  using (public.has_logistics_permission('finance'));

create policy logistics_budget_lines_select on public.logistics_budget_lines
  for select to authenticated
  using (public.has_logistics_permission('finance'));

create policy logistics_trip_settlements_select on public.logistics_trip_settlements
  for select to authenticated
  using (public.has_logistics_permission('finance'));

create policy logistics_cash_movements_select on public.logistics_cash_movements
  for select to authenticated
  using (public.has_logistics_permission('finance'));

-- ---------------------------------------------------------------------------
-- Internal helpers (not callable by clients)
-- ---------------------------------------------------------------------------

create function public.logistics_assert_finance()
returns void
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if auth.uid() is null or not public.has_logistics_permission('finance') then
    raise exception 'finance permission required' using errcode = '42501';
  end if;
end;
$$;

create function public.logistics_log_finance_action(
  p_action text,
  p_entity_type text,
  p_entity_id uuid,
  p_detail jsonb
)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.logistics_action_log (actor_id, action, entity_type, entity_id, detail)
  values (auth.uid(), p_action, p_entity_type, p_entity_id, coalesce(p_detail, '{}'::jsonb));
end;
$$;

revoke all on function public.logistics_assert_finance() from public, anon, authenticated;
revoke all on function public.logistics_log_finance_action(text, text, uuid, jsonb)
  from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- Write RPCs: expenses
-- ---------------------------------------------------------------------------

create function public.create_logistics_expense(
  p_expense_type text,
  p_description text,
  p_amount numeric,
  p_accrued_on date,
  p_due_on date default null,
  p_paid_on date default null
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_id uuid;
begin
  perform public.logistics_assert_finance();

  insert into public.logistics_expenses
    (expense_type, description, amount, accrued_on, due_on, paid_on, created_by)
  values
    (p_expense_type, p_description, p_amount, p_accrued_on, p_due_on, p_paid_on, auth.uid())
  returning id into v_id;

  perform public.logistics_log_finance_action(
    'expense_created', 'logistics_expense', v_id,
    jsonb_build_object(
      'expense_type', p_expense_type,
      'amount', p_amount,
      'accrued_on', p_accrued_on,
      'paid_on', p_paid_on
    )
  );
  return v_id;
end;
$$;

create function public.update_logistics_expense(
  p_id uuid,
  p_description text,
  p_amount numeric,
  p_accrued_on date,
  p_due_on date default null,
  p_paid_on date default null
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_old public.logistics_expenses;
begin
  perform public.logistics_assert_finance();

  select * into v_old from public.logistics_expenses where id = p_id for update;
  if not found then
    raise exception 'expense not found' using errcode = 'P0002';
  end if;

  update public.logistics_expenses
  set description = p_description,
      amount = p_amount,
      accrued_on = p_accrued_on,
      due_on = p_due_on,
      paid_on = p_paid_on
  where id = p_id;

  perform public.logistics_log_finance_action(
    'expense_updated', 'logistics_expense', p_id,
    jsonb_build_object(
      'before', jsonb_build_object(
        'amount', v_old.amount,
        'accrued_on', v_old.accrued_on,
        'paid_on', v_old.paid_on
      ),
      'after', jsonb_build_object(
        'amount', p_amount,
        'accrued_on', p_accrued_on,
        'paid_on', p_paid_on
      )
    )
  );
end;
$$;

-- ---------------------------------------------------------------------------
-- Write RPCs: recurring costs
-- ---------------------------------------------------------------------------

create function public.create_logistics_recurring_cost(
  p_expense_type text,
  p_description text,
  p_amount numeric,
  p_start_month date,
  p_end_month date default null,
  p_day_of_month int default 1
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_id uuid;
  v_start date;
  v_end date;
begin
  perform public.logistics_assert_finance();

  v_start := date_trunc('month', p_start_month)::date;
  v_end := case when p_end_month is null then null else date_trunc('month', p_end_month)::date end;

  insert into public.logistics_recurring_costs
    (expense_type, description, amount, start_month, end_month, day_of_month, created_by)
  values
    (p_expense_type, p_description, p_amount, v_start, v_end, p_day_of_month, auth.uid())
  returning id into v_id;

  perform public.logistics_log_finance_action(
    'recurring_cost_created', 'logistics_recurring_cost', v_id,
    jsonb_build_object('expense_type', p_expense_type, 'amount', p_amount, 'start_month', v_start)
  );
  return v_id;
end;
$$;

create function public.update_logistics_recurring_cost(
  p_id uuid,
  p_description text,
  p_amount numeric,
  p_end_month date default null,
  p_active boolean default true
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_end date;
begin
  perform public.logistics_assert_finance();

  v_end := case when p_end_month is null then null else date_trunc('month', p_end_month)::date end;

  update public.logistics_recurring_costs
  set description = p_description,
      amount = p_amount,
      end_month = v_end,
      active = p_active
  where id = p_id;

  if not found then
    raise exception 'recurring cost not found' using errcode = 'P0002';
  end if;

  perform public.logistics_log_finance_action(
    'recurring_cost_updated', 'logistics_recurring_cost', p_id,
    jsonb_build_object('amount', p_amount, 'end_month', v_end, 'active', p_active)
  );
end;
$$;

-- Materializes the recurring costs of a month as accrued, unpaid expenses.
-- Idempotent: running it twice for the same month creates nothing new.
create function public.generate_recurring_expenses(p_month date)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_month date;
  v_count integer;
begin
  perform public.logistics_assert_finance();

  v_month := date_trunc('month', p_month)::date;

  insert into public.logistics_expenses
    (expense_type, description, amount, accrued_on, due_on, recurring_cost_id, created_by)
  select rc.expense_type,
         rc.description,
         rc.amount,
         v_month + (rc.day_of_month - 1),
         v_month + (rc.day_of_month - 1),
         rc.id,
         auth.uid()
  from public.logistics_recurring_costs rc
  where rc.active
    and rc.start_month <= v_month
    and (rc.end_month is null or rc.end_month >= v_month)
  on conflict (recurring_cost_id, month) where recurring_cost_id is not null do nothing;

  get diagnostics v_count = row_count;

  if v_count > 0 then
    perform public.logistics_log_finance_action(
      'recurring_expenses_generated', 'logistics_expense', null,
      jsonb_build_object('month', v_month, 'created', v_count)
    );
  end if;
  return v_count;
end;
$$;

-- ---------------------------------------------------------------------------
-- Write RPCs: budgets
-- ---------------------------------------------------------------------------

-- p_lines: [{"expense_type": "rent", "amount": 12000}, ...]. Replaces all lines.
create function public.upsert_logistics_budget(
  p_month date,
  p_revenue_target numeric,
  p_lines jsonb
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_month date;
  v_id uuid;
  v_line jsonb;
begin
  perform public.logistics_assert_finance();

  if p_lines is null or jsonb_typeof(p_lines) <> 'array' then
    raise exception 'p_lines must be a json array' using errcode = '22023';
  end if;

  v_month := date_trunc('month', p_month)::date;

  insert into public.logistics_budgets (month, revenue_target, created_by)
  values (v_month, coalesce(p_revenue_target, 0), auth.uid())
  on conflict (month) do update set revenue_target = excluded.revenue_target
  returning id into v_id;

  delete from public.logistics_budget_lines where budget_id = v_id;

  for v_line in select * from jsonb_array_elements(p_lines)
  loop
    insert into public.logistics_budget_lines (budget_id, expense_type, amount)
    values (v_id, v_line ->> 'expense_type', (v_line ->> 'amount')::numeric);
  end loop;

  perform public.logistics_log_finance_action(
    'budget_saved', 'logistics_budget', v_id,
    jsonb_build_object('month', v_month, 'revenue_target', p_revenue_target, 'lines', p_lines)
  );
  return v_id;
end;
$$;

-- ---------------------------------------------------------------------------
-- Write RPCs: trip settlements and cash movements
-- ---------------------------------------------------------------------------

create function public.record_trip_settlement(
  p_trip_id uuid,
  p_invoiced_amount numeric,
  p_invoiced_on date,
  p_due_on date default null,
  p_carrier_cost numeric default 0,
  p_cost_accrued_on date default null,
  p_carrier_due_on date default null
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_id uuid;
begin
  perform public.logistics_assert_finance();

  insert into public.logistics_trip_settlements
    (trip_id, invoiced_amount, invoiced_on, due_on, carrier_cost,
     cost_accrued_on, carrier_due_on, created_by)
  values
    (p_trip_id, p_invoiced_amount, p_invoiced_on, p_due_on, coalesce(p_carrier_cost, 0),
     coalesce(p_cost_accrued_on, p_invoiced_on), p_carrier_due_on, auth.uid())
  on conflict (trip_id) do update
    set invoiced_amount = excluded.invoiced_amount,
        invoiced_on = excluded.invoiced_on,
        due_on = excluded.due_on,
        carrier_cost = excluded.carrier_cost,
        cost_accrued_on = excluded.cost_accrued_on,
        carrier_due_on = excluded.carrier_due_on
  returning id into v_id;

  perform public.logistics_log_finance_action(
    'trip_settlement_saved', 'logistics_trip_settlement', v_id,
    jsonb_build_object(
      'trip_id', p_trip_id,
      'invoiced_amount', p_invoiced_amount,
      'carrier_cost', coalesce(p_carrier_cost, 0)
    )
  );
  return v_id;
end;
$$;

create function public.record_trip_cash_movement(
  p_trip_id uuid,
  p_direction text,
  p_amount numeric,
  p_moved_on date
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_settlement public.logistics_trip_settlements;
  v_already numeric;
  v_limit numeric;
  v_id uuid;
begin
  perform public.logistics_assert_finance();

  if p_direction not in ('in', 'out') then
    raise exception 'invalid direction' using errcode = '22023';
  end if;
  if p_amount is null or p_amount <= 0 then
    raise exception 'amount must be positive' using errcode = '22023';
  end if;

  select * into v_settlement
  from public.logistics_trip_settlements
  where trip_id = p_trip_id
  for update;
  if not found then
    raise exception 'trip settlement not found' using errcode = 'P0002';
  end if;

  select coalesce(sum(m.amount), 0) into v_already
  from public.logistics_cash_movements m
  where m.settlement_id = v_settlement.id and m.direction = p_direction;

  v_limit := case when p_direction = 'in'
    then v_settlement.invoiced_amount
    else v_settlement.carrier_cost
  end;

  if v_already + p_amount > v_limit then
    raise exception 'movement exceeds the amount owed' using errcode = '23514';
  end if;

  insert into public.logistics_cash_movements
    (settlement_id, direction, amount, moved_on, created_by)
  values
    (v_settlement.id, p_direction, p_amount, p_moved_on, auth.uid())
  returning id into v_id;

  perform public.logistics_log_finance_action(
    'cash_movement_recorded', 'logistics_cash_movement', v_id,
    jsonb_build_object(
      'trip_id', p_trip_id,
      'direction', p_direction,
      'amount', p_amount,
      'moved_on', p_moved_on
    )
  );
  return v_id;
end;
$$;

-- ---------------------------------------------------------------------------
-- Read RPCs
-- ---------------------------------------------------------------------------

-- Monthly summary. Accrual figures (revenue, costs, EBIT) and cash figures
-- (collections, payments, net cash flow) are reported separately; receivables
-- and payables are measured as of min(end of month, today).
create function public.logistics_finance_summary(p_month date)
returns table (
  period_month date,
  revenue_invoiced numeric,
  direct_costs numeric,
  gross_margin numeric,
  operating_expenses numeric,
  ebit_month numeric,
  ebit_ytd numeric,
  receivables_balance numeric,
  receivables_overdue numeric,
  payables_carriers_balance numeric,
  payables_carriers_overdue numeric,
  payables_expenses_balance numeric,
  payables_expenses_overdue numeric,
  cash_in numeric,
  cash_out_carriers numeric,
  cash_out_expenses numeric,
  cash_net_month numeric,
  cash_net_cumulative numeric,
  accrual_cash_gap numeric
)
language plpgsql
stable
security definer
set search_path = public
as $$
#variable_conflict use_column
declare
  v_month date;
  v_next date;
  v_year_start date;
  v_as_of date;
  v_revenue numeric;
  v_costs numeric;
  v_opex numeric;
  v_ytd_revenue numeric;
  v_ytd_costs numeric;
  v_ytd_opex numeric;
  v_cxc numeric;
  v_cxc_overdue numeric;
  v_cxp_carriers numeric;
  v_cxp_carriers_overdue numeric;
  v_cxp_expenses numeric;
  v_cxp_expenses_overdue numeric;
  v_cash_in numeric;
  v_cash_out_carriers numeric;
  v_cash_out_expenses numeric;
  v_cash_cumulative numeric;
  v_ebit_month numeric;
begin
  perform public.logistics_assert_finance();

  if p_month is null then
    raise exception 'month is required' using errcode = '22023';
  end if;

  v_month := date_trunc('month', p_month)::date;
  v_next := (v_month + interval '1 month')::date;
  v_year_start := date_trunc('year', p_month)::date;
  v_as_of := least(v_next - 1, current_date);

  -- Accrual basis: month
  select coalesce(sum(s.invoiced_amount), 0) into v_revenue
  from public.logistics_trip_settlements s
  where s.invoiced_on >= v_month and s.invoiced_on < v_next;

  select coalesce(sum(s.carrier_cost), 0) into v_costs
  from public.logistics_trip_settlements s
  where s.cost_accrued_on >= v_month and s.cost_accrued_on < v_next;

  select coalesce(sum(e.amount), 0) into v_opex
  from public.logistics_expenses e
  where e.month = v_month;

  -- Accrual basis: year to date
  select coalesce(sum(s.invoiced_amount), 0) into v_ytd_revenue
  from public.logistics_trip_settlements s
  where s.invoiced_on >= v_year_start and s.invoiced_on < v_next;

  select coalesce(sum(s.carrier_cost), 0) into v_ytd_costs
  from public.logistics_trip_settlements s
  where s.cost_accrued_on >= v_year_start and s.cost_accrued_on < v_next;

  select coalesce(sum(e.amount), 0) into v_ytd_opex
  from public.logistics_expenses e
  where e.month >= v_year_start and e.month <= v_month;

  -- Receivables (CxC) as of v_as_of
  select coalesce(sum(t.open_amount), 0),
         coalesce(sum(t.open_amount) filter (where t.due_on < v_as_of), 0)
  into v_cxc, v_cxc_overdue
  from (
    select s.due_on,
           s.invoiced_amount - coalesce((
             select sum(m.amount) from public.logistics_cash_movements m
             where m.settlement_id = s.id and m.direction = 'in' and m.moved_on <= v_as_of
           ), 0) as open_amount
    from public.logistics_trip_settlements s
    where s.invoiced_on <= v_as_of
  ) t
  where t.open_amount > 0;

  -- Payables to carriers (CxP) as of v_as_of
  select coalesce(sum(t.open_amount), 0),
         coalesce(sum(t.open_amount) filter (where t.carrier_due_on < v_as_of), 0)
  into v_cxp_carriers, v_cxp_carriers_overdue
  from (
    select s.carrier_due_on,
           s.carrier_cost - coalesce((
             select sum(m.amount) from public.logistics_cash_movements m
             where m.settlement_id = s.id and m.direction = 'out' and m.moved_on <= v_as_of
           ), 0) as open_amount
    from public.logistics_trip_settlements s
    where s.cost_accrued_on <= v_as_of
  ) t
  where t.open_amount > 0;

  -- Payables for operating expenses as of v_as_of
  select coalesce(sum(e.amount), 0),
         coalesce(sum(e.amount) filter (where e.due_on < v_as_of), 0)
  into v_cxp_expenses, v_cxp_expenses_overdue
  from public.logistics_expenses e
  where e.accrued_on <= v_as_of
    and (e.paid_on is null or e.paid_on > v_as_of);

  -- Cash basis
  select coalesce(sum(m.amount) filter (where m.direction = 'in'), 0),
         coalesce(sum(m.amount) filter (where m.direction = 'out'), 0)
  into v_cash_in, v_cash_out_carriers
  from public.logistics_cash_movements m
  where m.moved_on >= v_month and m.moved_on < v_next;

  select coalesce(sum(e.amount), 0) into v_cash_out_expenses
  from public.logistics_expenses e
  where e.paid_on >= v_month and e.paid_on < v_next;

  select coalesce((
           select sum(case when m.direction = 'in' then m.amount else -m.amount end)
           from public.logistics_cash_movements m
           where m.moved_on < v_next
         ), 0)
       - coalesce((
           select sum(e.amount) from public.logistics_expenses e
           where e.paid_on < v_next
         ), 0)
  into v_cash_cumulative;

  v_ebit_month := v_revenue - v_costs - v_opex;

  return query
  select v_month,
         v_revenue,
         v_costs,
         v_revenue - v_costs,
         v_opex,
         v_ebit_month,
         v_ytd_revenue - v_ytd_costs - v_ytd_opex,
         v_cxc,
         v_cxc_overdue,
         v_cxp_carriers,
         v_cxp_carriers_overdue,
         v_cxp_expenses,
         v_cxp_expenses_overdue,
         v_cash_in,
         v_cash_out_carriers,
         v_cash_out_expenses,
         v_cash_in - v_cash_out_carriers - v_cash_out_expenses,
         v_cash_cumulative,
         v_ebit_month - (v_cash_in - v_cash_out_carriers - v_cash_out_expenses);
end;
$$;

-- Gross margin per trip for trips invoiced in the month, next to what has
-- actually moved in cash (accounting profit is not cash).
create function public.logistics_trip_profitability(
  p_month date,
  p_limit int default 50,
  p_offset int default 0
)
returns table (
  trip_id uuid,
  invoiced_on date,
  invoiced_amount numeric,
  carrier_cost numeric,
  gross_margin numeric,
  margin_pct numeric,
  collected_amount numeric,
  paid_amount numeric,
  cash_net numeric
)
language plpgsql
stable
security definer
set search_path = public
as $$
#variable_conflict use_column
declare
  v_month date;
  v_next date;
begin
  perform public.logistics_assert_finance();

  if p_month is null then
    raise exception 'month is required' using errcode = '22023';
  end if;

  v_month := date_trunc('month', p_month)::date;
  v_next := (v_month + interval '1 month')::date;

  return query
  select s.trip_id,
         s.invoiced_on,
         s.invoiced_amount,
         s.carrier_cost,
         s.invoiced_amount - s.carrier_cost,
         case when s.invoiced_amount = 0 then null
              else round((s.invoiced_amount - s.carrier_cost) / s.invoiced_amount * 100, 2)
         end,
         coalesce(c.collected, 0),
         coalesce(c.paid, 0),
         coalesce(c.collected, 0) - coalesce(c.paid, 0)
  from public.logistics_trip_settlements s
  left join lateral (
    select sum(m.amount) filter (where m.direction = 'in') as collected,
           sum(m.amount) filter (where m.direction = 'out') as paid
    from public.logistics_cash_movements m
    where m.settlement_id = s.id
  ) c on true
  where s.invoiced_on >= v_month and s.invoiced_on < v_next
  order by s.invoiced_on, s.trip_id
  limit least(greatest(coalesce(p_limit, 50), 1), 200)
  offset greatest(coalesce(p_offset, 0), 0);
end;
$$;

-- Budget vs actual per expense type. p_basis: 'accrual' (default) compares
-- against expenses accrued in the month; 'cash' against expenses paid in it.
create function public.logistics_budget_vs_actual(
  p_month date,
  p_basis text default 'accrual'
)
returns table (
  expense_type text,
  budgeted numeric,
  actual numeric,
  variance numeric,
  variance_pct numeric
)
language plpgsql
stable
security definer
set search_path = public
as $$
#variable_conflict use_column
declare
  v_month date;
  v_next date;
begin
  perform public.logistics_assert_finance();

  if p_basis not in ('accrual', 'cash') then
    raise exception 'invalid basis' using errcode = '22023';
  end if;
  if p_month is null then
    raise exception 'month is required' using errcode = '22023';
  end if;

  v_month := date_trunc('month', p_month)::date;
  v_next := (v_month + interval '1 month')::date;

  return query
  with b as (
    select l.expense_type, l.amount
    from public.logistics_budgets bu
    join public.logistics_budget_lines l on l.budget_id = bu.id
    where bu.month = v_month
  ),
  a as (
    select e.expense_type, sum(e.amount) as amount
    from public.logistics_expenses e
    where case
            when p_basis = 'cash' then e.paid_on >= v_month and e.paid_on < v_next
            else e.month = v_month
          end
    group by e.expense_type
  )
  select coalesce(b.expense_type, a.expense_type),
         coalesce(b.amount, 0),
         coalesce(a.amount, 0),
         coalesce(a.amount, 0) - coalesce(b.amount, 0),
         case when coalesce(b.amount, 0) = 0 then null
              else round((coalesce(a.amount, 0) - b.amount) / b.amount * 100, 2)
         end
  from b
  full join a on a.expense_type = b.expense_type
  order by 1;
end;
$$;

-- ---------------------------------------------------------------------------
-- Grants: RPCs are callable by authenticated users; each one enforces the
-- `finance` permission itself.
-- ---------------------------------------------------------------------------

revoke all on function public.create_logistics_expense(text, text, numeric, date, date, date)
  from public, anon;
revoke all on function public.update_logistics_expense(uuid, text, numeric, date, date, date)
  from public, anon;
revoke all on function public.create_logistics_recurring_cost(text, text, numeric, date, date, int)
  from public, anon;
revoke all on function public.update_logistics_recurring_cost(uuid, text, numeric, date, boolean)
  from public, anon;
revoke all on function public.generate_recurring_expenses(date) from public, anon;
revoke all on function public.upsert_logistics_budget(date, numeric, jsonb) from public, anon;
revoke all on function public.record_trip_settlement(uuid, numeric, date, date, numeric, date, date)
  from public, anon;
revoke all on function public.record_trip_cash_movement(uuid, text, numeric, date)
  from public, anon;
revoke all on function public.logistics_finance_summary(date) from public, anon;
revoke all on function public.logistics_trip_profitability(date, int, int) from public, anon;
revoke all on function public.logistics_budget_vs_actual(date, text) from public, anon;

grant execute on function public.create_logistics_expense(text, text, numeric, date, date, date)
  to authenticated;
grant execute on function public.update_logistics_expense(uuid, text, numeric, date, date, date)
  to authenticated;
grant execute on function public.create_logistics_recurring_cost(text, text, numeric, date, date, int)
  to authenticated;
grant execute on function public.update_logistics_recurring_cost(uuid, text, numeric, date, boolean)
  to authenticated;
grant execute on function public.generate_recurring_expenses(date) to authenticated;
grant execute on function public.upsert_logistics_budget(date, numeric, jsonb) to authenticated;
grant execute on function public.record_trip_settlement(uuid, numeric, date, date, numeric, date, date)
  to authenticated;
grant execute on function public.record_trip_cash_movement(uuid, text, numeric, date)
  to authenticated;
grant execute on function public.logistics_finance_summary(date) to authenticated;
grant execute on function public.logistics_trip_profitability(date, int, int) to authenticated;
grant execute on function public.logistics_budget_vs_actual(date, text) to authenticated;