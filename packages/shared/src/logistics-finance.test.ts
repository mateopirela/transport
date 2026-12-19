import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import {
  FINANCE_BELOW_LINE_KINDS,
  FINANCE_BUDGET_KINDS,
  FINANCE_EXPENSE_KINDS,
  carrierCostCents,
  financeMonthStart,
  financeRangeMonths,
  isBelowLineKind,
  isFinanceExpenseKind,
  marginBps,
} from './logistics-finance';
import type { Database } from './index';

const migration = readFileSync(
  new URL('../../../supabase/migrations/20261228000000_logistics_finance.sql', import.meta.url),
  'utf8',
);

describe('the cost types of Finanzas', () => {
  it('are the ones finance_expense_kinds() returns, in its order', () => {
    const list = /finance_expense_kinds\(\)[\s\S]*?array\[([^\]]+)\]/u.exec(migration)?.[1] ?? '';
    const kinds = [...list.matchAll(/'([a-z_]+)'/gu)].map((match) => match[1]);
    expect(kinds).toEqual([...FINANCE_EXPENSE_KINDS]);
  });

  it('keep taxes and financing below the UAFIR line, as the accrual does', () => {
    expect(migration).toContain("e.kind in ('taxes', 'financial')");
    expect([...FINANCE_BELOW_LINE_KINDS]).toEqual(['taxes', 'financial']);
    expect(isBelowLineKind('taxes')).toBe(true);
    expect(isBelowLineKind('fuel')).toBe(false);
  });

  it('add revenue for the budgets and nothing else', () => {
    expect(FINANCE_BUDGET_KINDS).toEqual([...FINANCE_EXPENSE_KINDS, 'revenue']);
    expect(isFinanceExpenseKind('revenue')).toBe(false);
    expect(isFinanceExpenseKind('fuel')).toBe(true);
    expect(isFinanceExpenseKind(3)).toBe(false);
  });
});

describe('months', () => {
  it('start on the first day, and only real dates have one', () => {
    expect(financeMonthStart('2026-12-18')).toBe('2026-12-01');
    expect(financeMonthStart('2024-02-29')).toBe('2024-02-01');
    expect(financeMonthStart('2026-02-30')).toBeNull();
    expect(financeMonthStart('18/12/2026')).toBeNull();
  });

  it('list a range one by one, across a year', () => {
    expect(financeRangeMonths('2026-11-15', '2027-01-02')).toEqual([
      '2026-11-01',
      '2026-12-01',
      '2027-01-01',
    ]);
    expect(financeRangeMonths('2026-05-10', '2026-05-20')).toEqual(['2026-05-01']);
  });

  it('refuse an upside down range, a bad date and more than 60 months', () => {
    expect(financeRangeMonths('2026-06-01', '2026-05-31')).toBeNull();
    expect(financeRangeMonths('2026-06-01', 'x')).toBeNull();
    expect(financeRangeMonths('2021-01-01', '2025-12-31')).toHaveLength(60);
    expect(financeRangeMonths('2021-01-01', '2026-01-01')).toBeNull();
  });
});

describe('margin and carrier cost', () => {
  it('give the basis points the database rounds', () => {
    // M0 of 100_logistics_finance: $700 of $30,000 is 2.33 %.
    expect(marginBps(3_000_000, 70_000)).toBe(233);
    expect(marginBps(1_000_000, 10_000)).toBe(100);
    expect(marginBps(3, 1)).toBe(3333);
    expect(marginBps(2, 1)).toBe(5000);
    expect(marginBps(1_000_000, -100_000)).toBe(-1000);
    expect(marginBps(2, -1)).toBe(-5000);
    expect(marginBps(3_000_000, -35_000)).toBe(-117);
  });

  it('are null without revenue', () => {
    expect(marginBps(0, 500)).toBeNull();
    expect(marginBps(-1, 500)).toBeNull();
  });

  it('take the approved quick pay fee off the carrier cost, a requested one does not count', () => {
    expect(carrierCostCents(485_000, 12_125)).toBe(472_875);
    expect(carrierCostCents(485_000, null)).toBe(485_000);
  });
});

describe('generated types', () => {
  it('type the Finanzas tables and functions', () => {
    type Tables = Database['public']['Tables'];
    type Functions = Database['public']['Functions'];
    const kind: Tables['finance_expenses']['Row']['kind'] = 'fuel';
    expect(kind).toBe('fuel');
    const approve: Functions['logistics_approve_quick_pay']['Args'] = { p_trip_id: 'x' };
    expect(approve.p_trip_id).toBe('x');
    const month: Functions['logistics_finance_accrual']['Returns'][number]['uafir_cumulative_cents'] = 0;
    expect(month).toBe(0);
  });
});
