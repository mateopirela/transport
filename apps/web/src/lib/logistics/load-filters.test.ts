import { describe, expect, it } from 'vitest';

import {
  hasLoadFilters,
  logisticsLoadFilterParams,
  NO_RESPONSIBLE,
  parseFilterDate,
  parseLogisticsLoadFilters,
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
      urgente: 'yes',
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

  it('keeps the urgent quotes in the links of the list', () => {
    const filters = parseLogisticsLoadFilters({ urgente: ['1', '0'] });
    expect(logisticsLoadFilterParams(filters)).toEqual({ urgente: '1' });
    expect(hasLoadFilters(filters)).toBe(true);
  });
});
