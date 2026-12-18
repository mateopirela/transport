/**
 * Pure finance calculations for the logistics Finanzas tab.
 *
 * Conventions:
 * - All money is an integer number of cents (centavos MXN), consistent with
 *   the money handling in `money.ts`. Nothing here uses floating-point money.
 *   Any non-integer amount is rejected with a `RangeError`.
 * - Percentages are returned as plain numbers with two decimals
 *   (e.g. `12.34` means 12.34 %). When the denominator is zero the percentage
 *   is `null` because it is undefined.
 * - Dates are ISO calendar dates (`YYYY-MM-DD`, optionally followed by a time
 *   part which is ignored) and are interpreted in UTC, so results never
 *   depend on the server time zone.
 *
 * UAFIR definition (utilidad antes de financiamiento e impuestos, i.e. the
 * operating profit / EBIT):
 *
 *   UAFIR = revenue - carrier costs - operating expenses
 *
 * - revenue: amounts billed to clients in the period.
 * - carrier costs: amounts owed/paid to carriers for those freights.
 * - operating expenses: expenses recorded in `logistics_expenses`.
 *
 * Financing costs (interest, commissions on loans) and taxes are NOT part of
 * UAFIR, so callers must not include them in `expensesCents`.
 */

export type Cents = number;

function assertCents(value: number, label: string): void {
  if (!Number.isSafeInteger(value)) {
    throw new RangeError(`${label} must be an integer number of cents`);
  }
}

/** Round half away from zero so that negative results mirror positive ones. */
function roundHalfAwayFromZero(value: number): number {
  const rounded = Math.round(Math.abs(value));
  return value < 0 ? -rounded : rounded;
}

/** Percentage with two decimals, or `null` when the denominator is not positive. */
function percentage(numeratorCents: Cents, denominatorCents: Cents): number | null {
  if (denominatorCents <= 0) return null;
  return roundHalfAwayFromZero((numeratorCents * 10000) / denominatorCents) / 100;
}

// ---------------------------------------------------------------------------
// UAFIR
// ---------------------------------------------------------------------------

export interface UafirInput {
  /** Billed to clients. */
  revenueCents: Cents;
  /** Carrier (freight) costs. */
  costsCents: Cents;
  /** Operating expenses, excluding financing and taxes. */
  expensesCents: Cents;
}

export interface UafirResult extends UafirInput {
  /** revenue - carrier costs. */
  grossMarginCents: Cents;
  /** revenue - carrier costs - operating expenses. */
  uafirCents: Cents;
  /** UAFIR as a percentage of revenue, `null` when there is no revenue. */
  uafirMarginPct: number | null;
}

export function calculateUafir(input: UafirInput): UafirResult {
  assertCents(input.revenueCents, 'revenueCents');
  assertCents(input.costsCents, 'costsCents');
  assertCents(input.expensesCents, 'expensesCents');

  const grossMarginCents = input.revenueCents - input.costsCents;
  const uafirCents = grossMarginCents - input.expensesCents;

  return {
    revenueCents: input.revenueCents,
    costsCents: input.costsCents,
    expensesCents: input.expensesCents,
    grossMarginCents,
    uafirCents,
    uafirMarginPct: percentage(uafirCents, input.revenueCents),
  };
}

// ---------------------------------------------------------------------------
// Margin per trip
// ---------------------------------------------------------------------------

export interface TripMarginInput {
  tripId: string;
  revenueCents: Cents;
  costCents: Cents;
}

export interface TripMargin extends TripMarginInput {
  marginCents: Cents;
  /** Margin as a percentage of revenue, `null` when revenue is zero. */
  marginPct: number | null;
}

export function calculateTripMargin(input: TripMarginInput): TripMargin {
  assertCents(input.revenueCents, 'revenueCents');
  assertCents(input.costCents, 'costCents');

  const marginCents = input.revenueCents - input.costCents;

  return {
    tripId: input.tripId,
    revenueCents: input.revenueCents,
    costCents: input.costCents,
    marginCents,
    marginPct: percentage(marginCents, input.revenueCents),
  };
}

export function calculateTripMargins(inputs: readonly TripMarginInput[]): TripMargin[] {
  return inputs.map(calculateTripMargin);
}

// ---------------------------------------------------------------------------
// Cash flow
// ---------------------------------------------------------------------------

export type CashFlowDirection = 'in' | 'out';
export type CashFlowGranularity = 'day' | 'week' | 'month';

export interface CashFlowEntry {
  /** ISO calendar date, `YYYY-MM-DD`. */
  date: string;
  /** `in` = collected from clients, `out` = paid to carriers or expenses. */
  direction: CashFlowDirection;
  /** Always positive; the direction carries the sign. */
  amountCents: Cents;
}

export interface CashFlowPeriod {
  /** `YYYY-MM-DD` (day), Monday `YYYY-MM-DD` (week) or `YYYY-MM` (month). */
  period: string;
  inflowCents: Cents;
  outflowCents: Cents;
  netCents: Cents;
  /** Running balance including the opening balance. */
  cumulativeCents: Cents;
}

