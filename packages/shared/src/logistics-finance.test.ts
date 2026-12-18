import { describe, expect, it } from 'vitest';

import {
  aggregateCashFlow,
  calculateBudgetVariance,
  calculateTripMargin,
  calculateUafir,
} from './logistics-finance';

describe('calculateUafir', () => {
  it('returns revenue - carrier costs - expenses in integer cents', () => {
    const result = calculateUafir({
      revenueCents: 1_000_000,
      carrierCostsCents: 700_000,
      expensesCents: 100_000,
    });
    expect(result.uafirCents).toBe(200_000);
    expect(result.marginPct).toBe(20);
  });

  it('handles a month with no data', () => {
    const result = calculateUafir({
      revenueCents: 0,
      carrierCostsCents: 0,
      expensesCents: 0,
    });
    expect(result.uafirCents).toBe(0);
    expect(result.marginPct).toBe(0);
  });

  it('is negative when costs and expenses exceed revenue', () => {
    const result = calculateUafir({
      revenueCents: 100_000,
      carrierCostsCents: 90_000,
      expensesCents: 30_000,
    });
    expect(result.uafirCents).toBe(-20_000);
    expect(result.marginPct).toBe(-20);
  });

  it('does not divide by zero when there is no revenue but there are expenses', () => {
    const result = calculateUafir({
      revenueCents: 0,
      carrierCostsCents: 0,
      expensesCents: 50_000,
    });
    expect(result.uafirCents).toBe(-50_000);
    expect(result.marginPct).toBe(0);
  });

  it('rounds the margin percentage to two decimals', () => {
    const result = calculateUafir({
      revenueCents: 300,
      carrierCostsCents: 100,
      expensesCents: 0,
    });
    expect(result.uafirCents).toBe(200);
    expect(result.marginPct).toBe(66.67);
  });
});

describe('calculateTripMargin', () => {
  it('computes margin amount and percentage', () => {
    const result = calculateTripMargin({ revenueCents: 2_000_00, costCents: 1_500_00 });
    expect(result.marginCents).toBe(500_00);
    expect(result.marginPct).toBe(25);
  });

  it('returns zero margin when revenue equals cost', () => {
    const result = calculateTripMargin({ revenueCents: 100_000, costCents: 100_000 });
    expect(result.marginCents).toBe(0);
    expect(result.marginPct).toBe(0);
  });

  it('supports negative margins', () => {
    const result = calculateTripMargin({ revenueCents: 80_000, costCents: 100_000 });
    expect(result.marginCents).toBe(-20_000);
    expect(result.marginPct).toBe(-25);
  });

  it('returns a null percentage when revenue is zero', () => {
    const result = calculateTripMargin({ revenueCents: 0, costCents: 10_000 });
    expect(result.marginCents).toBe(-10_000);
    expect(result.marginPct).toBeNull();
  });

  it('rounds the percentage to two decimals', () => {
    const result = calculateTripMargin({ revenueCents: 30_000, costCents: 20_000 });
    expect(result.marginCents).toBe(10_000);
    expect(result.marginPct).toBe(33.33);
  });

  it('always returns integer cents', () => {
    const result = calculateTripMargin({ revenueCents: 12_345, costCents: 6_789 });
    expect(Number.isInteger(result.marginCents)).toBe(true);
  });
});

describe('aggregateCashFlow', () => {
  it('returns an empty list when there are no entries', () => {
    expect(aggregateCashFlow([], 'month')).toEqual([]);
  });

  it('aggregates inflows and outflows by month sorted ascending', () => {
    const rows = aggregateCashFlow(
      [
        { date: '2026-02-10', direction: 'in', amountCents: 50_000 },
        { date: '2026-01-05', direction: 'in', amountCents: 100_000 },
        { date: '2026-01-20', direction: 'out', amountCents: 40_000 },
        { date: '2026-02-15', direction: 'out', amountCents: 70_000 },
      ],
      'month',
    );
    expect(rows).toEqual([
      {
        period: '2026-01',
        inCents: 100_000,
        outCents: 40_000,
        netCents: 60_000,
        cumulativeCents: 60_000,
      },
      {
        period: '2026-02',
        inCents: 50_000,
        outCents: 70_000,
        netCents: -20_000,
        cumulativeCents: 40_000,
      },
    ]);
  });

  it('aggregates by day', () => {
    const rows = aggregateCashFlow(
      [
        { date: '2026-03-01', direction: 'in', amountCents: 1_000 },
        { date: '2026-03-01', direction: 'in', amountCents: 2_000 },
        { date: '2026-03-02', direction: 'out', amountCents: 500 },
      ],
      'day',
    );
    expect(rows.map((r) => r.period)).toEqual(['2026-03-01', '2026-03-02']);
    expect(rows[0]?.inCents).toBe(3_000);
    expect(rows[1]?.netCents).toBe(-500);
    expect(rows[1]?.cumulativeCents).toBe(2_500);
  });

  it('does not emit periods without entries', () => {
    const rows = aggregateCashFlow(
      [
        { date: '2026-01-10', direction: 'in', amountCents: 100 },
        { date: '2026-03-10', direction: 'in', amountCents: 200 },
      ],
      'month',
    );
    expect(rows.map((r) => r.period)).toEqual(['2026-01', '2026-03']);
  });
});

describe('calculateBudgetVariance', () => {
  it('reports under budget with a positive variance', () => {
    const result = calculateBudgetVariance({ budgetCents: 100_000, actualCents: 80_000 });
    expect(result.varianceCents).toBe(20_000);
    expect(result.variancePct).toBe(20);
    expect(result.overBudget).toBe(false);
  });

  it('reports over budget with a negative variance', () => {
    const result = calculateBudgetVariance({ budgetCents: 100_000, actualCents: 125_000 });
    expect(result.varianceCents).toBe(-25_000);
    expect(result.variancePct).toBe(-25);
    expect(result.overBudget).toBe(true);
  });

  it('is exactly on budget', () => {
    const result = calculateBudgetVariance({ budgetCents: 50_000, actualCents: 50_000 });
    expect(result.varianceCents).toBe(0);
    expect(result.variancePct).toBe(0);
    expect(result.overBudget).toBe(false);
  });

  it('returns a null percentage when there is no budget', () => {
    const result = calculateBudgetVariance({ budgetCents: 0, actualCents: 10_000 });
    expect(result.varianceCents).toBe(-10_000);
    expect(result.variancePct).toBeNull();
    expect(result.overBudget).toBe(true);
  });

  it('handles no budget and no spending', () => {
    const result = calculateBudgetVariance({ budgetCents: 0, actualCents: 0 });
    expect(result.varianceCents).toBe(0);
    expect(result.variancePct).toBeNull();
    expect(result.overBudget).toBe(false);
  });

  it('rounds the percentage to two decimals', () => {
    const result = calculateBudgetVariance({ budgetCents: 30_000, actualCents: 20_000 });
    expect(result.variancePct).toBe(33.33);
  });
});