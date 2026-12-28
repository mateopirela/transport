import { strFromU8, unzipSync } from 'fflate';
import { describe, expect, it } from 'vitest';

import { bold, buildXlsx, columnName, money, percent, sheetName } from './xlsx';

function read(bytes: Uint8Array): Record<string, string> {
  return Object.fromEntries(
    Object.entries(unzipSync(bytes)).map(([name, data]) => [name, strFromU8(data)]),
  );
}

describe('columnName', () => {
  it('counts like a spreadsheet', () => {
    expect([0, 1, 25, 26, 27, 51, 52, 701, 702].map(columnName)).toEqual([
      'A',
      'B',
      'Z',
      'AA',
      'AB',
      'AZ',
      'BA',
      'ZZ',
      'AAA',
    ]);
  });
});

describe('sheetName', () => {
  it('drops the characters Excel refuses and cuts to 31', () => {
    expect(sheetName('Ingresos: [2026]/a?')).toBe('Ingresos 2026 a');
    expect(sheetName('x'.repeat(40))).toHaveLength(31);
    expect(sheetName('   ')).toBe('Hoja');
    expect(sheetName("'Historia'")).toBe('Historia');
  });

  it('makes repeated names unique, ignoring case, inside 31 characters', () => {
    expect(sheetName('Gastos', ['gastos'])).toBe('Gastos 2');
    expect(sheetName('Gastos', ['Gastos', 'Gastos 2'])).toBe('Gastos 3');
    const long = 'y'.repeat(31);
    expect(sheetName(long, [long])).toHaveLength(31);
  });
});

describe('buildXlsx', () => {
  it('writes a valid package with one part per sheet', () => {
    const parts = read(
      buildXlsx([
        { name: 'Resumen', rows: [[bold('Mes'), bold('Ingresos')]] },
        { name: 'Gastos', rows: [] },
      ]),
    );
    expect(Object.keys(parts).sort()).toEqual([
      '[Content_Types].xml',
      '_rels/.rels',
      'xl/_rels/workbook.xml.rels',
      'xl/styles.xml',
      'xl/workbook.xml',
      'xl/worksheets/sheet1.xml',
      'xl/worksheets/sheet2.xml',
    ]);
    expect(parts['xl/workbook.xml']).toContain('<sheet name="Resumen" sheetId="1" r:id="rId1"/>');
    expect(parts['xl/workbook.xml']).toContain('<sheet name="Gastos" sheetId="2" r:id="rId2"/>');
    expect(parts['[Content_Types].xml']).toContain('/xl/worksheets/sheet2.xml');
    expect(parts['xl/_rels/workbook.xml.rels']).toContain('Id="rId3"');
  });

  it('writes amounts as pesos with a money style, percentages as fractions', () => {
    const sheet = read(
      buildXlsx([{ name: 'A', rows: [[money(123_456), percent(1250), percent(null), 7, null]] }]),
    )['xl/worksheets/sheet1.xml'];
    expect(sheet).toContain('<c r="A1" s="2"><v>1234.56</v></c>');
    expect(sheet).toContain('<c r="B1" s="3"><v>0.125</v></c>');
    expect(sheet).not.toContain('r="C1"');
    expect(sheet).toContain('<c r="D1"><v>7</v></c>');
  });

  it('keeps text as text, escaped, and never as a formula', () => {
    const sheet = read(
      buildXlsx([
        {
          name: 'A',
          rows: [['=HYPERLINK("http://x")', 'Tom & <Jerry>', bold('Total \u0001')]],
        },
      ]),
    )['xl/worksheets/sheet1.xml'];
    expect(sheet).toContain('t="inlineStr"');
    expect(sheet).not.toContain('<f>');
    expect(sheet).toContain('=HYPERLINK(&quot;http://x&quot;)');
    expect(sheet).toContain('Tom &amp; &lt;Jerry&gt;');
    expect(sheet).toContain('Total </t>');
    expect(sheet).toContain('s="1"');
  });

  it('skips numbers that are not finite and refuses a workbook without sheets', () => {
    const sheet = read(buildXlsx([{ name: 'A', rows: [[Number.NaN, Infinity]] }]))[
      'xl/worksheets/sheet1.xml'
    ];
    expect(sheet).not.toContain('<c ');
    expect(() => buildXlsx([])).toThrow(RangeError);
  });

  it('escapes and de-duplicates the names in the workbook', () => {
    const workbook = read(
      buildXlsx([
        { name: 'Por cliente', rows: [] },
        { name: 'por cliente', rows: [] },
      ]),
    )['xl/workbook.xml'];
    expect(workbook).toContain('name="Por cliente"');
    expect(workbook).toContain('name="por cliente 2"');
  });
});
