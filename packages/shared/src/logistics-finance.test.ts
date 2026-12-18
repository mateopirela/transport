import { describe, expect, it } from 'vitest';
import {
  aging,
  budgetVsActual,
  cashFlow,
  cumulativeEbit,
  ebit,
  grossMargin,
  reconcileAccrualVsCash,
} from './logistics-finance';

// All amounts are integer cents (MXN).
// Scenario: a trip is invoiced for $100,000.00 with $70,000.00 in direct costs.
// The accounting profit exists, but the client has not paid yet.
const REVENUE = 10_000_000;
const DIRECT_COSTS = 7_000_000;
const OPERATING_EXPENSES = 500_000;

describe('grossMargin', () => {
  it('computes the accrual margin of a trip regardless of collection', () => {
    expect(grossMargin(REVENUE, DIRECT_COSTS)).toBe(3_000_000);
  });

  it('is negative when direct costs exceed revenue', () => {
    expect(grossMargin(1_000_000, 1_200_000)).toBe(-200_000);
  });
});

describe('ebit and cumulative ebit', () => {
  it('subtracts operating expenses from the gross margin', () => {
    const margin = grossMargin(REVENUE, DIRECT_COSTS);
    expect(ebit(margin, OPERATING_EXPENSES)).toBe(2_500_000);
  });

  it('accumulates the accrual profit even when nothing has been collected', () => {
    const january = ebit(grossMargin(REVENUE, DIRECT_COSTS), OPERATING_EXPENSES);
    const february = ebit(grossMargin(0, 0), OPERATING_EXPENSES);
    expect(cumulativeEbit([january, february])).toEqual([2_500_000, 2_000_000]);
  });

  it('returns an empty series for no months', () => {
    expect(cumulativeEbit([])).toEqual([]);
  });
});

describe('cashFlow', () => {
  it('is unchanged by an invoiced trip that has not been collected or paid', () => {
    const flow = cashFlow(1_000_000, []);
    expect(flow.inflowCents).toBe(0);
    expect(flow.outflowCents).toBe(0);
    expect(flow.netCents).toBe(0);
    expect(flow.closingCents).toBe(1_000_000);
  });

  it('only moves with collections and payments', () => {
    const flow = cashFlow(1_000_000, [
      { type: 'collection', amountCents: 4_000_000 },
      { type: 'payment', amountCents: 1_500_000 },
    ]);
    expect(flow.inflowCents).toBe(4_000_000);
    expect(flow.outflowCents).toBe(1_500_000);
    expect(flow.netCents).toBe(2_500_000);
    expect(flow.closingCents).toBe(3_500_000);
  });
});

describe('reconcileAccrualVsCash', () => {
  it('shows accounting profit with zero cash profit and the full amount in receivables', () => {
    const result = reconcileAccrualVsCash({
      accruedRevenueCents: REVENUE,
      collectedCents: 0,
      accruedCostsCents: DIRECT_COSTS,
      paidCents: 0,
    });
    expect(result.accrualProfitCents).toBe(3_000_000);
    expect(result.cashProfitCents).toBe(0);
    expect(result.receivablesCents).toBe(REVENUE);
    expect(result.payablesCents).toBe(DIRECT_COSTS);
    expect(result.differenceCents).toBe(3_000_000);
  });

  it('converges when everything is collected and paid', () => {
    const result = reconcileAccrualVsCash({
      accruedRevenueCents: REVENUE,
      collectedCents: REVENUE,
      accruedCostsCents: DIRECT_COSTS,
      paidCents: DIRECT_COSTS,
    });
    expect(result.accrualProfitCents).toBe(result.cashProfitCents);
    expect(result.differenceCents).toBe(0);
    expect(result.receivablesCents).toBe(0);
    expect(result.payablesCents).toBe(0);
  });
});

describe('budgetVsActual', () => {
  const budget = [
    { expenseType: 'fuel', budgetCents: 2_000_000 },
    { expenseType: 'payroll', budgetCents: 1_000_000 },
  ];

  it('computes deviations from actual expenses only, not from collections', () => {
    const rows = budgetVsActual(budget, [
      { expenseType: 'fuel', actualCents: 2_500_000 },
      { expenseType: 'payroll', actualCents: 900_000 },
    ]);
    const fuel = rows.find((r) => r.expenseType === 'fuel');
    const payroll = rows.find((r) => r.expenseType === 'payroll');
    expect(fuel?.varianceCents).toBe(500_000);
    expect(payroll?.varianceCents).toBe(-100_000);
  });

  it('is identical whether or not the trip revenue was collected', () => {
    const actuals = [{ expenseType: 'fuel', actualCents: 2_000_000 }];
    const before = budgetVsActual(budget, actuals);
    // Collecting the invoice does not touch expenses, so the result is the same.
    cashFlow(0, [{ type: 'collection', amountCents: REVENUE }]);
    const after = budgetVsActual(budget, actuals);
    expect(after).toEqual(before);
  });

  it('treats a budgeted type without actuals as fully unspent', () => {
    const rows = budgetVsActual(budget, []);
    const payroll = rows.find((r) => r.expenseType === 'payroll');
    expect(payroll?.actualCents).toBe(0);
    expect(payroll?.varianceCents).toBe(-1_000_000);
  });

  it('includes actual expenses that have no budget line', () => {
    const rows = budgetVsActual(budget, [{ expenseType: 'tolls', actualCents: 300_000 }]);
    const tolls = rows.find((r) => r.expenseType === 'tolls');
    expect(tolls?.budgetCents).toBe(0);
    expect(tolls?.varianceCents).toBe(300_000);
  });
});

describe('aging', () => {
  const asOf = new Date('2027-03-31T00:00:00Z');

  it('keeps an uncollected invoice in receivables and buckets it by days overdue', () => {
    const result = aging(
      [
        { amountCents: REVENUE, dueDate: new Date('2027-03-01T00:00:00Z') },
        { amountCents: 200_000, dueDate: new Date('2027-04-15T00:00:00Z') },
        { amountCents: 300_000, dueDate: new Date('2026-12-01T00:00:00Z') },
      ],
      asOf,
    );
    expect(result.currentCents).toBe(200_000);
    expect(result.days1to30Cents).toBe(REVENUE);
    expect(result.days90PlusCents).toBe(300_000);
    expect(result.totalCents).toBe(REVENUE + 200_000 + 300_000);
  });

  it('returns zeros when there are no open items', () => {
    const result = aging([], asOf);
    expect(result.totalCents).toBe(0);
    expect(result.currentCents).toBe(0);
  });
});