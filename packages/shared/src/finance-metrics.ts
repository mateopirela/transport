// Pure finance metrics for Logistics. No I/O: everything is computed from the
// movements, obligations and budgets passed in, so it can be tested with Vitest.
//
// Conventions:
// - Amounts are MXN numbers; every operation is done in integer cents and
//   converted back with two decimals to avoid floating point drift.
// - A reversal is a movement with `reversalOf` pointing at the original one.
//   Both the original and the reversal are excluded from totals.
// - UAFIR (Utilidad antes de financiamiento e impuestos y resultados no
//   operativos) = income - operating expenses. Movements whose category is in
//   `nonOperatingCategories` (default: financial and tax) are left out of it.

export type FinanceDirection = 'income' | 'expense';

export interface FinanceMovement {
  id: string;
  direction: FinanceDirection;
  amount: number;
  /** ISO date or datetime. The first 10 characters are used as the day. */
  date: string;
  category?: string | null;
  /** Id of the movement this one reverses, if it is a reversal. */
  reversalOf?: string | null;
}

export interface FinanceBudget {
  /** Period in `YYYY-MM` format. */
  period: string;
  category: string;
  amount: number;
  direction?: FinanceDirection;
}

export interface FinanceRange {
  /** Inclusive lower bound, `YYYY-MM-DD`. */
  from?: string | null;
  /** Inclusive upper bound, `YYYY-MM-DD`. */
  to?: string | null;
}

export interface FinanceSummaryOptions extends FinanceRange {
  nonOperatingCategories?: readonly string[];
}

export interface FinanceSummary {
  income: number;
  expense: number;
  margin: number;
  /** Percentage (0-100, two decimals). `null` when income is 0. */
  marginPct: number | null;
  nonOperatingExpense: number;
  nonOperatingIncome: number;
  uafir: number;
  /** Percentage of income. `null` when income is 0. */
  uafirPct: number | null;
}

export const DEFAULT_NON_OPERATING_CATEGORIES: readonly string[] = ['financial', 'tax'];

// ---------------------------------------------------------------------------
// Money helpers
// ---------------------------------------------------------------------------

export function toCents(amount: number): number {
  if (!Number.isFinite(amount)) return 0;
  const sign = amount < 0 ? -1 : 1;
  return sign * Math.round(Math.abs(amount) * 100 + 1e-7);
}

export function fromCents(cents: number): number {
  return Math.round(cents) / 100;
}

export function roundMoney(amount: number): number {
  return fromCents(toCents(amount));
}

function pct(numeratorCents: number, denominatorCents: number): number | null {
  if (denominatorCents === 0) return null;
  return Math.round((numeratorCents / denominatorCents) * 10000) / 100;
}

function dayOf(date: string): string {
  return date.slice(0, 10);
}

function periodOf(date: string): string {
  return date.slice(0, 7);
}

function inRange(date: string, range: FinanceRange): boolean {
  const day = dayOf(date);
  if (range.from && day < range.from) return false;
  if (range.to && day > range.to) return false;
  return true;
}

// ---------------------------------------------------------------------------
// Effective movements (reversals cancel their original)
// ---------------------------------------------------------------------------

/**
 * Removes reversals and the movements they cancel. A reversal that points to an
 * unknown movement is ignored. Reversing twice the same movement is idempotent.
 */
export function effectiveMovements<T extends { id: string; reversalOf?: string | null }>(
  movements: readonly T[],
): T[] {
  const ids = new Set(movements.map((m) => m.id));
  const cancelled = new Set<string>();
  for (const m of movements) {
    if (m.reversalOf && ids.has(m.reversalOf)) cancelled.add(m.reversalOf);
  }
  return movements.filter((m) => !m.reversalOf && !cancelled.has(m.id));
}

// ---------------------------------------------------------------------------
// Income, expense, margin and UAFIR
// ---------------------------------------------------------------------------