export interface CashFlowOptions {
  granularity?: CashFlowGranularity;
  openingBalanceCents?: Cents;
  /** When both are set, periods without movements in the range are included with zeros. */
  from?: string;
  to?: string;
}

function parseIsoDate(value: string): Date {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(value);
  if (!match) throw new RangeError(`Invalid date: ${value}`);
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const date = new Date(Date.UTC(year, month - 1, day));
  if (
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() !== month - 1 ||
    date.getUTCDate() !== day
  ) {
    throw new RangeError(`Invalid date: ${value}`);
  }
  return date;
}

function formatIsoDate(date: Date): string {
  return date.toISOString().slice(0, 10);
}

function periodKey(date: Date, granularity: CashFlowGranularity): string {
  if (granularity === 'day') return formatIsoDate(date);
  if (granularity === 'month') return formatIsoDate(date).slice(0, 7);
  // Week: key is the Monday of the ISO week.
  const offsetFromMonday = (date.getUTCDay() + 6) % 7;
  const monday = new Date(date.getTime() - offsetFromMonday * 86_400_000);
  return formatIsoDate(monday);
}

function emptyPeriodKeys(from: string, to: string, granularity: CashFlowGranularity): string[] {
  const start = parseIsoDate(from);
  const end = parseIsoDate(to);
  const keys = new Set<string>();
  for (let t = start.getTime(); t <= end.getTime(); t += 86_400_000) {
    keys.add(periodKey(new Date(t), granularity));
  }
  return [...keys];
}

export function aggregateCashFlow(
  entries: readonly CashFlowEntry[],
  options: CashFlowOptions = {},
): CashFlowPeriod[] {
  const granularity = options.granularity ?? 'month';
  const opening = options.openingBalanceCents ?? 0;
  assertCents(opening, 'openingBalanceCents');

  const totals = new Map<string, { inflow: Cents; outflow: Cents }>();

  if (options.from && options.to) {
    for (const key of emptyPeriodKeys(options.from, options.to, granularity)) {
      totals.set(key, { inflow: 0, outflow: 0 });
    }
  }

  for (const entry of entries) {
    assertCents(entry.amountCents, 'amountCents');
    if (entry.amountCents < 0) {
      throw new RangeError('amountCents must not be negative; use direction for the sign');
    }
    const key = periodKey(parseIsoDate(entry.date), granularity);
    const bucket = totals.get(key) ?? { inflow: 0, outflow: 0 };
    if (entry.direction === 'in') bucket.inflow += entry.amountCents;
    else bucket.outflow += entry.amountCents;
    totals.set(key, bucket);
  }

  let running = opening;
  return [...totals.entries()]
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([period, { inflow, outflow }]) => {
      const net = inflow - outflow;
      running += net;
      return {
        period,
        inflowCents: inflow,
        outflowCents: outflow,
        netCents: net,
        cumulativeCents: running,
      };
    });
}

// ---------------------------------------------------------------------------
// Budget vs actual
// ---------------------------------------------------------------------------

export interface CategoryAmount {
  category: string;
  amountCents: Cents;
}

export interface BudgetVariance {
  category: string;
  budgetCents: Cents;
  actualCents: Cents;
  /** budget - actual. Positive = under budget, negative = over budget. */
  varianceCents: Cents;
  /** Share of the budget already used, `null` when the budget is zero. */
  usedPct: number | null;
  overBudget: boolean;
}

export interface BudgetVarianceSummary {
  categories: BudgetVariance[];
  totalBudgetCents: Cents;
  totalActualCents: Cents;
  totalVarianceCents: Cents;
  totalUsedPct: number | null;
}

function sumByCategory(items: readonly CategoryAmount[], label: string): Map<string, Cents> {
  const map = new Map<string, Cents>();
  for (const item of items) {
    assertCents(item.amountCents, label);
    map.set(item.category, (map.get(item.category) ?? 0) + item.amountCents);
  }
  return map;
}

export function calculateBudgetVariance(
  budgets: readonly CategoryAmount[],
  actuals: readonly CategoryAmount[],
): BudgetVarianceSummary {
  const budgetByCategory = sumByCategory(budgets, 'budget amountCents');
  const actualByCategory = sumByCategory(actuals, 'actual amountCents');

  const categoryNames = [...new Set([...budgetByCategory.keys(), ...actualByCategory.keys()])].sort(
    (a, b) => (a < b ? -1 : a > b ? 1 : 0),
  );

  let totalBudgetCents = 0;
  let totalActualCents = 0;

  const categories = categoryNames.map((category) => {
    const budgetCents = budgetByCategory.get(category) ?? 0;
    const actualCents = actualByCategory.get(category) ?? 0;
    totalBudgetCents += budgetCents;
    totalActualCents += actualCents;
    return {
      category,
      budgetCents,
      actualCents,
      varianceCents: budgetCents - actualCents,
      usedPct: percentage(actualCents, budgetCents),
      overBudget: actualCents > budgetCents,
    };
  });

  return {
    categories,
    totalBudgetCents,
    totalActualCents,
    totalVarianceCents: totalBudgetCents - totalActualCents,
    totalUsedPct: percentage(totalActualCents, totalBudgetCents),
  };
}