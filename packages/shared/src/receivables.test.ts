import { describe, expect, it } from 'vitest';

import {
  classifyReceivable,
  summarizeByCounterparty,
  type ReceivableInput,
} from './receivables';

const NOW = new Date('2026-11-15T12:00:00.000Z');

function item(overrides: Partial<ReceivableInput> = {}): ReceivableInput {
  return {
    id: 'r-1',
    counterpartyId: 'c-1',
    amountCents: 100_00,
    dueDate: '2026-11-20',
    paidAt: null,
    ...overrides,
  };
}

describe('classifyReceivable', () => {
  it('marks an item with a future due date as pending', () => {
    expect(classifyReceivable(item({ dueDate: '2026-11-30' }), NOW)).toBe('pending');
  });

  it('marks an unpaid item with a past due date as overdue', () => {
    expect(classifyReceivable(item({ dueDate: '2026-11-01' }), NOW)).toBe('overdue');
  });

  it('keeps an item due today as pending', () => {
    expect(classifyReceivable(item({ dueDate: '2026-11-15' }), NOW)).toBe('pending');
  });

  it('marks an item overdue the day after its due date', () => {
    expect(classifyReceivable(item({ dueDate: '2026-11-14' }), NOW)).toBe('overdue');
  });

  it('marks a paid item as paid even when its due date has passed', () => {
    expect(
      classifyReceivable(item({ dueDate: '2026-10-01', paidAt: '2026-10-05T10:00:00.000Z' }), NOW),
    ).toBe('paid');
  });

  it('marks a paid item as paid when its due date is in the future', () => {
    expect(
      classifyReceivable(item({ dueDate: '2026-12-01', paidAt: '2026-11-10T10:00:00.000Z' }), NOW),
    ).toBe('paid');
  });
});

describe('summarizeByCounterparty', () => {
  it('returns an empty list when there are no items', () => {
    expect(summarizeByCounterparty([], NOW)).toEqual([]);
  });

  it('groups amounts by counterparty and status', () => {
    const items: ReceivableInput[] = [
      item({ id: 'a', counterpartyId: 'c-1', amountCents: 1_000_00, dueDate: '2026-12-01' }),
      item({ id: 'b', counterpartyId: 'c-1', amountCents: 500_00, dueDate: '2026-11-01' }),
      item({
        id: 'c',
        counterpartyId: 'c-1',
        amountCents: 250_00,
        dueDate: '2026-10-01',
        paidAt: '2026-10-02T00:00:00.000Z',
      }),
      item({ id: 'd', counterpartyId: 'c-2', amountCents: 300_00, dueDate: '2026-11-01' }),
    ];

    const result = summarizeByCounterparty(items, NOW);
    const c1 = result.find((row) => row.counterpartyId === 'c-1');
    const c2 = result.find((row) => row.counterpartyId === 'c-2');

    expect(result).toHaveLength(2);
    expect(c1).toMatchObject({
      pendingCents: 1_000_00,
      overdueCents: 500_00,
      paidCents: 250_00,
      totalCents: 1_750_00,
    });
    expect(c2).toMatchObject({
      pendingCents: 0,
      overdueCents: 300_00,
      paidCents: 0,
      totalCents: 300_00,
    });
  });

  it('sums integer cents without floating point drift', () => {
    const items: ReceivableInput[] = [
      item({ id: 'a', amountCents: 10, dueDate: '2026-12-01' }),
      item({ id: 'b', amountCents: 20, dueDate: '2026-12-01' }),
      item({ id: 'c', amountCents: 30, dueDate: '2026-12-01' }),
    ];

    const [row] = summarizeByCounterparty(items, NOW);

    expect(row?.pendingCents).toBe(60);
    expect(row?.totalCents).toBe(60);
  });

  it('does not mutate the input items', () => {
    const items = [item({ id: 'a' }), item({ id: 'b', counterpartyId: 'c-2' })];
    const snapshot = JSON.parse(JSON.stringify(items));

    summarizeByCounterparty(items, NOW);

    expect(items).toEqual(snapshot);
  });
});