export function summarizeFinance(
  movements: readonly FinanceMovement[],
  options: FinanceSummaryOptions = {},
): FinanceSummary {
  const nonOperating = new Set(options.nonOperatingCategories ?? DEFAULT_NON_OPERATING_CATEGORIES);
  let income = 0;
  let expense = 0;
  let nonOperatingIncome = 0;
  let nonOperatingExpense = 0;

  for (const m of effectiveMovements(movements)) {
    if (!inRange(m.date, options)) continue;
    const cents = toCents(m.amount);
    const isNonOperating =
      m.category !== null && m.category !== undefined && nonOperating.has(m.category);
    if (m.direction === 'income') {
      income += cents;
      if (isNonOperating) nonOperatingIncome += cents;
    } else {
      expense += cents;
      if (isNonOperating) nonOperatingExpense += cents;
    }
  }

  const margin = income - expense;
  const uafir = income - nonOperatingIncome - (expense - nonOperatingExpense);
  const operatingIncome = income - nonOperatingIncome;

  return {
    income: fromCents(income),
    expense: fromCents(expense),
    margin: fromCents(margin),
    marginPct: pct(margin, income),
    nonOperatingExpense: fromCents(nonOperatingExpense),
    nonOperatingIncome: fromCents(nonOperatingIncome),
    uafir: fromCents(uafir),
    uafirPct: pct(uafir, operatingIncome),
  };
}

// ---------------------------------------------------------------------------
// Budget execution
// ---------------------------------------------------------------------------

export type BudgetStatus = 'under' | 'on_track' | 'over';

export interface BudgetExecution {
  period: string;
  category: string;
  direction: FinanceDirection;
  budgeted: number;
  actual: number;
  /** budgeted - actual. Negative means the budget was exceeded. */
  remaining: number;
  /** actual - budgeted. Positive means the actual exceeds the budget. */
  deviation: number;
  /** Percentage of deviation over budget. `null` when the budget is 0. */
  deviationPct: number | null;
  /** Percentage executed. `null` when the budget is 0. */
  executionPct: number | null;
  status: BudgetStatus;
}

export interface BudgetTotals {
  budgeted: number;
  actual: number;
  deviation: number;
  deviationPct: number | null;
  executionPct: number | null;
}

export interface BudgetReport {
  rows: BudgetExecution[];
  expenseTotals: BudgetTotals;
  incomeTotals: BudgetTotals;
}

const UNCATEGORIZED = 'uncategorized';

function budgetStatus(
  direction: FinanceDirection,
  budgetedCents: number,
  actualCents: number,
): BudgetStatus {
  if (direction === 'expense') {
    if (actualCents > budgetedCents) return 'over';
    if (budgetedCents > 0 && actualCents * 100 >= budgetedCents * 90) return 'on_track';
    return 'under';
  }
  // For income budgets, meeting the target is the good outcome.
  if (actualCents >= budgetedCents) return 'over';
  if (budgetedCents > 0 && actualCents * 100 >= budgetedCents * 90) return 'on_track';
  return 'under';
}

function totalsOf(rows: readonly BudgetExecution[]): BudgetTotals {
  let budgeted = 0;
  let actual = 0;
  for (const r of rows) {
    budgeted += toCents(r.budgeted);
    actual += toCents(r.actual);
  }
  return {
    budgeted: fromCents(budgeted),
    actual: fromCents(actual),
    deviation: fromCents(actual - budgeted),
    deviationPct: pct(actual - budgeted, budgeted),
    executionPct: pct(actual, budgeted),
  };
}

/**
 * Compares each budget line (period + category + direction) against the real
 * movements of that period and category. Duplicated budget lines are summed.
 */
