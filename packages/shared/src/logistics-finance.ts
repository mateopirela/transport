// Finanzas of Logística (L10, docs/plan-logistica.md): the cost types and the
// small calculations the pantalla (L11) repeats from the database. Postgres
// decides who reads and writes (the principal and the admin, never an
// employee) and holds every figure: nothing here authorizes anything.
// finance_expense_kinds() and the logistics_finance_* functions of
// supabase/migrations/20261228000000_logistics_finance.sql are the source;
// logistics-finance.test.ts checks the list against the migration.

/** The cost types of an expense, a fixed cost or a budget (finance_expense_kinds()). */
export const FINANCE_EXPENSE_KINDS = [
  'fuel',
  'tolls',
  'maintenance',
  'payroll',
  'insurance',
  'rent',
  'software',
  'marketing',
  'taxes',
  'financial',
  'other',
] as const;
export type FinanceExpenseKind = (typeof FINANCE_EXPENSE_KINDS)[number];

/** A budget is for a cost type or for the revenue target. */
export const FINANCE_BUDGET_KINDS = [...FINANCE_EXPENSE_KINDS, 'revenue'] as const;
export type FinanceBudgetKind = (typeof FINANCE_BUDGET_KINDS)[number];

/** Costs below the UAFIR line (before financing and taxes). The rest are operating. */
export const FINANCE_BELOW_LINE_KINDS = [
  'taxes',
  'financial',
] as const satisfies readonly FinanceExpenseKind[];

/** The longest range the accrual and cash reports take, in months. */
export const FINANCE_MAX_RANGE_MONTHS = 60;

/** Aging of an open item (logistics_finance_open_items.aging_bucket), as the table shows it. */
export const FINANCE_AGING_BUCKETS = [
  'not_due',
  '1_30',
  '31_60',
  '61_90',
  'over_90',
  'no_due_date',
] as const;
export type FinanceAgingBucket = (typeof FINANCE_AGING_BUCKETS)[number];

export function isFinanceExpenseKind(value: unknown): value is FinanceExpenseKind {
  return typeof value === 'string' && (FINANCE_EXPENSE_KINDS as readonly string[]).includes(value);
}

export function isBelowLineKind(kind: FinanceExpenseKind): boolean {
  return (FINANCE_BELOW_LINE_KINDS as readonly string[]).includes(kind);
}

/** The first day of a month, "YYYY-MM-01", from a "YYYY-MM-DD" date. Null if it is not one. */
export function financeMonthStart(date: string): string | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/u.exec(date);
  if (!match) return null;
  const [, year = '', month = '', day = ''] = match;
  const parsed = new Date(Date.UTC(Number(year), Number(month) - 1, Number(day)));
  if (
    parsed.getUTCFullYear() !== Number(year) ||
    parsed.getUTCMonth() !== Number(month) - 1 ||
    parsed.getUTCDate() !== Number(day)
  ) {
    return null;
  }
  return `${year}-${month}-01`;
}

/** The months from one date to another, as first days, or null if the range is empty, upside down or over 60 months. */
export function financeRangeMonths(from: string, to: string): string[] | null {
  const start = financeMonthStart(from);
  const end = financeMonthStart(to);
  if (!start || !end || end < start) return null;
  const months: string[] = [];
  let [year, month] = [Number(start.slice(0, 4)), Number(start.slice(5, 7))] as [number, number];
  for (;;) {
    const current = `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-01`;
    months.push(current);
    if (current === end) return months;
    if (months.length >= FINANCE_MAX_RANGE_MONTHS) return null;
    month += 1;
    if (month > 12) {
      month = 1;
      year += 1;
    }
  }
}

/**
 * The margin as basis points of the revenue, rounded half away from zero as
 * Postgres rounds a numeric; null without revenue.
 */
export function marginBps(revenueCents: number, marginCents: number): number | null {
  if (revenueCents <= 0) return null;
  const scaled = Math.abs(marginCents) * 10_000;
  const quotient = Math.floor(scaled / revenueCents);
  const remainder = scaled - quotient * revenueCents;
  const rounded = remainder * 2 >= revenueCents ? quotient + 1 : quotient;
  return marginCents < 0 ? -rounded : rounded;
}

/** What a month's carrier cost is: the carrier's net less the quick pay fee once approved. */
export function carrierCostCents(
  netCents: number,
  approvedQuickPayFeeCents: number | null,
): number {
  return netCents - (approvedQuickPayFeeCents ?? 0);
}
