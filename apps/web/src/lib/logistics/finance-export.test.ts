import { strFromU8, unzipSync } from 'fflate';
import {
  groupOpenItems,
  groupProfit,
  resolveFinancePeriod,
  summarizeOpenItems,
} from '@transport/shared';
import { describe, expect, it } from 'vitest';

import { financeCsv, financeSheets, reasonLabel, type FinanceReportData } from './finance-export';
import { FINANCE_CSV_TABLES, type FinanceCsvTable } from './finance-url';
import { buildXlsx } from './xlsx';

const period = resolveFinancePeriod({ anio: '2026', mes: '12' }, '2026-12-20');

const data: FinanceReportData = {
  period,
  months: ['2026-12-01'],
  budgetMonth: '2026-12-01',
  client: null,
  accrual: [
    {
      month: '2026-12-01',
      revenueCents: 1_000_000,
      carrierCostCents: 700_000,
      tripExpensesCents: 50_000,
      marginCents: 250_000,
      marginBps: 2500,
      operatingCents: 20_000,
      fixedCents: 30_000,
      uafirCents: 200_000,
      uafirCumulativeCents: 200_000,
      netResultCents: 180_000,
    },
  ],
  cash: [
    {
      month: '2026-12-01',
      collectedCents: 500_000,
      carrierPaidCents: 300_000,
      expensesPaidCents: 10_000,
      fixedPaidCents: 0,
      netCents: 190_000,
      netCumulativeCents: 190_000,
    },
  ],
  openItems: [
    {
      kind: 'receivable',
      counterpartyId: 'c1',
      counterpartyName: 'Cliente A',
      dueOn: '2026-12-10',
      daysOverdue: 10,
      agingBucket: '1_30',
      openCents: 400_000,
      held: false,
    },
  ],
  expenses: [
    {
      id: 'e1',
      spentOn: '2026-12-05',
      amountCents: 12_345,
      kind: 'fuel',
      description: 'Diésel',
      tripId: null,
      paidOn: null,
    },
  ],
  fixedCosts: [
    {
      id: 'f1',
      name: 'Renta',
      kind: 'rent',
      amountCents: 30_000,
      startsOn: '2026-01-01',
      endsOn: null,
    },
  ],
  budget: [
    { kind: 'revenue', budgetCents: 2_000_000, actualCents: 1_000_000, varianceCents: -1_000_000 },
    { kind: 'fuel', budgetCents: null, actualCents: 12_345, varianceCents: null },
  ],
  trips: [
    {
      tripId: 't1',
      loadId: 'l1',
      originCity: 'Monterrey',
      destinationCity: 'Guadalajara',
      shipperName: 'Cliente A',
      carrierName: 'Transportes X',
      deliveredAt: '2026-12-03T18:00:00Z',
      revenueCents: 1_000_000,
      carrierCostCents: 700_000,
      tripExpensesCents: 50_000,
      marginCents: 250_000,
      marginBps: 2500,
    },
  ],
  outcomes: {
    trips: [
      { deliveredAt: '2026-12-03T18:00:00Z', cancelledAt: null, reasonCode: null },
      { deliveredAt: null, cancelledAt: '2026-12-04T18:00:00Z', reasonCode: 'carrier_request' },
    ],
    loadsCancelled: 2,
  },
};