export function budgetExecution(
  budgets: readonly FinanceBudget[],
  movements: readonly FinanceMovement[],
): BudgetReport {
  const lines = new Map<
    string,
    { period: string; category: string; direction: FinanceDirection; budgeted: number }
  >();
  for (const b of budgets) {
    const direction = b.direction ?? 'expense';
    const key = `${b.period}|${b.category}|${direction}`;
    const current = lines.get(key);
    const cents = toCents(b.amount);
    if (current) current.budgeted += cents;
    else lines.set(key, { period: b.period, category: b.category, direction, budgeted: cents });
  }

  const actuals = new Map<string, number>();
  for (const m of effectiveMovements(movements)) {
    const key = `${periodOf(m.date)}|${m.category ?? UNCATEGORIZED}|${m.direction}`;
    actuals.set(key, (actuals.get(key) ?? 0) + toCents(m.amount));
  }

  const rows: BudgetExecution[] = [...lines.entries()]
    .map(([key, line]) => {
      const actual = actuals.get(key) ?? 0;
      const deviation = actual - line.budgeted;
      return {
        period: line.period,
        category: line.category,
        direction: line.direction,
        budgeted: fromCents(line.budgeted),
        actual: fromCents(actual),
        remaining: fromCents(line.budgeted - actual),
        deviation: fromCents(deviation),
        deviationPct: pct(deviation, line.budgeted),
        executionPct: pct(actual, line.budgeted),
        status: budgetStatus(line.direction, line.budgeted, actual),
      };
    })
    .sort(
      (a, b) =>
        a.period.localeCompare(b.period) ||
        a.direction.localeCompare(b.direction) ||
        a.category.localeCompare(b.category),
    );

  return {
    rows,
    expenseTotals: totalsOf(rows.filter((r) => r.direction === 'expense')),
    incomeTotals: totalsOf(rows.filter((r) => r.direction === 'income')),
  };
}

// ---------------------------------------------------------------------------
// Outstanding balances (receivable from clients, payable to carriers)
// ---------------------------------------------------------------------------

export type ObligationKind = 'receivable' | 'payable';

export interface FinanceObligation {
  id: string;
  kind: ObligationKind;
  counterpartyId: string;
  /** Total amount owed (invoice for receivables, agreed price for payables). */
  amount: number;
  /** `YYYY-MM-DD`. */
  dueDate?: string | null;
}

export interface FinancePayment {
  id: string;
  obligationId: string;
  amount: number;
  date: string;
  reversalOf?: string | null;
}

export interface ObligationBalance {
  obligationId: string;
  kind: ObligationKind;
  counterpartyId: string;
  total: number;
  paid: number;
  /** Amount still owed, never negative. */
  outstanding: number;
  /** Amount paid beyond the total, never negative. */
  overpaid: number;
  settled: boolean;
  overdue: boolean;
}

export interface CounterpartyBalance {
  kind: ObligationKind;
  counterpartyId: string;
  total: number;
  paid: number;
  outstanding: number;
  overdue: number;
}

export interface OutstandingReport {
  items: ObligationBalance[];
  byCounterparty: CounterpartyBalance[];
  totalReceivable: number;
  totalPayable: number;
  overdueReceivable: number;
  overduePayable: number;
  /** receivable - payable. */
  net: number;
}

