/**
 * Pure logic for trip profit and digital settlements.
 *
 * All money amounts are integer cents (MXN). Nothing here touches the
 * database or the network, so it is shared by web and mobile.
 */

export const EXPENSE_CATEGORIES = ['fuel', 'tolls', 'per_diem', 'maintenance', 'other'] as const;

export type ExpenseCategory = (typeof EXPENSE_CATEGORIES)[number];

export const SETTLEMENT_STATUSES = ['draft', 'issued', 'paid'] as const;

export type SettlementStatus = (typeof SETTLEMENT_STATUSES)[number];

/**
 * Operator-visible settlement line kinds. `deduction` subtracts from the
 * payout; every other kind adds to it. Amounts are always stored as
 * non-negative cents and the kind decides the sign.
 */
export const SETTLEMENT_LINE_KINDS = ['trip_pay', 'per_diem', 'bonus', 'deduction'] as const;

export type SettlementLineKind = (typeof SETTLEMENT_LINE_KINDS)[number];

/** Upper bound for a single amount: 999,999,999.99 pesos. */
export const MAX_CENTS = 99_999_999_999;

export type CentsError = 'not_a_number' | 'not_integer' | 'negative' | 'too_large';

export type CentsValidation = { ok: true; value: number } | { ok: false; error: CentsError };

export interface ExpenseLike {
  amountCents: number;
}

export interface SettlementLineLike {
  kind: SettlementLineKind;
  amountCents: number;
}

export interface TripProfit {
  incomeCents: number;
  expensesCents: number;
  profitCents: number;
  /** Margin over income, in percent with one decimal; null when income is 0. */
  marginPercent: number | null;
}

export interface SettlementTotals {
  earningsCents: number;
  deductionsCents: number;
  netPayCents: number;
}

export interface SettlementLineIssue {
  index: number;
  error: CentsError | 'invalid_kind';
}

/** Validates a cents amount: a safe, non-negative integer within MAX_CENTS. */
export function validateCents(value: unknown): CentsValidation {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return { ok: false, error: 'not_a_number' };
  }
  if (!Number.isInteger(value)) {
    return { ok: false, error: 'not_integer' };
  }
  if (value < 0) {
    return { ok: false, error: 'negative' };
  }
  if (value > MAX_CENTS) {
    return { ok: false, error: 'too_large' };
  }
  return { ok: true, value };
}

export function isValidCents(value: unknown): value is number {
  return validateCents(value).ok;
}

export function isExpenseCategory(value: unknown): value is ExpenseCategory {
  return typeof value === 'string' && (EXPENSE_CATEGORIES as readonly string[]).includes(value);
}

export function isSettlementStatus(value: unknown): value is SettlementStatus {
  return typeof value === 'string' && (SETTLEMENT_STATUSES as readonly string[]).includes(value);
}

export function isSettlementLineKind(value: unknown): value is SettlementLineKind {
  return typeof value === 'string' && (SETTLEMENT_LINE_KINDS as readonly string[]).includes(value);
}

const ALLOWED_TRANSITIONS: Readonly<Record<SettlementStatus, readonly SettlementStatus[]>> = {
  draft: ['issued'],
  issued: ['paid'],
  paid: [],
};

/** Settlements only move forward: draft -> issued -> paid. */
export function canTransitionSettlement(from: SettlementStatus, to: SettlementStatus): boolean {
  return ALLOWED_TRANSITIONS[from].includes(to);
}

/** Statuses reachable from the given one. */
export function nextSettlementStatuses(from: SettlementStatus): readonly SettlementStatus[] {
  return ALLOWED_TRANSITIONS[from];
}

/** Only drafts can be edited; issued and paid settlements are frozen. */
export function isSettlementEditable(status: SettlementStatus): boolean {
  return status === 'draft';
}

/** The operator may only see their payout once the settlement is issued. */
export function isSettlementVisibleToOperator(status: SettlementStatus): boolean {
  return status === 'issued' || status === 'paid';
}

/** Converts pesos to integer cents, avoiding float artifacts (e.g. 1.005). */
export function pesosToCents(pesos: number): number {
  if (!Number.isFinite(pesos)) {
    throw new RangeError('Amount must be a finite number');
  }
  return Math.round(Number((pesos * 100).toPrecision(15)));
}

export function centsToPesos(cents: number): number {
  return cents / 100;
}

function assertCents(value: number): number {
  const result = validateCents(value);
  if (!result.ok) {
    throw new RangeError(`Invalid cents amount (${result.error}): ${String(value)}`);
  }
  return result.value;
}

/**
 * Margin as a percentage of income, rounded to one decimal.
 * Returns null when income is not positive (margin is undefined).
 */
export function computeMarginPercent(profitCents: number, incomeCents: number): number | null {
  if (!Number.isFinite(profitCents) || !Number.isFinite(incomeCents) || incomeCents <= 0) {
    return null;
  }
  return Math.round((profitCents / incomeCents) * 1000) / 10;
}

/**
 * Profit of a trip: income minus the sum of its expenses.
 * Profit may be negative. Throws RangeError on invalid cents amounts, so
 * callers should validate user input first.
 */
export function computeTripProfit(
  incomeCents: number,
  expenses: readonly ExpenseLike[],
): TripProfit {
  const income = assertCents(incomeCents);
  let expensesCents = 0;
  for (const expense of expenses) {
    expensesCents += assertCents(expense.amountCents);
  }
  const profitCents = income - expensesCents;
  return {
    incomeCents: income,
    expensesCents,
    profitCents,
    marginPercent: computeMarginPercent(profitCents, income),
  };
}

/**
 * Totals of the operator-visible settlement lines. `deduction` lines are
 * subtracted; the rest are added. Throws RangeError on invalid amounts.
 */
export function computeSettlementTotals(lines: readonly SettlementLineLike[]): SettlementTotals {
  let earningsCents = 0;
  let deductionsCents = 0;
  for (const line of lines) {
    const amount = assertCents(line.amountCents);
    if (line.kind === 'deduction') {
      deductionsCents += amount;
    } else {
      earningsCents += amount;
    }
  }
  return {
    earningsCents,
    deductionsCents,
    netPayCents: earningsCents - deductionsCents,
  };
}

/** Returns one issue per invalid line; an empty array means all lines are valid. */
export function validateSettlementLines(
  lines: readonly { kind: unknown; amountCents: unknown }[],
): SettlementLineIssue[] {
  const issues: SettlementLineIssue[] = [];
  lines.forEach((line, index) => {
    if (!isSettlementLineKind(line.kind)) {
      issues.push({ index, error: 'invalid_kind' });
      return;
    }
    const amount = validateCents(line.amountCents);
    if (!amount.ok) {
      issues.push({ index, error: amount.error });
    }
  });
  return issues;
}

/** A settlement can be issued only if it is a draft and its net payout is not negative. */
export function canIssueSettlement(
  status: SettlementStatus,
  lines: readonly SettlementLineLike[],
): boolean {
  if (!canTransitionSettlement(status, 'issued')) {
    return false;
  }
  if (validateSettlementLines(lines).length > 0) {
    return false;
  }
  return computeSettlementTotals(lines).netPayCents >= 0;
}