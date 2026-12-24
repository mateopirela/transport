import 'server-only';

import {
  financePeriodEnd,
  toCents,
  type FinanceAgingBucket,
  type FinanceExpenseKind,
  type FinancePeriod,
  type FinanceTripMargin,
  type FinanceTripOutcome,
} from '@transport/shared';

import type { Supabase } from '../viewer';

// Reads of Finanzas (L11). Every figure comes from the functions and tables of
// L10, which answer only who sees Finanzas (M1b); nothing here computes
// money that Postgres already computes. The functions take months, so a period
// goes in as its first and last month.

/** Rows a list asks for at most: Finanzas is one person's screen, not a feed. */
const LIST_LIMIT = 500;

/** The most rows one API response holds; a longer result is read page by page. */
const PAGE = 1000;

/** Reads every page of a function that returns many rows (the API caps a response at 1,000). */
async function allRows<T>(
  page: (
    from: number,
    to: number,
  ) => PromiseLike<{ data: T[] | null; error: { message: string } | null }>,
  what: string,
): Promise<T[]> {
  const rows: T[] = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await page(from, from + PAGE - 1);
    if (error) throw new Error(`${what} failed: ${error.message}`);
    rows.push(...(data ?? []));
    if (!data || data.length < PAGE) return rows;
  }
}

export interface AccrualMonth {
  month: string;
  revenueCents: number;
  carrierCostCents: number;
  tripExpensesCents: number;
  marginCents: number;
  marginBps: number | null;
  operatingCents: number;
  fixedCents: number;
  uafirCents: number;
  uafirCumulativeCents: number;
  netResultCents: number;
}

export async function fetchAccrual(
  supabase: Supabase,
  period: FinancePeriod,
): Promise<AccrualMonth[]> {
  const { data, error } = await supabase.rpc('logistics_finance_accrual', {
    p_from: period.from,
    p_to: period.to,
  });
  if (error) throw new Error(`logistics_finance_accrual failed: ${error.message}`);
  return data.map((row) => ({
    month: row.month,
    revenueCents: toCents(row.revenue_cents),
    carrierCostCents: toCents(row.carrier_cost_cents),
    tripExpensesCents: toCents(row.trip_expenses_cents),
    marginCents: toCents(row.margin_cents),
    marginBps: row.margin_bps,
    operatingCents: toCents(row.operating_expenses_cents),
    fixedCents: toCents(row.fixed_costs_cents),
    uafirCents: toCents(row.uafir_cents),
    uafirCumulativeCents: toCents(row.uafir_cumulative_cents),
    netResultCents: toCents(row.net_result_cents),
  }));
}

export interface CashMonth {
  month: string;
  collectedCents: number;
  carrierPaidCents: number;
  expensesPaidCents: number;
  fixedPaidCents: number;
  netCents: number;
  netCumulativeCents: number;
}

export async function fetchCashflow(
  supabase: Supabase,
  period: FinancePeriod,
): Promise<CashMonth[]> {
  const { data, error } = await supabase.rpc('logistics_finance_cashflow', {
    p_from: period.from,
    p_to: period.to,
  });
  if (error) throw new Error(`logistics_finance_cashflow failed: ${error.message}`);
  return data.map((row) => ({
    month: row.month,
    collectedCents: toCents(row.collected_cents),
    carrierPaidCents: toCents(row.carrier_paid_cents),
    expensesPaidCents: toCents(row.expenses_paid_cents),
    fixedPaidCents: toCents(row.fixed_costs_paid_cents),
    netCents: toCents(row.net_cash_cents),
    netCumulativeCents: toCents(row.net_cash_cumulative_cents),
  }));
}

export interface OpenItem {
  kind: 'receivable' | 'payable';
  counterpartyName: string;
  dueOn: string | null;
  daysOverdue: number;
  agingBucket: FinanceAgingBucket;
  openCents: number;
}

/** What is owed to Fulmis and what Fulmis owes, today (it does not depend on the period). */
export async function fetchOpenItems(supabase: Supabase): Promise<OpenItem[]> {
  const data = await allRows(
    (from, to) => supabase.rpc('logistics_finance_open_items').range(from, to),
    'logistics_finance_open_items',
  );
  return data.map((row) => ({
    kind: row.kind === 'payable' ? 'payable' : 'receivable',
    counterpartyName: row.counterparty_name,
    dueOn: row.due_on,
    daysOverdue: row.days_overdue,
    agingBucket: row.aging_bucket as FinanceAgingBucket,
    openCents: toCents(row.open_cents),
  }));
}

export interface TripMarginRow extends FinanceTripMargin {
  tripId: string;
  loadId: string;
  deliveredAt: string;
  marginBps: number | null;
}

