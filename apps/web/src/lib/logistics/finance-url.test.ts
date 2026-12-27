import { describe, expect, it } from 'vitest';

import {
  FINANCE_CSV_TABLES,
  financeCsvTable,
  financeFileHref,
  financeHref,
  financeKindFilter,
  financeViewFromParam,
  firstParam,
  validYearParam,
} from './finance-url';

describe('financeHref', () => {
  it('is the plain route without filters and leaves the panel implicit', () => {
    expect(financeHref()).toBe('/logistica/finanzas');
    expect(financeHref({ view: 'panel' })).toBe('/logistica/finanzas');
  });

  it('carries the view and the filters, encoded', () => {
    expect(
      financeHref({
        view: 'expenses',
        year: '2026',
        month: 'todo',
        client: 'Aceros & Hijos',
        kind: 'fuel',
      }),
    ).toBe(
      '/logistica/finanzas?vista=gastos&anio=2026&mes=todo&cliente=Aceros+%26+Hijos&tipo=fuel',
    );
    expect(financeHref({ view: 'expenses', expense: 'abc' })).toBe(
      '/logistica/finanzas?vista=gastos&gasto=abc',
    );
  });

  it('has its own address for the payments to authorize (M1)', () => {
    expect(financeHref({ view: 'payments' })).toBe('/logistica/finanzas?vista=pagos');
  });

  it('carries the search and the pages of Cobros y pagos, without the first ones (M1b)', () => {
    expect(financeHref({ view: 'movements', page: 1, recordedPage: 1 })).toBe(
      '/logistica/finanzas?vista=cobros',
    );
    expect(
      financeHref({ view: 'movements', search: 'Aceros', page: 2, recordedPage: 3, saved: true }),
    ).toBe('/logistica/finanzas?vista=cobros&buscar=Aceros&pagina=2&hoja=3&registrado=1');
    expect(financeViewFromParam('cobros')).toBe('movements');
  });

  it('leaves out what is empty', () => {
    expect(financeHref({ year: '', client: undefined })).toBe('/logistica/finanzas');
  });
});

describe('address parameters', () => {
  it('reads the view, falling back to the panel', () => {
    expect(financeViewFromParam('presupuesto')).toBe('budget');
    expect(financeViewFromParam('reportes')).toBe('reports');
    expect(financeViewFromParam('pagos')).toBe('payments');
    expect(financeViewFromParam('otra')).toBe('panel');
    expect(financeViewFromParam(undefined)).toBe('panel');
  });

  it('takes the first value of a repeated parameter', () => {
    expect(firstParam(['a', 'b'])).toBe('a');
    expect(firstParam('')).toBeUndefined();
    expect(firstParam(undefined)).toBeUndefined();
  });

  it('accepts only known expense types', () => {
    expect(financeKindFilter('fuel')).toBe('fuel');
    expect(financeKindFilter('fixed_payment')).toBe('fixed_payment');
    expect(financeKindFilter('revenue')).toBeNull();
    expect(financeKindFilter('x')).toBeNull();
    expect(financeKindFilter(undefined)).toBeNull();
  });

  it('accepts only years the filters offer', () => {
    expect(validYearParam('2026', 2026)).toBe('2026');
    expect(validYearParam('2027', 2026)).toBe('2027');
    expect(validYearParam('2028', 2026)).toBeUndefined();
    expect(validYearParam('2019', 2026)).toBeUndefined();
    expect(validYearParam('26', 2026)).toBeUndefined();
  });
});

describe('financeFileHref', () => {
  const filters = new URLSearchParams({ anio: '2026', mes: '12', cliente: 'Aceros & Hijos' });

  it('gives the CSV the same filters as the Excel, and leaves them untouched', () => {
    const base = '/logistica/finanzas/exportar?anio=2026&mes=12&cliente=Aceros+%26+Hijos';
    expect(financeFileHref(filters)).toBe(base);
    expect(financeFileHref(filters, 'trips')).toBe(`${base}&tabla=viajes`);
    expect(filters.has('tabla')).toBe(false);
  });

  it('reads back every table it writes, and nothing else', () => {
    for (const table of FINANCE_CSV_TABLES) {
      const param = new URL(financeFileHref(filters, table), 'http://x').searchParams.get('tabla');
      expect(financeCsvTable(param ?? '')).toBe(table);
    }
    for (const other of ['', 'balances', 'presupuesto', '__proto__']) {
      expect(financeCsvTable(other)).toBeNull();
    }
  });
});
