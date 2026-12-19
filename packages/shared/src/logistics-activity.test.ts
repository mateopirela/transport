import { describe, expect, it } from 'vitest';

import {
  activityCents,
  activityLoadId,
  shortRef,
  activitySubject,
  filterByResponsible,
  LOGISTICS_ACTIVITY_CATEGORIES,
  parseActivityCategory,
  parseResponsibleFilter,
} from './logistics-activity';

const A = '11111111-1111-4111-8111-111111111111';
const B = '22222222-2222-4222-8222-222222222222';
const loads = [{ id: 'l1' }, { id: 'l2' }, { id: 'l3' }, { id: 'l4' }];
const assignments = new Map([
  ['l1', A],
  ['l2', B],
  ['l3', A],
]);

describe('filterByResponsible', () => {
  it('keeps everything for "all"', () => {
    expect(filterByResponsible(loads, assignments, 'all')).toEqual(loads);
  });
  it('keeps the loads of one person', () => {
    expect(filterByResponsible(loads, assignments, A).map((l) => l.id)).toEqual(['l1', 'l3']);
    expect(filterByResponsible(loads, assignments, B).map((l) => l.id)).toEqual(['l2']);
  });
  it('keeps the loads nobody has for "none"', () => {
    expect(filterByResponsible(loads, assignments, 'none').map((l) => l.id)).toEqual(['l4']);
  });
  it('finds nothing for a person with no loads, and never mutates the input', () => {
    const copy = [...loads];
    expect(filterByResponsible(loads, assignments, '33333333-3333-4333-8333-333333333333')).toEqual(
      [],
    );
    expect(filterByResponsible(loads, new Map(), 'none')).toEqual(loads);
    expect(loads).toEqual(copy);
  });
});

describe('parseResponsibleFilter', () => {
  it('takes "none" and a uuid, in lower case', () => {
    expect(parseResponsibleFilter('none')).toBe('none');
    expect(parseResponsibleFilter(A.toUpperCase())).toBe(A);
    expect(parseResponsibleFilter([B, A])).toBe(B);
  });
  it('turns anything else into "all"', () => {
    for (const value of [undefined, '', 'all', 'x', "1' or 1=1", 42, null, ['nope']]) {
      expect(parseResponsibleFilter(value)).toBe('all');
    }
  });
});

describe('parseActivityCategory', () => {
  it('accepts every category of the list', () => {
    for (const category of LOGISTICS_ACTIVITY_CATEGORIES) {
      expect(parseActivityCategory(category)).toBe(category);
    }
  });
  it('turns anything else into "all"', () => {
    for (const value of [undefined, '', 'prices', 'PRICE', 3, {}, ['x']]) {
      expect(parseActivityCategory(value)).toBeNull();
    }
    expect(parseActivityCategory(['offer'])).toBe('offer');
  });
});

describe('activity details', () => {
  it('names the tables it knows and none other', () => {
    expect(activitySubject('load_client_prices')).toBe('load_client_prices');
    expect(activitySubject('audit_log')).toBeNull();
  });
  it('reads an amount in cents', () => {
    expect(activityCents({ amount_cents: 1200000 }, 'amount_cents')).toBe(1200000);
    expect(activityCents({ amount_cents: '1200000' }, 'amount_cents')).toBe(1200000);
    expect(activityCents({ amount_cents: 'x' }, 'amount_cents')).toBeNull();
    expect(activityCents({ amount_cents: 1.5 }, 'amount_cents')).toBeNull();
    expect(activityCents(null, 'amount_cents')).toBeNull();
    expect(activityCents({}, 'amount_cents')).toBeNull();
  });
});

describe('activityLoadId', () => {
  const entry = (
    table_name: string,
    record_id: string | null,
    after_data: Record<string, unknown> | null = null,
  ) => ({
    table_name,
    record_id,
    before_data: null,
    after_data,
  });
  it('takes the record itself for a load and its assignment', () => {
    expect(activityLoadId(entry('loads', A))).toBe(A);
    expect(activityLoadId(entry('load_responsibles', B))).toBe(B);
  });
  it('takes the load_id of what hangs from a load', () => {
    for (const table of ['load_client_prices', 'offers', 'negotiations', 'trips']) {
      expect(activityLoadId(entry(table, B, { load_id: A }))).toBe(A);
    }
  });
  it('has none for the rest, or for a value that is not an id', () => {
    expect(activityLoadId(entry('documents', A, { load_id: A }))).toBeNull();
    expect(activityLoadId(entry('offers', B, { load_id: 'x' }))).toBeNull();
    expect(activityLoadId(entry('offers', B, {}))).toBeNull();
    expect(activityLoadId(entry('loads', null))).toBeNull();
  });
  it('shortens an id', () => {
    expect(shortRef(A)).toBe('11111111');
    expect(shortRef(null)).toBeNull();
  });
});
