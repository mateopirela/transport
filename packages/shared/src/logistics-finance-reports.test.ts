import { describe, expect, it } from 'vitest';

import {
  filterTripsByClient,
  financeBudgetMonth,
  financeMonthLabel,
  financeMonthOf,
  financePeriodEnd,
  financePeriodMonths,
  financePeriodLabel,
  financeToday,
  formatBps,
  groupOpenItems,
  groupProfit,
  nextMonthStart,
  resolveFinancePeriod,
  summarizeOpenItems,
  summarizeDeliveries,
  type FinanceCompanyItem,
  type FinanceTripMargin,
} from './logistics-finance-reports';

const today = '2026-12-20';

describe('resolveFinancePeriod', () => {
  it('defaults to the current month', () => {
    expect(resolveFinancePeriod({}, today)).toEqual({
      year: 2026,
      month: 12,
      from: '2026-12-01',
      to: '2026-12-01',
    });
  });

  it('takes a month of a year', () => {
    expect(resolveFinancePeriod({ anio: '2026', mes: '3' }, today)).toMatchObject({
      month: 3,
      from: '2026-03-01',
      to: '2026-03-01',
    });
  });

  it('takes the whole year with "todo" or with a year alone', () => {
    const whole = { year: 2026, month: null, from: '2026-01-01', to: '2026-12-01' };
    expect(resolveFinancePeriod({ anio: '2026', mes: 'todo' }, today)).toEqual(whole);
    expect(resolveFinancePeriod({ anio: '2026' }, today)).toEqual(whole);
  });

  it('falls back to this month on anything unreadable', () => {
    for (const mes of ['0', '13', 'x', '1.5', '-1']) {
      expect(resolveFinancePeriod({ mes }, today)).toMatchObject({ year: 2026, month: 12 });
    }
    expect(resolveFinancePeriod({ anio: '1999', mes: '5' }, today)).toMatchObject({
      year: 2026,
      month: 5,
    });
    expect(resolveFinancePeriod({ anio: '20x6' }, today).year).toBe(2026);
    expect(resolveFinancePeriod({ anio: '2099' }, today).year).toBe(2026);
  });
});

describe('months', () => {
  it('computes the next month across a year', () => {
    expect(nextMonthStart('2026-12-01')).toBe('2027-01-01');
    expect(nextMonthStart('2026-02-01')).toBe('2026-03-01');
    expect(financePeriodEnd(resolveFinancePeriod({ anio: '2026' }, today))).toBe('2027-01-01');
  });

  it('lists the months of a period', () => {
    expect(financePeriodMonths(resolveFinancePeriod({}, today))).toEqual(['2026-12-01']);
    const year = financePeriodMonths(resolveFinancePeriod({ anio: '2026' }, today));
    expect(year).toHaveLength(12);
    expect(year[0]).toBe('2026-01-01');
    expect(year[11]).toBe('2026-12-01');
  });

  it('labels months in Spanish', () => {
    expect(financeMonthLabel('2026-12-01')).toBe('diciembre de 2026');
    expect(financePeriodLabel(resolveFinancePeriod({ anio: '2026' }, today))).toBe('2026');
    expect(financePeriodLabel(resolveFinancePeriod({}, today))).toBe('diciembre de 2026');
  });

  it('works the budget on the period month, or this month for a year', () => {
    expect(financeBudgetMonth(resolveFinancePeriod({ anio: '2026', mes: '3' }, today), today)).toBe(
      '2026-03-01',
    );
    expect(financeBudgetMonth(resolveFinancePeriod({ anio: '2025' }, today), today)).toBe(
      '2026-12-01',
    );
  });

  it('puts an instant in its month in Mexico City, not in UTC', () => {
    // 2026-12-01 03:00 UTC is still 30 November at 21:00 in Mexico City.
    expect(financeMonthOf('2026-12-01T03:00:00Z')).toBe('2026-11-01');
    expect(financeMonthOf('2026-12-01T07:00:00Z')).toBe('2026-12-01');
    expect(financeMonthOf('nope')).toBeNull();
    expect(financeToday(new Date('2026-01-01T03:00:00Z'))).toBe('2025-12-31');
  });
});

const trip = (over: Partial<FinanceTripMargin>): FinanceTripMargin => ({
  shipperName: 'Cliente A',
  carrierName: 'Transportes X',
  originCity: 'Monterrey',
  destinationCity: 'Guadalajara',
  revenueCents: 100_000,
  carrierCostCents: 70_000,
  tripExpensesCents: 5_000,
  marginCents: 25_000,
  ...over,
});

