-- Finance budgets, audited writes and a monthly summary with UAFIR.
--
-- UAFIR = utilidad antes de financiamiento, impuestos y rentas ya no aplica aquí:
-- se define como ingresos menos gastos operativos, excluyendo las categorías
-- 'financiero' e 'impuestos'. Ver docs/plan-finanzas-permisos.md.
--
-- Supuestos sobre el esquema existente (se completan abajo si faltan campos):
--   public.logistics_payments(direction 'cobro' | 'pago', amount numeric, created_at).
--   Los reversos se registran como importes con signo negativo y se suman tal cual.
-- Los saldos pendientes por cobrar y pagar se calculan en la app con
-- packages/shared/src/finance-metrics.ts a partir de los documentos existentes.
--
-- has_logistics_permission() se crea en 20270201000100. Las funciones de este
-- archivo la resuelven en tiempo de ejecución y fallan cerradas si no existe.

-- ---------------------------------------------------------------------------
-- Completar campos en los movimientos existentes (solo si la tabla existe)
-- ---------------------------------------------------------------------------
do $$
begin
  if to_regclass('public.logistics_payments') is not null then
    alter table public.logistics_payments
      add column if not exists category text;
    alter table public.logistics_payments
      add column if not exists occurred_on date;
  end if;
end;
$$;

-- ---------------------------------------------------------------------------
-- Helpers de permiso (fallan cerrados)
-- ---------------------------------------------------------------------------
create or replace function public.can_view_finance_budgets()
returns boolean
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  return coalesce(public.has_logistics_permission('finance_view'), false);
exception
  when undefined_function then
    return false;
end;
$$;

create or replace function public.can_register_finance_budgets()
returns boolean
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  return coalesce(public.has_logistics_permission('finance_register'), false);
exception
  when undefined_function then
    return false;
end;
$$;

revoke all on function public.can_view_finance_budgets() from public, anon;
revoke all on function public.can_register_finance_budgets() from public, anon;
grant execute on function public.can_view_finance_budgets() to authenticated;
grant execute on function public.can_register_finance_budgets() to authenticated;

