import { strFromU8, unzipSync } from 'fflate';
import { resolveFinancePeriod } from '@transport/shared';
import { describe, expect, it } from 'vitest';

import {
  csvCell,
  financeSheets,
  reasonLabel,
  sheetToCsv,
  type FinanceReportData,
} from './finance-export';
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
      counterpartyName: 'Cliente A',
      dueOn: '2026-12-10',
      daysOverdue: 10,
      agingBucket: '1_30',
      openCents: 400_000,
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

  it('has the twelve sheets, in the order they are read', () => {
    expect(sheets.map((sheet) => sheet.name)).toEqual([
      'Resumen',
      'Devengado',
      'Flujo',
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
    const expenses = JSON.stringify(sheets[4]?.rows);
    expect(expenses).toContain('Combustible');
    expect(expenses).toContain('Por pagar');
    const budget = JSON.stringify(sheets[6]?.rows);
    expect(budget).toContain('Meta de ingresos');
    expect(budget).toContain('Combustible');
  });

  it('counts deliveries, cancellations and the loads cancelled before a trip', () => {
    const deliveries = JSON.stringify(sheets[11]?.rows);
    expect(deliveries).toContain('A solicitud del transportista');
    expect(deliveries).toContain('Cargas canceladas antes de contratar');
    expect(deliveries).toContain('"percent"');
  });

  it('builds a workbook out of them', () => {
    const files = unzipSync(buildXlsx(sheets));
    expect(Object.keys(files)).toContain('xl/worksheets/sheet12.xml');
    expect(strFromU8(files['xl/workbook.xml'] ?? new Uint8Array())).toContain('Por transportista');
  });

  it('narrows the title to the client when one is chosen', () => {
    const narrowed = financeSheets({ ...data, client: 'Cliente A' });
    expect(JSON.stringify(narrowed[0]?.rows)).toContain('Cliente A');
  });
});

/** Minimal RFC 4180 parser, enough to read back what the serializer writes. */
function parseCsv(text: string): string[][] {
  const records: string[][] = [];
  let record: string[] = [];
  let field = '';
  let quoted = false;
  for (let i = 0; i < text.length; i += 1) {
    const char = text[i];
    if (quoted) {
      if (char === '"' && text[i + 1] === '"') {
        field += '"';
        i += 1;
      } else if (char === '"') {
        quoted = false;
      } else {
        field += char;
      }
    } else if (char === '"') {
      quoted = true;
    } else if (char === ',') {
      record.push(field);
      field = '';
    } else if (char === '\r' && text[i + 1] === '\n') {
      record.push(field);
      records.push(record);
      record = [];
      field = '';
      i += 1;
    } else if (char === '\n') {
      record.push(field);
      records.push(record);
      record = [];
      field = '';
    } else {
      field += char;
    }
  }
  if (field !== '' || record.length > 0) {
    record.push(field);
    records.push(record);
  }
  return records;
}

describe('csvCell', () => {
  it('leaves plain text alone', () => {
    expect(csvCell('Monterrey')).toBe('Monterrey');
  });

  it('quotes commas, doubles quotes and keeps line breaks inside the quotes', () => {
    expect(csvCell('Pérez, S.A.')).toBe('"Pérez, S.A."');
    expect(csvCell('Dijo "hola"')).toBe('"Dijo ""hola"""');
    expect(csvCell('línea 1\nlínea 2')).toBe('"línea 1\nlínea 2"');
  });

  it.each(['=SUM(A1)', '+52 81 1234', '-10', '@cmd', '\t=1+1'])(
    'neutralizes the formula prefix in %j',
    (value) => {
      const out = csvCell(value);
      const unquoted = out.startsWith('"') ? out.slice(1) : out;
      expect(unquoted.startsWith("'")).toBe(true);
    },
  );

  it('keeps accents intact', () => {
    expect(csvCell('Guadalajara – Diésel ñ')).toBe('Guadalajara – Diésel ñ');
  });
});

describe('sheetToCsv', () => {
  const sheets = financeSheets(data);

  it('starts with a UTF-8 BOM so Sheets and Excel read the accents', () => {
    for (const sheet of sheets) {
      expect(sheetToCsv(sheet).startsWith('\uFEFF')).toBe(true);
    }
  });

  it('writes accents as they are', () => {
    const csv = sheetToCsv(sheets[4]!);
    expect(csv).toContain('Diésel');
    expect(sheetToCsv(sheets[0]!)).toContain('diciembre de 2026');
  });

  it('has the same rows and columns as the sheet in the XLSX', () => {
    for (const sheet of sheets) {
      const parsed = parseCsv(sheetToCsv(sheet).replace(/^\uFEFF/, ''));
      expect(parsed.length).toBe(sheet.rows.length);
      sheet.rows.forEach((row, index) => {
        expect(parsed[index]?.length).toBe(row.length);
      });
    }
  });

  it('does not let a text value start a formula', () => {
    const hostile = financeSheets({
      ...data,
      expenses: [
        {
          id: 'e2',
          spentOn: '2026-12-06',
          amountCents: 100,
          kind: 'fuel',
          description: '=HYPERLINK("http://evil.test","x")',
          tripId: null,
          paidOn: null,
        },
      ],
    });
    const parsed = parseCsv(sheetToCsv(hostile[4]!).replace(/^\uFEFF/, ''));
    const cells = parsed.flat();
    expect(cells.some((cell) => cell.startsWith('='))).toBe(false);
    expect(cells.some((cell) => cell.startsWith("'=HYPERLINK"))).toBe(true);
  });
});

describe('reasonLabel', () => {
  it('uses the words of the app, and a fallback for no reason or an unknown one', () => {
    expect(reasonLabel('accident')).toBe('Accidente');
    expect(reasonLabel('')).toBe('Sin motivo');
    expect(reasonLabel('zzz')).toBe('zzz');
  });
});