describe('groupProfit', () => {
  const rows = [
    trip({}),
    trip({ shipperName: 'Cliente B', carrierName: 'Transportes Y', marginCents: 10_000 }),
    trip({ originCity: 'Guadalajara', destinationCity: 'Monterrey', marginCents: -5_000 }),
  ];

  it('adds the trips of each client, biggest margin first', () => {
    const groups = groupProfit(rows, 'client');
    expect(groups.map((g) => g.key)).toEqual(['Cliente A', 'Cliente B']);
    expect(groups[0]).toMatchObject({
      trips: 2,
      revenueCents: 200_000,
      costCents: 150_000,
      marginCents: 20_000,
      marginBps: 1000,
    });
  });

  it('groups by carrier and by route (direction matters)', () => {
    expect(groupProfit(rows, 'carrier').map((g) => [g.key, g.trips])).toEqual([
      ['Transportes X', 2],
      ['Transportes Y', 1],
    ]);
    expect(groupProfit(rows, 'route').map((g) => g.key)).toEqual([
      'Monterrey → Guadalajara',
      'Guadalajara → Monterrey',
    ]);
  });

  it('keeps a loss negative and a group without revenue without a percentage', () => {
    const [loss] = groupProfit([trip({ marginCents: -5_000 })], 'client');
    expect(loss?.marginBps).toBe(-500);
    const [free] = groupProfit([trip({ revenueCents: 0, marginCents: 0 })], 'client');
    expect(free?.marginBps).toBeNull();
    expect(groupProfit([], 'client')).toEqual([]);
  });

  it('breaks ties by name', () => {
    const tied = groupProfit(
      [trip({ shipperName: 'Zeta' }), trip({ shipperName: 'Alfa' })],
      'client',
    );
    expect(tied.map((g) => g.key)).toEqual(['Alfa', 'Zeta']);
  });
});

describe('filterTripsByClient', () => {
  it('keeps one client, or all of them', () => {
    const rows = [trip({}), trip({ shipperName: 'Cliente B' })];
    expect(filterTripsByClient(rows, 'Cliente B')).toHaveLength(1);
    expect(filterTripsByClient(rows, null)).toHaveLength(2);
    expect(filterTripsByClient(rows, 'Nadie')).toEqual([]);
  });
});

describe('summarizeDeliveries', () => {
  const months = ['2026-11-01', '2026-12-01'];

  it('counts deliveries and cancellations by month and by reason', () => {
    const summary = summarizeDeliveries(
      [
        { deliveredAt: '2026-11-10T18:00:00Z', cancelledAt: null, reasonCode: null },
        { deliveredAt: '2026-12-02T18:00:00Z', cancelledAt: null, reasonCode: null },
        { deliveredAt: null, cancelledAt: '2026-12-03T18:00:00Z', reasonCode: 'carrier_no_show' },
        { deliveredAt: null, cancelledAt: '2026-12-04T18:00:00Z', reasonCode: 'carrier_no_show' },
        { deliveredAt: null, cancelledAt: '2026-12-05T18:00:00Z', reasonCode: null },
        // Outside the months: left out.
        { deliveredAt: '2026-10-10T18:00:00Z', cancelledAt: null, reasonCode: null },
      ],
      months,
    );
    expect(summary.months).toEqual([
      { month: '2026-11-01', delivered: 1, cancelled: 0, cancellationBps: 0 },
      { month: '2026-12-01', delivered: 1, cancelled: 3, cancellationBps: 7500 },
    ]);
    expect(summary).toMatchObject({ delivered: 2, cancelled: 3, cancellationBps: 6000 });
    expect(summary.reasons).toEqual([
      { reason: 'carrier_no_show', count: 2 },
      { reason: '', count: 1 },
    ]);
  });

  it('gives a month with nothing as a row of zeros and no percentage', () => {
    const summary = summarizeDeliveries([], months);
    expect(summary.months.every((m) => m.delivered === 0 && m.cancellationBps === null)).toBe(true);
    expect(summary.cancellationBps).toBeNull();
    expect(summary.reasons).toEqual([]);
  });

  it('counts a trip that was cancelled after a delivery date only as cancelled', () => {
    const summary = summarizeDeliveries(
      [
        {
          deliveredAt: '2026-12-02T18:00:00Z',
          cancelledAt: '2026-12-03T18:00:00Z',
          reasonCode: null,
        },
      ],
      months,
    );
    expect(summary).toMatchObject({ delivered: 0, cancelled: 1 });
  });
});