export async function fetchTripMargins(
  supabase: Supabase,
  period: FinancePeriod,
): Promise<TripMarginRow[]> {
  const data = await allRows(
    (from, to) =>
      supabase
        .rpc('logistics_finance_trip_margins', { p_from: period.from, p_to: period.to })
        .range(from, to),
    'logistics_finance_trip_margins',
  );
  return data.map((row) => ({
    tripId: row.trip_id,
    loadId: row.load_id,
    originCity: row.origin_city,
    destinationCity: row.destination_city,
    shipperName: row.shipper_name,
    carrierName: row.carrier_name,
    deliveredAt: row.delivered_at,
    revenueCents: toCents(row.revenue_cents),
    carrierCostCents: toCents(row.carrier_cost_cents),
    tripExpensesCents: toCents(row.trip_expenses_cents),
    marginCents: toCents(row.margin_cents),
    marginBps: row.margin_bps,
  }));
}

export interface BudgetLine {
  kind: string;
  budgetCents: number | null;
  actualCents: number;
  varianceCents: number | null;
}

export async function fetchBudgetVsActual(
  supabase: Supabase,
  month: string,
): Promise<BudgetLine[]> {
  const { data, error } = await supabase.rpc('logistics_finance_budget_vs_actual', {
    p_month: month,
  });
  if (error) throw new Error(`logistics_finance_budget_vs_actual failed: ${error.message}`);
  return data.map((row) => ({
    kind: row.kind,
    budgetCents: row.budget_cents === null ? null : toCents(row.budget_cents),
    actualCents: toCents(row.actual_cents),
    varianceCents: row.variance_cents === null ? null : toCents(row.variance_cents),
  }));
}

export interface ExpenseRow {
  id: string;
  spentOn: string;
  amountCents: number;
  kind: string;
  description: string;
  tripId: string | null;
  paidOn: string | null;
}

/** The expenses incurred in the period, newest first, of one type if asked. */
export async function fetchExpenses(
  supabase: Supabase,
  period: FinancePeriod,
  kind: FinanceExpenseKind | 'fixed_payment' | null,
): Promise<ExpenseRow[]> {
  let query = supabase
    .from('finance_expenses')
    .select('id, spent_on, amount_cents, kind, description, trip_id, paid_on')
    .gte('spent_on', period.from)
    .lt('spent_on', financePeriodEnd(period))
    .order('spent_on', { ascending: false })
    .order('created_at', { ascending: false })
    .limit(LIST_LIMIT);
  if (kind) query = query.eq('kind', kind);
  const { data, error } = await query;
  if (error) throw new Error(`finance_expenses failed: ${error.message}`);
  return data.map((row) => ({
    id: row.id,
    spentOn: row.spent_on,
    amountCents: toCents(row.amount_cents),
    kind: row.kind,
    description: row.description,
    tripId: row.trip_id,
    paidOn: row.paid_on,
  }));
}

export interface FixedCostRow {
  id: string;
  name: string;
  kind: string;
  amountCents: number;
  startsOn: string;
  endsOn: string | null;
}

export async function fetchFixedCosts(
  supabase: Supabase,
  kind: FinanceExpenseKind | null,
): Promise<FixedCostRow[]> {
  let query = supabase
    .from('finance_fixed_costs')
    .select('id, name, kind, amount_cents, starts_on, ends_on')
    .order('starts_on', { ascending: false })
    .order('name')
    .limit(LIST_LIMIT);
  if (kind) query = query.eq('kind', kind);
  const { data, error } = await query;
  if (error) throw new Error(`finance_fixed_costs failed: ${error.message}`);
  return data.map((row) => ({
    id: row.id,
    name: row.name,
    kind: row.kind,
    amountCents: toCents(row.amount_cents),
    startsOn: row.starts_on,
    endsOn: row.ends_on,
  }));
}

export interface TripOption {
  id: string;
  label: string;
}

/** The latest trips of the brokered loads, to tie a direct cost to one (RLS: only Logística's). */
export async function fetchTripOptions(supabase: Supabase): Promise<TripOption[]> {
  const { data, error } = await supabase.rpc('logistics_finance_trip_options');
  if (error) throw new Error(`logistics_finance_trip_options failed: ${error.message}`);
  return data.map((row) => ({
    id: row.trip_id,
    label: `${row.origin_city} → ${row.destination_city} · ${row.created_at.slice(0, 10)}`,
  }));
}

export interface PeriodOutcomes {
  trips: FinanceTripOutcome[];
  /** Brokered loads cancelled before they became a trip, in the period. */
  loadsCancelled: number;
}

/**
 * Deliveries and cancellations of the months of the period. A function and not
 * the tables: an employee with `finance.view` alone reads no trip or load, and
 * the report would say nothing was delivered (M1b).
 */
export async function fetchOutcomes(
  supabase: Supabase,
  period: FinancePeriod,
): Promise<PeriodOutcomes> {
  const rows = await allRows(
    (from, to) =>
      supabase
        .rpc('logistics_finance_outcomes', { p_from: period.from, p_to: period.to })
        .range(from, to),
    'logistics_finance_outcomes',
  );
  return {
    trips: rows
      .filter((row) => row.kind === 'trip')
      .map((row) => ({
        deliveredAt: row.delivered_at,
        cancelledAt: row.cancelled_at,
        reasonCode: row.reason_code,
      })),
    loadsCancelled: rows.filter((row) => row.kind === 'load').length,
  };
}