describe('financeSheets', () => {
  const sheets = financeSheets(data);

  it('has the thirteen sheets, in the order they are read', () => {
    expect(sheets.map((sheet) => sheet.name)).toEqual([
      'Resumen',
      'Devengado',
      'Flujo',
      'Saldos por empresa',
      'Por cobrar y pagar',
      'Gastos',
      'Costos fijos',
      'Presupuesto',
      'Viajes',
      'Por cliente',
      'Por transportista',
      'Por ruta',
      'Entregas',
    ]);
  });

  it('prints the same figures the screen reads', () => {
    const summary = JSON.stringify(sheets[0]?.rows);
    expect(summary).toContain('"cents":1000000');
    expect(summary).toContain('"bps":2500');
    expect(summary).toContain('diciembre de 2026');
    // Receivables, with the overdue one apart.
    expect(summary).toContain('"cents":400000');
  });

  it('names the types and the revenue target in Spanish', () => {
    const expenses = JSON.stringify(sheets[5]?.rows);
    expect(expenses).toContain('Combustible');
    expect(expenses).toContain('Por pagar');
    const budget = JSON.stringify(sheets[7]?.rows);
    expect(budget).toContain('Meta de ingresos');
    expect(budget).toContain('Combustible');
  });

  it('counts deliveries, cancellations and the loads cancelled before a trip', () => {
    const deliveries = JSON.stringify(sheets[12]?.rows);
    expect(deliveries).toContain('A solicitud del transportista');
    expect(deliveries).toContain('Cargas canceladas antes de contratar');
    expect(deliveries).toContain('"percent"');
  });

  it('builds a workbook out of them', () => {
    const files = unzipSync(buildXlsx(sheets));
    expect(Object.keys(files)).toContain('xl/worksheets/sheet13.xml');
    expect(strFromU8(files['xl/workbook.xml'] ?? new Uint8Array())).toContain('Por transportista');
  });

  it('narrows the title to the client when one is chosen', () => {
    const narrowed = financeSheets({ ...data, client: 'Cliente A' });
    expect(JSON.stringify(narrowed[0]?.rows)).toContain('Cliente A');
  });
});

/** The rows of a CSV, read back as a spreadsheet would (RFC 4180). */
function readCsv(text: string): string[][] {
  const rows: string[][] = [[]];
  const cell = /("(?:[^"]|"")*"|[^,\r\n]*)(,|\r\n|$)/gu;
  for (const [, raw = '', end] of text.replace(/^\uFEFF/u, '').matchAll(cell)) {
    rows.at(-1)?.push(raw.startsWith('"') ? raw.slice(1, -1).replaceAll('""', '"') : raw);
    if (end === '\r\n') rows.push([]);
    if (end === '') break;
  }
  return rows.slice(0, -1);
}

/** The numbers of a column of a sheet, read from the XML of the built .xlsx. */
function xlsxColumn(files: Record<string, Uint8Array>, sheet: number, letter: string): number[] {
  const xml = strFromU8(files[`xl/worksheets/sheet${sheet}.xml`] ?? new Uint8Array());
  const cells = new RegExp(`<c r="${letter}\\d+"[^>]*><v>([^<]+)</v>`, 'gu');
  return [...xml.matchAll(cells)].map((match) => Number(match[1]));
}

const total = (values: readonly number[]) => values.reduce((sum, value) => sum + value, 0);