describe('formatBps', () => {
  it('writes a percentage with one decimal, or a dash', () => {
    expect(formatBps(1250)).toBe('12.5 %');
    expect(formatBps(-500)).toBe('-5.0 %');
    expect(formatBps(0)).toBe('0.0 %');
    expect(formatBps(null)).toBe('—');
  });
});

describe('summarizeOpenItems', () => {
  it('adds each side, the overdue receivables and every bucket', () => {
    const summary = summarizeOpenItems([
      { kind: 'receivable', openCents: 1000, daysOverdue: 0, agingBucket: 'not_due' },
      { kind: 'receivable', openCents: 500, daysOverdue: 12, agingBucket: '1_30' },
      { kind: 'receivable', openCents: 200, daysOverdue: 95, agingBucket: 'over_90' },
      { kind: 'payable', openCents: 700, daysOverdue: 40, agingBucket: '31_60' },
    ]);
    expect(summary).toMatchObject({
      receivableCents: 1700,
      payableCents: 700,
      overdueReceivableCents: 700,
      overdueReceivableCount: 2,
    });
    expect(summary.buckets.map((b) => b.bucket)).toEqual([
      'not_due',
      '1_30',
      '31_60',
      '61_90',
      'over_90',
      'no_due_date',
    ]);
    expect(summary.buckets[2]).toEqual({ bucket: '31_60', receivableCents: 0, payableCents: 700 });
  });

  it('is zeros without items', () => {
    const summary = summarizeOpenItems([]);
    expect(summary.receivableCents + summary.payableCents + summary.overdueReceivableCents).toBe(0);
    expect(summary.buckets).toHaveLength(6);
  });
});

describe('groupOpenItems', () => {
  const item = (over: Partial<FinanceCompanyItem>): FinanceCompanyItem => ({
    kind: 'receivable',
    counterpartyId: 'a',
    counterpartyName: 'Aceros',
    openCents: 100,
    daysOverdue: 0,
    agingBucket: 'not_due',
    held: false,
    ...over,
  });
  const items = [
    item({ openCents: 1_000 }),
    item({ openCents: 500, daysOverdue: 12, agingBucket: '1_30' }),
    item({ counterpartyId: 'b', counterpartyName: 'Bebidas', openCents: 9_000 }),
    item({ kind: 'payable', counterpartyId: 't', counterpartyName: 'Fletes', openCents: 700 }),
    item({
      kind: 'payable',
      counterpartyId: 't',
      counterpartyName: 'Fletes',
      openCents: 300,
      daysOverdue: 5,
      agingBucket: '1_30',
      held: true,
    }),
  ];

  it('adds up what each client owes, biggest first, with what is past its date', () => {
    expect(groupOpenItems(items, 'receivable')).toEqual([
      {
        counterpartyId: 'b',
        counterpartyName: 'Bebidas',
        trips: 1,
        overdueCents: 0,
        heldCents: 0,
        balanceCents: 9_000,
      },
      {
        counterpartyId: 'a',
        counterpartyName: 'Aceros',
        trips: 2,
        overdueCents: 500,
        heldCents: 0,
        balanceCents: 1_500,
      },
    ]);
  });

  it('says how much of what is owed to a carrier waits for the client', () => {
    expect(groupOpenItems(items, 'payable')).toMatchObject([
      {
        counterpartyName: 'Fletes',
        trips: 2,
        overdueCents: 300,
        heldCents: 300,
        balanceCents: 1_000,
      },
    ]);
  });

  it('counts as held only what is past its date, so it never exceeds the overdue', () => {
    expect(groupOpenItems([item({ kind: 'payable', held: true })], 'payable')).toMatchObject([
      { overdueCents: 0, heldCents: 0, balanceCents: 100 },
    ]);
  });

  it('keeps two companies with the same name apart', () => {
    const same = [item({}), item({ counterpartyId: 'z' })];
    expect(groupOpenItems(same, 'receivable').map((row) => row.counterpartyId)).toEqual(['a', 'z']);
  });

  it('adds up to the totals of the summary, and is empty without items', () => {
    const summary = summarizeOpenItems(items);
    const sum = (kind: 'receivable' | 'payable', key: 'balanceCents' | 'overdueCents') =>
      groupOpenItems(items, kind).reduce((total, row) => total + row[key], 0);
    expect(sum('receivable', 'balanceCents')).toBe(summary.receivableCents);
    expect(sum('receivable', 'overdueCents')).toBe(summary.overdueReceivableCents);
    expect(sum('payable', 'balanceCents')).toBe(summary.payableCents);
    expect(groupOpenItems([], 'payable')).toEqual([]);
  });
});
