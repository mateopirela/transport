import { describe, expect, it } from 'vitest';

import {
  EXPENSE_CATEGORIES,
  SETTLEMENT_STATUSES,
  canTransitionSettlement,
  computeMarginPercent,
  computeSettlementTotals,
  computeTripProfit,
  isExpenseCategory,
  isValidCents,
  pesosToCents,
} from './settlements';

describe('computeTripProfit', () => {
  it('subtracts the sum of expenses from income', () => {
    const result = computeTripProfit(1_000_000, [
      { amountCents: 250_000 },
      { amountCents: 150_000 },
      { amountCents: 50_000 },
    ]);
    expect(result.incomeCents).toBe(1_000_000);
    expect(result.expensesCents).toBe(450_000);
    expect(result.profitCents).toBe(550_000);
  });

  it('returns income as profit when there are no expenses', () => {
    const result = computeTripProfit(500_000, []);
    expect(result.expensesCents).toBe(0);
    expect(result.profitCents).toBe(500_000);
  });

  it('returns a negative profit when expenses exceed income', () => {
    const result = computeTripProfit(100_000, [{ amountCents: 130_050 }]);
    expect(result.profitCents).toBe(-30_050);
  });

  it('returns zero when income and expenses are both empty', () => {
    const result = computeTripProfit(0, []);
    expect(result).toEqual({
      incomeCents: 0,
      expensesCents: 0,
      profitCents: 0,
      marginPercent: null,
    });
  });

  it('keeps integer cents with no floating point drift', () => {
    const result = computeTripProfit(10, [{ amountCents: 1 }, { amountCents: 2 }]);
    expect(result.profitCents).toBe(7);
    expect(Number.isInteger(result.profitCents)).toBe(true);
  });

  it('throws on invalid income', () => {
    expect(() => computeTripProfit(-1, [])).toThrow();
    expect(() => computeTripProfit(10.5, [])).toThrow();
    expect(() => computeTripProfit(Number.NaN, [])).toThrow();
  });

  it('throws on invalid expense amounts', () => {
    expect(() => computeTripProfit(1000, [{ amountCents: -5 }])).toThrow();
    expect(() => computeTripProfit(1000, [{ amountCents: 1.5 }])).toThrow();
  });
});

describe('computeMarginPercent', () => {
  it('computes the margin as a percentage of income', () => {
    expect(computeMarginPercent(250_000, 1_000_000)).toBe(25);
  });

  it('rounds to one decimal', () => {
    expect(computeMarginPercent(1, 3)).toBe(33.3);
    expect(computeMarginPercent(2, 3)).toBe(66.7);
  });

  it('returns a negative margin for a loss', () => {
    expect(computeMarginPercent(-50_000, 200_000)).toBe(-25);
  });

  it('returns null when income is zero', () => {
    expect(computeMarginPercent(0, 0)).toBeNull();
    expect(computeMarginPercent(-100, 0)).toBeNull();
  });

  it('returns 0 when profit is zero', () => {
    expect(computeMarginPercent(0, 100_000)).toBe(0);
  });
});

describe('computeSettlementTotals', () => {
  it('adds pay and per diem lines and subtracts deductions', () => {
    const totals = computeSettlementTotals([
      { kind: 'trip_pay', amountCents: 300_000 },
      { kind: 'per_diem', amountCents: 40_000 },
      { kind: 'deduction', amountCents: 15_000 },
    ]);
    expect(totals.earningsCents).toBe(340_000);
    expect(totals.deductionsCents).toBe(15_000);
    expect(totals.netPayCents).toBe(325_000);
  });

  it('returns zeros for an empty list', () => {
    expect(computeSettlementTotals([])).toEqual({
      earningsCents: 0,
      deductionsCents: 0,
      netPayCents: 0,
    });
  });

  it('can produce a negative total when deductions exceed earnings', () => {
    const totals = computeSettlementTotals([
      { kind: 'trip_pay', amountCents: 10_000 },
      { kind: 'deduction', amountCents: 25_000 },
    ]);
    expect(totals.netPayCents).toBe(-15_000);
  });

  it('throws on invalid line amounts', () => {
    expect(() => computeSettlementTotals([{ kind: 'trip_pay', amountCents: -1 }])).toThrow();
    expect(() => computeSettlementTotals([{ kind: 'trip_pay', amountCents: 0.5 }])).toThrow();
  });
});

describe('isValidCents', () => {
  it('accepts zero and positive integers', () => {
    expect(isValidCents(0)).toBe(true);
    expect(isValidCents(1)).toBe(true);
    expect(isValidCents(123_456_789)).toBe(true);
  });

  it('rejects negatives, fractions and non-finite numbers', () => {
    expect(isValidCents(-1)).toBe(false);
    expect(isValidCents(1.25)).toBe(false);
    expect(isValidCents(Number.NaN)).toBe(false);
    expect(isValidCents(Number.POSITIVE_INFINITY)).toBe(false);
  });

  it('rejects numbers beyond the safe integer range', () => {
    expect(isValidCents(Number.MAX_SAFE_INTEGER + 1)).toBe(false);
  });

  it('rejects non-number values', () => {
    expect(isValidCents('100')).toBe(false);
    expect(isValidCents(null)).toBe(false);
    expect(isValidCents(undefined)).toBe(false);
  });
});

describe('pesosToCents', () => {
  it('converts whole and decimal pesos', () => {
    expect(pesosToCents(10)).toBe(1000);
    expect(pesosToCents(0)).toBe(0);
  });

  it('rounds floating point values to the nearest cent', () => {
    expect(pesosToCents(19.99)).toBe(1999);
    expect(pesosToCents(0.1 + 0.2)).toBe(30);
  });

  it('throws on negative or non-finite values', () => {
    expect(() => pesosToCents(-1)).toThrow();
    expect(() => pesosToCents(Number.NaN)).toThrow();
  });
});

describe('expense categories', () => {
  it('lists the supported categories', () => {
    expect([...EXPENSE_CATEGORIES].sort()).toEqual(
      ['fuel', 'maintenance', 'other', 'per_diem', 'tolls'].sort(),
    );
  });

  it('recognises valid categories', () => {
    for (const category of EXPENSE_CATEGORIES) {
      expect(isExpenseCategory(category)).toBe(true);
    }
  });

  it('rejects unknown values', () => {
    expect(isExpenseCategory('food')).toBe(false);
    expect(isExpenseCategory('')).toBe(false);
    expect(isExpenseCategory(null)).toBe(false);
    expect(isExpenseCategory(42)).toBe(false);
  });
});

describe('canTransitionSettlement', () => {
  it('lists the statuses in order', () => {
    expect([...SETTLEMENT_STATUSES]).toEqual(['draft', 'issued', 'paid']);
  });

  it('allows draft -> issued and issued -> paid', () => {
    expect(canTransitionSettlement('draft', 'issued')).toBe(true);
    expect(canTransitionSettlement('issued', 'paid')).toBe(true);
  });

  it('does not allow going back', () => {
    expect(canTransitionSettlement('issued', 'draft')).toBe(false);
    expect(canTransitionSettlement('paid', 'issued')).toBe(false);
    expect(canTransitionSettlement('paid', 'draft')).toBe(false);
  });

  it('does not allow skipping states', () => {
    expect(canTransitionSettlement('draft', 'paid')).toBe(false);
  });

  it('does not allow staying in the same state', () => {
    expect(canTransitionSettlement('draft', 'draft')).toBe(false);
    expect(canTransitionSettlement('issued', 'issued')).toBe(false);
    expect(canTransitionSettlement('paid', 'paid')).toBe(false);
  });
});