describe('financeCsv', () => {
  // Odd cents, a loss, a company typed as a formula and two with the same name.
  const evil = '=IMPORTXML("http://x","//a")';
  const [trip] = data.trips;
  const [open] = data.openItems;
  if (!trip || !open) throw new Error('The fixture has a trip and an open item');
  const full: FinanceReportData = {
    ...data,
    openItems: [
      { ...open, openCents: 400_001 },
      { ...open, openCents: 99, daysOverdue: 0, agingBucket: 'not_due' },
      { ...open, counterpartyId: 'c2', openCents: 12_345 },
      { ...open, counterpartyId: 'c3', counterpartyName: evil, openCents: 7 },
      { ...open, kind: 'payable', counterpartyId: 'p1', openCents: 300_003, held: true },
      { ...open, kind: 'payable', counterpartyId: 'p1', openCents: 1, daysOverdue: 0 },
    ],
    trips: [
      trip,
      { ...trip, tripId: 't2', revenueCents: 100_010, marginCents: -649_990, marginBps: -64_993 },
      {
        ...trip,
        tripId: 't3',
        carrierName: 'Fletes, "Norte"',
        deliveredAt: '2026-12-05T03:00:00Z',
      },
    ],
  };
  const sheets = financeSheets(full);
  const files = unzipSync(buildXlsx(sheets));
  const rows = (table: FinanceCsvTable) => readCsv(financeCsv(full, table));
  const column = (table: FinanceCsvTable, index: number) =>
    rows(table)
      .slice(1)
      .map((row) => Number(row[index]));
  const sheetNumber = (name: string) => sheets.findIndex((sheet) => sheet.name === name) + 1;

  it('adds up to the Excel and to the screen: balances and open items', () => {
    const summary = summarizeOpenItems(full.openItems);
    const screen = (['receivable', 'payable'] as const).flatMap((kind) =>
      groupOpenItems(full.openItems, kind),
    );
    const pesos = (summary.receivableCents + summary.payableCents) / 100;
    expect(total(column('balances', 5))).toBeCloseTo(pesos, 6);
    expect(total(column('open', 5))).toBeCloseTo(pesos, 6);
    expect(column('balances', 5)).toEqual(screen.map((row) => row.balanceCents / 100));
    expect(column('balances', 3)).toEqual(screen.map((row) => row.overdueCents / 100));
    expect(column('balances', 5)).toEqual(
      xlsxColumn(files, sheetNumber('Saldos por empresa'), 'F'),
    );
    expect(column('balances', 3)).toEqual(
      xlsxColumn(files, sheetNumber('Saldos por empresa'), 'D'),
    );
    expect(column('open', 5)).toEqual(xlsxColumn(files, sheetNumber('Por cobrar y pagar'), 'F'));
  });

  it('adds up to the Excel and to the screen: trips, losses included', () => {
    const screen = groupProfit(full.trips, 'client');
    const viajes = sheetNumber('Viajes');
    expect(column('trips', 7)).toContain(-6499.9);
    expect(total(column('trips', 7))).toBeCloseTo(total(screen.map((g) => g.marginCents)) / 100, 6);
    expect(total(column('trips', 4))).toBeCloseTo(
      total(screen.map((g) => g.revenueCents)) / 100,
      6,
    );
    expect(column('trips', 4)).toEqual(xlsxColumn(files, viajes, 'E'));
    expect(column('trips', 7)).toEqual(xlsxColumn(files, viajes, 'H'));
  });

  it('gives every offered table one heading and rows of its width, with ISO days', () => {
    for (const table of FINANCE_CSV_TABLES) {
      const all = rows(table);
      expect(all.length, table).toBeGreaterThan(1);
      expect(new Set(all.map((row) => row.length)).size, table).toBe(1);
      // No two columns share a name: a pivot table could not tell them apart.
      expect(new Set(all[0]).size, table).toBe(all[0]?.length);
    }
    expect(rows('open')[1]?.[2]).toBe('2026-12-10');
    expect(rows('expenses')[1]?.[0]).toBe('2026-12-05');
    expect(rows('accrual')[1]?.[0]).toBe('2026-12-01');
    // Delivered on the 4th at 9 pm in Mexico City, already the 5th in UTC.
    expect(rows('trips')[3]?.[3]).toBe('2026-12-04');
    expect(rows('trips')[3]?.[2]).toBe('Fletes, "Norte"');
  });

  it('leaves no company name as a formula, and keeps it in the Excel as typed', () => {
    const names = rows('balances').map((row) => row[1]);
    expect(names).toContain(`'${evil}`);
    expect(names).not.toContain(evil);
    expect(JSON.stringify(sheets[3]?.rows)).toContain('"=IMPORTXML');
  });

  it('is only the heading when there is nothing', () => {
    expect(readCsv(financeCsv({ ...full, openItems: [] }, 'balances'))).toEqual([
      ['Tipo', 'Empresa', 'Viajes', 'Vencido', 'Retenido', 'Saldo'],
    ]);
  });
});

describe('reasonLabel', () => {
  it('uses the words of the app, and a fallback for no reason or an unknown one', () => {
    expect(reasonLabel('accident')).toBe('Accidente');
    expect(reasonLabel('')).toBe('Sin motivo');
    expect(reasonLabel('zzz')).toBe('zzz');
  });
});