export function computeOutstanding(
  obligations: readonly FinanceObligation[],
  payments: readonly FinancePayment[],
  asOf?: string | null,
): OutstandingReport {
  const paidByObligation = new Map<string, number>();
  for (const p of effectiveMovements(payments)) {
    paidByObligation.set(
      p.obligationId,
      (paidByObligation.get(p.obligationId) ?? 0) + toCents(p.amount),
    );
  }

  const today = asOf ? dayOf(asOf) : null;
  const items: ObligationBalance[] = [];
  const groups = new Map<
    string,
    {
      kind: ObligationKind;
      counterpartyId: string;
      total: number;
      paid: number;
      outstanding: number;
      overdue: number;
    }
  >();
  let totalReceivable = 0;
  let totalPayable = 0;
  let overdueReceivable = 0;
  let overduePayable = 0;

  for (const o of obligations) {
    const total = toCents(o.amount);
    const paid = paidByObligation.get(o.id) ?? 0;
    const outstanding = Math.max(0, total - paid);
    const overpaid = Math.max(0, paid - total);
    const overdue = today !== null && !!o.dueDate && outstanding > 0 && dayOf(o.dueDate) < today;

    items.push({
      obligationId: o.id,
      kind: o.kind,
      counterpartyId: o.counterpartyId,
      total: fromCents(total),
      paid: fromCents(paid),
      outstanding: fromCents(outstanding),
      overpaid: fromCents(overpaid),
      settled: outstanding === 0,
      overdue,
    });

    const key = `${o.kind}|${o.counterpartyId}`;
    const group = groups.get(key) ?? {
      kind: o.kind,
      counterpartyId: o.counterpartyId,
      total: 0,
      paid: 0,
      outstanding: 0,
      overdue: 0,
    };
    group.total += total;
    group.paid += paid;
    group.outstanding += outstanding;
    if (overdue) group.overdue += outstanding;
    groups.set(key, group);

    if (o.kind === 'receivable') {
      totalReceivable += outstanding;
      if (overdue) overdueReceivable += outstanding;
    } else {
      totalPayable += outstanding;
      if (overdue) overduePayable += outstanding;
    }
  }

  const byCounterparty: CounterpartyBalance[] = [...groups.values()]
    .map((g) => ({
      kind: g.kind,
      counterpartyId: g.counterpartyId,
      total: fromCents(g.total),
      paid: fromCents(g.paid),
      outstanding: fromCents(g.outstanding),
      overdue: fromCents(g.overdue),
    }))
    .sort(
      (a, b) =>
        a.kind.localeCompare(b.kind) ||
        b.outstanding - a.outstanding ||
        a.counterpartyId.localeCompare(b.counterpartyId),
    );

  return {
    items,
    byCounterparty,
    totalReceivable: fromCents(totalReceivable),
    totalPayable: fromCents(totalPayable),
    overdueReceivable: fromCents(overdueReceivable),
    overduePayable: fromCents(overduePayable),
    net: fromCents(totalReceivable - totalPayable),
  };
}

// ---------------------------------------------------------------------------
// Payment history with running balance
// ---------------------------------------------------------------------------

export interface PaymentHistoryRow {
  id: string;
  date: string;
  /** Positive for a payment, negative for a reversal. */
  amount: number;
  /** Amount still owed after this row (can go negative when overpaid). */
  balance: number;
  reversed: boolean;
  isReversal: boolean;
}

/**
 * Builds the movement history of a single obligation, sorted by date, with the
 * running balance after each row. Reversals appear as negative rows and the
 * payments they cancel stay visible but flagged as `reversed`.
 */
export function buildPaymentHistory(
  total: number,
  payments: readonly FinancePayment[],
  range: FinanceRange = {},
): PaymentHistoryRow[] {
  const byId = new Map(payments.map((p) => [p.id, p]));
  const reversedIds = new Set<string>();
  for (const p of payments) {
    if (p.reversalOf && byId.has(p.reversalOf)) reversedIds.add(p.reversalOf);
  }

  const sorted = [...payments].sort(
    (a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id),
  );

  let balance = toCents(total);
  const rows: PaymentHistoryRow[] = [];
  for (const p of sorted) {
    if (p.reversalOf && !byId.has(p.reversalOf)) continue;
    const cents = toCents(p.amount);
    const signed = p.reversalOf ? -cents : cents;
    balance -= signed;
    if (!inRange(p.date, range)) continue;
    rows.push({
      id: p.id,
      date: p.date,
      amount: fromCents(signed),
      balance: fromCents(balance),
      reversed: reversedIds.has(p.id),
      isReversal: !!p.reversalOf,
    });
  }
  return rows;
}