-- ---------------------------------------------------------------------------
-- finance_budgets
-- ---------------------------------------------------------------------------
create table public.finance_budgets (
  id uuid primary key default gen_random_uuid(),
  period date not null,
  kind text not null,
  category text not null,
  amount numeric(14, 2) not null,
  created_by uuid not null references auth.users (id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint finance_budgets_period_month_start
    check (period = date_trunc('month', period)::date),
  constraint finance_budgets_kind_valid
    check (kind in ('income', 'expense')),
  constraint finance_budgets_category_valid
    check (category = lower(btrim(category)) and char_length(category) between 1 and 60),
  constraint finance_budgets_amount_nonnegative
    check (amount >= 0),
  constraint finance_budgets_unique_line
    unique (period, kind, category)
);

create index finance_budgets_period_idx on public.finance_budgets (period);

alter table public.finance_budgets enable row level security;
alter table public.finance_budgets force row level security;

revoke all on public.finance_budgets from anon, authenticated;
grant select on public.finance_budgets to authenticated;

create policy finance_budgets_select
  on public.finance_budgets
  for select
  to authenticated
  using (public.can_view_finance_budgets());

-- No hay políticas de INSERT/UPDATE/DELETE: la escritura es solo por RPC.

-- ---------------------------------------------------------------------------
-- finance_budget_audit (solo anexar, escrita por la RPC)
-- ---------------------------------------------------------------------------
create table public.finance_budget_audit (
  id uuid primary key default gen_random_uuid(),
  budget_id uuid not null,
  action text not null,
  period date not null,
  kind text not null,
  category text not null,
  old_amount numeric(14, 2),
  new_amount numeric(14, 2) not null,
  actor_id uuid not null references auth.users (id),
  created_at timestamptz not null default now(),
  constraint finance_budget_audit_action_valid
    check (action in ('create', 'update'))
);

create index finance_budget_audit_budget_idx
  on public.finance_budget_audit (budget_id, created_at desc);

alter table public.finance_budget_audit enable row level security;
alter table public.finance_budget_audit force row level security;

revoke all on public.finance_budget_audit from anon, authenticated;
grant select on public.finance_budget_audit to authenticated;

create policy finance_budget_audit_select
  on public.finance_budget_audit
  for select
  to authenticated
  using (public.can_view_finance_budgets());

-- ---------------------------------------------------------------------------
-- RPC set_finance_budget
-- ---------------------------------------------------------------------------
create or replace function public.set_finance_budget(
  p_period date,
  p_kind text,
  p_category text,
  p_amount numeric
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_actor uuid := auth.uid();
  v_period date;
  v_category text;
  v_amount numeric(14, 2);
  v_existing public.finance_budgets%rowtype;
  v_id uuid;
begin
  if v_actor is null then
    raise exception 'Not authenticated' using errcode = '28000';
  end if;

  if not public.can_register_finance_budgets() then
    raise exception 'Permission denied' using errcode = '42501';
  end if;

  if p_period is null or p_kind is null or p_category is null or p_amount is null then
    raise exception 'Missing required argument' using errcode = '22023';
  end if;

  if p_kind not in ('income', 'expense') then
    raise exception 'Invalid budget kind' using errcode = '22023';
  end if;

  if p_amount < 0 or p_amount >= 1000000000000 then
    raise exception 'Invalid budget amount' using errcode = '22023';
  end if;

  v_period := date_trunc('month', p_period)::date;
  v_category := lower(btrim(p_category));
  v_amount := round(p_amount, 2);

  if char_length(v_category) < 1 or char_length(v_category) > 60 then
    raise exception 'Invalid budget category' using errcode = '22023';
  end if;

  select * into v_existing
  from public.finance_budgets
  where period = v_period and kind = p_kind and category = v_category
  for update;

  if found then
    update public.finance_budgets
    set amount = v_amount, updated_at = now()
    where id = v_existing.id;
    v_id := v_existing.id;

    insert into public.finance_budget_audit
      (budget_id, action, period, kind, category, old_amount, new_amount, actor_id)
    values
      (v_id, 'update', v_period, p_kind, v_category, v_existing.amount, v_amount, v_actor);
  else
    insert into public.finance_budgets (period, kind, category, amount, created_by)
    values (v_period, p_kind, v_category, v_amount, v_actor)
    returning id into v_id;

    insert into public.finance_budget_audit
      (budget_id, action, period, kind, category, old_amount, new_amount, actor_id)
    values
      (v_id, 'create', v_period, p_kind, v_category, null, v_amount, v_actor);
  end if;

  return v_id;
end;
$$;

revoke all on function public.set_finance_budget(date, text, text, numeric) from public, anon;
grant execute on function public.set_finance_budget(date, text, text, numeric) to authenticated;

-- ---------------------------------------------------------------------------
-- RPC get_finance_summary: resumen mensual con margen, UAFIR y presupuesto
-- ---------------------------------------------------------------------------
create or replace function public.get_finance_summary(p_from date, p_to date)
returns table (
  period date,
  income numeric,
  expenses numeric,
  margin numeric,
  uafir numeric,
  budget_income numeric,
  budget_expenses numeric
)
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_from date;
  v_to date;
begin
  if auth.uid() is null then
    raise exception 'Not authenticated' using errcode = '28000';
  end if;

  if not public.can_view_finance_budgets() then
    raise exception 'Permission denied' using errcode = '42501';
  end if;

  if p_from is null or p_to is null or p_to < p_from then
    raise exception 'Invalid date range' using errcode = '22023';
  end if;

  v_from := date_trunc('month', p_from)::date;
  v_to := date_trunc('month', p_to)::date;

  if v_to - v_from > 1900 then
    raise exception 'Date range too large' using errcode = '22023';
  end if;

  return query
  with months as (
    select gs::date as m
    from generate_series(v_from, v_to, interval '1 month') as gs
  ),
  moves as (
    select
      date_trunc('month', coalesce(lp.occurred_on, lp.created_at::date))::date as m,
      lp.direction,
      lower(coalesce(lp.category, '')) as category,
      lp.amount
    from public.logistics_payments lp
    where coalesce(lp.occurred_on, lp.created_at::date) >= v_from
      and coalesce(lp.occurred_on, lp.created_at::date) < (v_to + interval '1 month')::date
  ),
  agg as (
    select
      mv.m,
      coalesce(sum(mv.amount) filter (where mv.direction = 'cobro'), 0) as income,
      coalesce(sum(mv.amount) filter (where mv.direction = 'pago'), 0) as expenses,
      coalesce(
        sum(mv.amount) filter (
          where mv.direction = 'pago' and mv.category in ('financiero', 'impuestos')
        ),
        0
      ) as non_operating
    from moves mv
    group by mv.m
  ),
  budgets as (
    select
      b.period as m,
      coalesce(sum(b.amount) filter (where b.kind = 'income'), 0) as budget_income,
      coalesce(sum(b.amount) filter (where b.kind = 'expense'), 0) as budget_expenses
    from public.finance_budgets b
    where b.period between v_from and v_to
    group by b.period
  )
  select
    months.m as period,
    round(coalesce(agg.income, 0), 2) as income,
    round(coalesce(agg.expenses, 0), 2) as expenses,
    round(coalesce(agg.income, 0) - coalesce(agg.expenses, 0), 2) as margin,
    round(
      coalesce(agg.income, 0) - (coalesce(agg.expenses, 0) - coalesce(agg.non_operating, 0)),
      2
    ) as uafir,
    round(coalesce(budgets.budget_income, 0), 2) as budget_income,
    round(coalesce(budgets.budget_expenses, 0), 2) as budget_expenses
  from months
  left join agg on agg.m = months.m
  left join budgets on budgets.m = months.m
  order by months.m;
end;
$$;

revoke all on function public.get_finance_summary(date, date) from public, anon;
grant execute on function public.get_finance_summary(date, date) to authenticated;