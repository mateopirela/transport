import { describe, expect, it } from 'vitest';

import {
  budgetExecution,
  buildPaymentHistory,
  computeOutstanding,
  roundMoney,
  summarizeFinance,
  type FinanceBudget,
  type FinanceMovement,
} from './finance-metrics';

function movement(
  overrides: Partial<FinanceMovement> & Pick<FinanceMovement, 'id'>,
): FinanceMovement {
  return {
    direction: 'income',
    amount: 0,
    category: 'freight',
    date: '2027-02-10',
    reversalOf: null,
    ...overrides,
  };
}

describe('roundMoney', () => {
  it('rounds to two decimals', () => {
    expect(roundMoney(10.005)).toBe(10.01);
    expect(roundMoney(10.004)).toBe(10);
    expect(roundMoney(1234.5678)).toBe(1234.57);
  });

  it('avoids floating point drift', () => {
    expect(roundMoney(0.1 + 0.2)).toBe(0.3);
    expect(roundMoney(1.1 * 3)).toBe(3.3);
  });

  it('keeps zero and negative values stable', () => {
    expect(roundMoney(0)).toBe(0);
    expect(roundMoney(-2.345)).toBe(-2.35);
  });
});

describe('computeOutstanding', () => {
  const receivable = (amount: number, dueDate?: string) => ({
    id: 'o1',
    kind: 'receivable' as const,
    counterpartyId: 'c1',
    amount,
    dueDate: dueDate ?? null,
  });

  it('returns the full total when there are no payments', () => {
    const report = computeOutstanding([receivable(11600)], []);
    expect(report.items[0]).toMatchObject({ total: 11600, paid: 0, outstanding: 11600 });
    expect(report.totalReceivable).toBe(11600);
  });

  it('handles partial payments', () => {
    const report = computeOutstanding(
      [receivable(11600)],
      [
        { id: 'p1', obligationId: 'o1', amount: 5000, date: '2027-02-01' },
        { id: 'p2', obligationId: 'o1', amount: 1600.5, date: '2027-02-02' },
      ],
    );
    expect(report.items[0]?.paid).toBe(6600.5);
    expect(report.items[0]?.outstanding).toBe(4999.5);
    expect(report.items[0]?.settled).toBe(false);
  });

  it('never reports a negative outstanding balance on overpayment', () => {
    const report = computeOutstanding(
      [receivable(1000)],
      [{ id: 'p1', obligationId: 'o1', amount: 1200, date: '2027-02-01' }],
    );
    expect(report.items[0]).toMatchObject({ outstanding: 0, overpaid: 200, settled: true });
  });

  it('ignores a payment and its reversal', () => {
    const report = computeOutstanding(
      [receivable(10000)],
      [
        { id: 'p1', obligationId: 'o1', amount: 6000, date: '2027-02-01' },
        { id: 'p2', obligationId: 'o1', amount: 2000, date: '2027-02-02' },
        { id: 'r1', obligationId: 'o1', amount: 2000, date: '2027-02-03', reversalOf: 'p2' },
      ],
    );
    expect(report.items[0]?.paid).toBe(6000);
    expect(report.items[0]?.outstanding).toBe(4000);
  });

  it('rounds to cents', () => {
    const report = computeOutstanding(
      [receivable(100)],
      [
        { id: 'p1', obligationId: 'o1', amount: 33.333, date: '2027-02-01' },
        { id: 'p2', obligationId: 'o1', amount: 33.333, date: '2027-02-02' },
      ],
    );
    expect(report.items[0]?.paid).toBe(66.66);
    expect(report.items[0]?.outstanding).toBe(33.34);
  });

  it('flags overdue balances and splits receivable from payable', () => {
    const report = computeOutstanding(
      [
        receivable(500, '2027-01-01'),
        { id: 'o2', kind: 'payable', counterpartyId: 'k1', amount: 300, dueDate: '2027-03-01' },
      ],
      [],
      '2027-02-01',
    );
    expect(report.items[0]?.overdue).toBe(true);
    expect(report.items[1]?.overdue).toBe(false);
    expect(report.totalReceivable).toBe(500);
    expect(report.totalPayable).toBe(300);
    expect(report.overdueReceivable).toBe(500);
    expect(report.net).toBe(200);
  });
});