export interface OutstandingBalance {
  counterpartyName: string;
  /** Everything still open with this counterparty. */
  openCents: number;
  /** The part of it already past its due date. */
  overdueCents: number;
  items: number;
}

export interface OutstandingBalances {
  /** What each client still owes Fulmis. */
  receivables: OutstandingBalance[];
  /** What Fulmis still owes each carrier. */
  payables: OutstandingBalance[];
  receivableTotalCents: number;
  payableTotalCents: number;
}

/** Groups the open items of one kind by counterparty, the largest balance first. */
export function groupOpenItems(
  items: OpenItem[],
  kind: OpenItem['kind'],
): OutstandingBalance[] {
  const byName = new Map<string, OutstandingBalance>();
  for (const item of items) {
    if (item.kind !== kind) continue;
    const entry = byName.get(item.counterpartyName) ?? {
      counterpartyName: item.counterpartyName,
      openCents: 0,
      overdueCents: 0,
      items: 0,
    };
    entry.openCents += item.openCents;
    if (item.daysOverdue > 0) entry.overdueCents += item.openCents;
    entry.items += 1;
    byName.set(item.counterpartyName, entry);
  }
  return [...byName.values()].sort(
    (a, b) => b.openCents - a.openCents || a.counterpartyName.localeCompare(b.counterpartyName),
  );
}

/** Outstanding balances per client and per carrier, today (they do not depend on the period). */
export async function fetchOutstandingBalances(supabase: Supabase): Promise<OutstandingBalances> {
  const items = await fetchOpenItems(supabase);
  const receivables = groupOpenItems(items, 'receivable');
  const payables = groupOpenItems(items, 'payable');
  return {
    receivables,
    payables,
    receivableTotalCents: receivables.reduce((sum, row) => sum + row.openCents, 0),
    payableTotalCents: payables.reduce((sum, row) => sum + row.openCents, 0),
  };
}

export interface BudgetSummaryLine {
  kind: string;
  /** Null when no month of the period has a budget for this kind. */
  budgetCents: number | null;
  actualCents: number;
  /** Actual minus budget; null without a budget. */
  varianceCents: number | null;
  /** Actual as basis points of the budget (10000 = on budget); null without a positive budget. */
  executionBps: number | null;
}

export interface BudgetSummary {
  lines: BudgetSummaryLine[];
  uafirCents: number;
  uafirByMonth: { month: string; uafirCents: number }[];
}

/** The first day of each month from `from` to `to`, both `YYYY-MM-DD` of a month. */
function monthsOf(period: FinancePeriod): string[] {
  const months: string[] = [];
  let year = Number(period.from.slice(0, 4));
  let month = Number(period.from.slice(5, 7));
  if (!Number.isInteger(year) || !Number.isInteger(month)) return months;
  const last = `${period.to.slice(0, 7)}-01`;
  for (;;) {
    const key = `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-01`;
    if (key > last) return months;
    months.push(key);
    month += 1;
    if (month > 12) {
      month = 1;
      year += 1;
    }
  }
}

/** Adds the monthly budget-vs-actual lines of a period into one line per kind. */
export function sumBudgetLines(monthly: BudgetLine[][]): BudgetSummaryLine[] {
  const byKind = new Map<string, { budget: number | null; actual: number }>();
  for (const lines of monthly) {
    for (const line of lines) {
      const entry = byKind.get(line.kind) ?? { budget: null, actual: 0 };
      if (line.budgetCents !== null) entry.budget = (entry.budget ?? 0) + line.budgetCents;
      entry.actual += line.actualCents;
      byKind.set(line.kind, entry);
    }
  }
  return [...byKind.entries()]
    .map(([kind, { budget, actual }]) => ({
      kind,
      budgetCents: budget,
      actualCents: actual,
      varianceCents: budget === null ? null : actual - budget,
      executionBps: budget !== null && budget > 0 ? Math.round((actual * 10000) / budget) : null,
    }))
    .sort((a, b) => a.kind.localeCompare(b.kind));
}

/** The most months one summary reads: each month is one call of the budget function. */
const MAX_BUDGET_MONTHS = 36;

/** Budget against actual for every month of the period, plus UAFIR from the accrual report. */
export async function fetchBudgetSummary(
  supabase: Supabase,
  period: FinancePeriod,
): Promise<BudgetSummary> {
  const months = monthsOf(period);
  if (months.length > MAX_BUDGET_MONTHS) {
    throw new Error(`budget summary supports at most ${MAX_BUDGET_MONTHS} months`);
  }
  const [monthly, accrual] = await Promise.all([
    Promise.all(months.map((month) => fetchBudgetVsActual(supabase, month))),
    fetchAccrual(supabase, period),
  ]);
  return {
    lines: sumBudgetLines(monthly),
    uafirCents: accrual.reduce((sum, row) => sum + row.uafirCents, 0),
    uafirByMonth: accrual.map((row) => ({ month: row.month, uafirCents: row.uafirCents })),
  };
}
