import { describe, expect, it } from 'vitest';

import {
  hasLoadFilters,
  logisticsLoadFilterParams,
  NO_RESPONSIBLE,
  parseFilterDate,
  parseLogisticsLoadFilters,
  sortLoadsByUrgency,
} from './load-filters';

const PERSON = '0b6f2d1e-3c4a-4b5d-8e9f-0a1b2c3d4e5f';

describe('parseLogisticsLoadFilters', () => {
  it('reads every filter of the URL', () => {
    const filters = parseLogisticsLoadFilters({
      etapa: 'toQuote',
      cliente: '  Acme ',
      responsable: PERSON,
      origen: 'Monterrey',
      destino: 'Jalisco',
      desde: '2026-12-01',
      hasta: '2026-12-31',
      urgente: '1',
    });
    expect(filters).toEqual({
      stage: 'toQuote',
      shipper: 'Acme',
      responsible: PERSON,
      origin: 'Monterrey',
      destination: 'Jalisco',
      from: '2026-12-01',
      to: '2026-12-31',
      urgent: true,
    });
  });

  it('ignores what is malformed instead of failing', () => {
    const filters = parseLogisticsLoadFilters({
      etapa: 'nope',
      cliente: '   ',
      responsable: 'not-a-uuid',
      desde: '2026-02-30',
      hasta: '31/12/2026',
    });
    expect(filters).toEqual({
      stage: null,
      shipper: null,
      responsible: null,
      origin: null,
      destination: null,
      from: null,
      to: null,
      urgent: false,
    });
    expect(hasLoadFilters(filters)).toBe(false);
  });

  it('turns the urgent quote filter on only with "1"', () => {
    expect(parseLogisticsLoadFilters({ urgente: '1' }).urgent).toBe(true);
    expect(parseLogisticsLoadFilters({ urgente: 'true' }).urgent).toBe(false);
    expect(parseLogisticsLoadFilters({ urgente: '0' }).urgent).toBe(false);
    expect(parseLogisticsLoadFilters({}).urgent).toBe(false);
  });

  it('counts the urgent quote filter as an active filter', () => {
    expect(hasLoadFilters(parseLogisticsLoadFilters({ urgente: '1' }))).toBe(true);
  });

  it('keeps the first value of a repeated parameter and cuts long text', () => {
    const filters = parseLogisticsLoadFilters({ cliente: ['A', 'B'], origen: 'x'.repeat(500) });
    expect(filters.shipper).toBe('A');
    expect(filters.origin).toHaveLength(100);
  });

  it('accepts "sin" for the loads nobody is in charge of', () => {
    expect(parseLogisticsLoadFilters({ responsable: NO_RESPONSIBLE }).responsible).toBe(
      NO_RESPONSIBLE,
    );
  });

  it('swaps a range written backwards', () => {
    const filters = parseLogisticsLoadFilters({ desde: '2026-12-31', hasta: '2026-12-01' });
    expect([filters.from, filters.to]).toEqual(['2026-12-01', '2026-12-31']);
  });
});

describe('parseFilterDate', () => {
  it('takes only real calendar dates', () => {
    expect(parseFilterDate('2028-02-29')).toBe('2028-02-29');
    expect(parseFilterDate('2026-02-29')).toBeNull();
    expect(parseFilterDate('2026-13-01')).toBeNull();
    expect(parseFilterDate(undefined)).toBeNull();
  });
});

describe('logisticsLoadFilterParams', () => {
  it('leaves out what is not set', () => {
    const filters = parseLogisticsLoadFilters({ etapa: 'published', origen: 'Apodaca' });
    expect(logisticsLoadFilterParams(filters)).toEqual({ etapa: 'published', origen: 'Apodaca' });
    expect(hasLoadFilters(filters)).toBe(true);
  });

  it('keeps the urgent quote filter in the params', () => {
    const filters = parseLogisticsLoadFilters({ urgente: '1' });
    expect(logisticsLoadFilterParams(filters)).toEqual({ urgente: '1' });
  });
});

describe('sortLoadsByUrgency', () => {
  const load = (
    id: string,
    urgentQuoteRequestedAt: string | null,
    uncoveredWithin48h: boolean,
  ) => ({ id, urgentQuoteRequestedAt, uncoveredWithin48h });

  it('puts urgent quote requests before 48h loads and those before the rest', () => {
    const sorted = sortLoadsByUrgency([
      load('normal', null, false),
      load('48h', null, true),
      load('urgent', '2026-12-01T10:00:00Z', false),
    ]);
    expect(sorted.map((l) => l.id)).toEqual(['urgent', '48h', 'normal']);
  });

  it('puts an urgent quote on a 48h load before a plain 48h load', () => {
    const sorted = sortLoadsByUrgency([load('48h', null, true), load('both', '2026-12-01T10:00:00Z', true)]);
    expect(sorted.map((l) => l.id)).toEqual(['both', '48h']);
  });

  it('orders urgent requests by the oldest request first', () => {
    const sorted = sortLoadsByUrgency([
      load('late', '2026-12-02T10:00:00Z', false),
      load('early', '2026-12-01T10:00:00Z', false),
    ]);
    expect(sorted.map((l) => l.id)).toEqual(['early', 'late']);
  });

  it('keeps the original order inside the same priority', () => {
    const sorted = sortLoadsByUrgency([
      load('a', null, false),
      load('b', null, false),
      load('c', null, false),
    ]);
    expect(sorted.map((l) => l.id)).toEqual(['a', 'b', 'c']);
  });

  it('does not mutate the input', () => {
    const input = [load('normal', null, false), load('urgent', '2026-12-01T10:00:00Z', false)];
    sortLoadsByUrgency(input);
    expect(input.map((l) => l.id)).toEqual(['normal', 'urgent']);
  });
});