describe('summarizeFinance', () => {
  it('totals income, expenses and margin', () => {
    const summary = summarizeFinance([
      movement({ id: 'm1', direction: 'income', amount: 20000 }),
      movement({ id: 'm2', direction: 'expense', amount: 14000, category: 'carrier' }),
      movement({ id: 'm3', direction: 'expense', amount: 1000, category: 'tolls' }),
    ]);
    expect(summary.income).toBe(20000);
    expect(summary.expense).toBe(15000);
    expect(summary.margin).toBe(5000);
    expect(summary.marginPct).toBe(25);
  });

  it('ignores a movement and its reversal', () => {
    const summary = summarizeFinance([
      movement({ id: 'm1', direction: 'income', amount: 8000 }),
      movement({ id: 'm2', direction: 'income', amount: 3000 }),
      movement({ id: 'r1', direction: 'income', amount: 3000, reversalOf: 'm2' }),
    ]);
    expect(summary.income).toBe(8000);
  });

  it('returns a null margin percentage when income is zero', () => {
    const summary = summarizeFinance([
      movement({ id: 'm1', direction: 'expense', amount: 500, category: 'carrier' }),
    ]);
    expect(summary.income).toBe(0);
    expect(summary.margin).toBe(-500);
    expect(summary.marginPct).toBeNull();
  });

  it('handles an empty list', () => {
    expect(summarizeFinance([])).toMatchObject({
      income: 0,
      expense: 0,
      margin: 0,
      uafir: 0,
      marginPct: null,
    });
  });

  it('computes UAFIR excluding financial and tax categories', () => {
    const summary = summarizeFinance([
      movement({ id: 'm1', direction: 'income', amount: 50000 }),
      movement({ id: 'm2', direction: 'expense', amount: 30000, category: 'carrier' }),
      movement({ id: 'm3', direction: 'expense', amount: 2000, category: 'financial' }),
      movement({ id: 'm4', direction: 'expense', amount: 3000, category: 'tax' }),
    ]);
    expect(summary.expense).toBe(35000);
    expect(summary.margin).toBe(15000);
    expect(summary.uafir).toBe(20000);
  });

  it('equals the margin when there are no non-operating expenses', () => {
    const summary = summarizeFinance([
      movement({ id: 'm1', direction: 'income', amount: 9000 }),
      movement({ id: 'm2', direction: 'expense', amount: 6000, category: 'carrier' }),
    ]);
    expect(summary.uafir).toBe(summary.margin);
  });

  it('only counts movements inside the date range', () => {
    const summary = summarizeFinance(
      [
        movement({ id: 'm1', amount: 100, date: '2027-02-10' }),
        movement({ id: 'm2', amount: 900, date: '2027-03-01' }),
      ],
      { from: '2027-02-01', to: '2027-02-28' },
    );
    expect(summary.income).toBe(100);
  });

  it('rounds results to cents', () => {
    const summary = summarizeFinance([
      movement({ id: 'm1', direction: 'income', amount: 100.1 }),
      movement({ id: 'm2', direction: 'income', amount: 200.2 }),
      movement({ id: 'm3', direction: 'expense', amount: 0.1, category: 'carrier' }),
    ]);
    expect(summary.income).toBe(300.3);
    expect(summary.margin).toBe(300.2);
  });
});

