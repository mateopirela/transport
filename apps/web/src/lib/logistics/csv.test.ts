import { describe, expect, it } from 'vitest';

import { sheetCsv } from './csv';
import { bold, day, money, percent, type XlsxCell } from './xlsx';

const line = (...row: XlsxCell[]) => sheetCsv({ name: 'x', rows: [row] }).slice(1);

describe('sheetCsv', () => {
  it('starts with one byte order mark and ends its lines with CRLF', () => {
    const csv = sheetCsv({ name: 'x', rows: [[bold('Descripción')], ['Nómina']] });
    expect(csv).toBe('\uFEFFDescripción\r\nNómina\r\n');
    expect([...new TextEncoder().encode(csv).slice(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
  });

  it('writes amounts as plain numbers, negative ones too', () => {
    expect(line(money(123_456_789), money(-5_005), money(0), money(-1))).toBe(
      '1234567.89,-50.05,0.00,-0.01\r\n',
    );
    // The largest amount the database takes, and a sum past it, keep their cents.
    expect(line(money(100_000_000_001), money(9_999_999_999_999))).toBe(
      '1000000000.01,99999999999.99\r\n',
    );
  });

  it('writes counts, percentages, days and empty cells', () => {
    expect(line(3, percent(-1250), percent(null), day('2026-12-05', '5 dic 2026'), null)).toBe(
      '3,-12.50%,,2026-12-05,\r\n',
    );
  });

  it('quotes a separator, a quote, a line break and spaces at the edges', () => {
    expect(line('Aceros, S.A.', 'La "Norteña"', 'a\nb', 'a;b', ' x ')).toBe(
      '"Aceros, S.A.","La ""Norteña""","a\nb","a;b"," x "\r\n',
    );
  });

  it.each([
    ['=1+1', "'=1+1"],
    ['+52 81', "'+52 81"],
    ['-2+3', "'-2+3"],
    ['@SUM(A1)', "'@SUM(A1)"],
    ['＝1+1', "'＝1+1"],
    ['  =1+1', "'  =1+1"],
    ['\t=1+1', '"\'\t=1+1"'],
    ['\r=1+1', '"\'\r=1+1"'],
    ['\n=1+1', '"\'\n=1+1"'],
    ['=HYPERLINK("http://x","y")', '"\'=HYPERLINK(""http://x"",""y"")"'],
  ])('never leaves %j as a formula', (text, expected) => {
    expect(line(text)).toBe(`${expected}\r\n`);
    expect(line(bold(text))).toBe(`${expected}\r\n`);
  });

  it('leaves alone the text that only holds those characters', () => {
    expect(line('Monterrey → Guadalajara', 'Fletes A-B', 'a=b')).toBe(
      'Monterrey → Guadalajara,Fletes A-B,a=b\r\n',
    );
  });
});