describe('budgetExecution', () => {
  const budgets: FinanceBudget[] = [
    { period: '2027-02', category: 'carrier', amount: 10000 },
    { period: '2027-02', category: 'tolls', amount: 2000 },
  ];

  it('computes actual, deviation and percentage per category', () => {
    const { rows } = budgetExecution(budgets, [
      movement({ id: 'm1', direction: 'expense', amount: 11000, category: 'carrier' }),
      movement({ id: 'm2', direction: 'expense', amount: 500, category: 'tolls' }),
    ]);
    const carrier = rows.find((row) => row.category === 'carrier');
    const tolls = rows.find((row) => row.category === 'tolls');

    expect(carrier).toMatchObject({
      budgeted: 10000,
      actual: 11000,
      deviation: 1000,
      deviationPct: 10,
      status: 'over',
    });
    expect(tolls).toMatchObject({
      budgeted: 2000,
      actual: 500,
      deviation: -1500,
      deviationPct: -75,
    });
  });

  it('reports zero actual when a category has no movements', () => {
    const { rows } = budgetExecution(budgets, []);
    expect(rows).toHaveLength(2);
    for (const row of rows) {
      expect(row.actual).toBe(0);
      expect(row.deviation).toBe(-row.budgeted);
    }
  });

  it('only counts movements inside the budget period', () => {
    const { rows } = budgetExecution(budgets, [
      movement({
        id: 'm1',
        direction: 'expense',
        amount: 4000,
        category: 'carrier',
        date: '2027-02-15',
      }),
      movement({
        id: 'm2',
        direction: 'expense',
        amount: 9000,
        category: 'carrier',
        date: '2027-03-01',
      }),
    ]);
    expect(rows.find((row) => row.category === 'carrier')?.actual).toBe(4000);
  });

  it('nets out reversed movements', () => {
    const { rows } = budgetExecution(budgets, [
      movement({ id: 'm1', direction: 'expense', amount: 6000, category: 'carrier' }),
      movement({
        id: 'r1',
        direction: 'expense',
        amount: 6000,
        category: 'carrier',
        reversalOf: 'm1',
      }),
    ]);
    expect(rows.find((row) => row.category === 'carrier')?.actual).toBe(0);
  });

  it('returns a null percentage when the budget is zero', () => {
    const { rows } = budgetExecution(
      [{ period: '2027-02', category: 'tolls', amount: 0 }],
      [movement({ id: 'm1', direction: 'expense', amount: 300, category: 'tolls' })],
    );
    expect(rows[0]).toMatchObject({ budgeted: 0, actual: 300, deviation: 300 });
    expect(rows[0]?.deviationPct).toBeNull();
  });

  it('rounds the deviation percentage to two decimals', () => {
    const { rows } = budgetExecution(
      [{ period: '2027-02', category: 'carrier', amount: 3000 }],
      [movement({ id: 'm1', direction: 'expense', amount: 3100, category: 'carrier' })],
    );
    expect(rows[0]?.deviationPct).toBe(3.33);
  });
});

describe('buildPaymentHistory', () => {
  it('accumulates the running balance', () => {
    const rows = buildPaymentHistory(10000, [
      { id: 'p2', obligationId: 'o1', amount: 2000, date: '2027-02-05' },
      { id: 'p1', obligationId: 'o1', amount: 6000, date: '2027-02-01' },
    ]);
    expect(rows.map((row) => row.balance)).toEqual([4000, 2000]);
  });

  it('shows reversals as negative rows and flags the reversed payment', () => {
    const rows = buildPaymentHistory(10000, [
      { id: 'p1', obligationId: 'o1', amount: 6000, date: '2027-02-01' },
      { id: 'p2', obligationId: 'o1', amount: 2000, date: '2027-02-05' },
      { id: 'r1', obligationId: 'o1', amount: 2000, date: '2027-02-06', reversalOf: 'p2' },
    ]);
    expect(rows[1]?.reversed).toBe(true);
    expect(rows[2]).toMatchObject({ isReversal: true, amount: -2000, balance: 4000 });
  });

  it('filters by date without changing the balances', () => {
    const rows = buildPaymentHistory(
      10000,
      [
        { id: 'p1', obligationId: 'o1', amount: 6000, date: '2027-02-01' },
        { id: 'p2', obligationId: 'o1', amount: 2000, date: '2027-02-05' },
      ],
      { from: '2027-02-03' },
    );
    expect(rows).toHaveLength(1);
    expect(rows[0]?.balance).toBe(2000);
  });
});
