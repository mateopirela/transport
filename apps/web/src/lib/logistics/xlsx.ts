import { strToU8, zipSync } from 'fflate';

// A small .xlsx writer for the reports of Finanzas (L11). A workbook is a zip of
// a few XML parts; text goes inline (no shared strings table), amounts are real
// numbers with a currency format so the sheet can add them up, and nothing here
// is ever read back or evaluated as a formula. fflate does the zip (no other
// dependency).

/** An amount in cents: written in pesos, formatted as money. */
export interface XlsxMoney {
  kind: 'money';
  cents: number;
}
/** Basis points: written as a fraction, formatted as a percentage (empty when null). */
export interface XlsxPercent {
  kind: 'percent';
  bps: number | null;
}
/** A heading or a total: text in bold. */
export interface XlsxBold {
  kind: 'bold';
  text: string;
}
/** A day (or the first day of a month): its words here, "YYYY-MM-DD" in the CSV (csv.ts). */
export interface XlsxDay {
  kind: 'day';
  iso: string;
  text: string;
}
export type XlsxCell = string | number | null | XlsxMoney | XlsxPercent | XlsxBold | XlsxDay;

export interface XlsxSheet {
  name: string;
  rows: readonly (readonly XlsxCell[])[];
}

export const money = (cents: number): XlsxMoney => ({ kind: 'money', cents });
export const percent = (bps: number | null): XlsxPercent => ({ kind: 'percent', bps });
export const bold = (text: string): XlsxBold => ({ kind: 'bold', text });
export const day = (iso: string, text: string): XlsxDay => ({ kind: 'day', iso, text });

export const XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

/** Style ids of styles.xml: 0 plain, 1 bold, 2 money, 3 percent, 4 whole number. */
const STYLE = { bold: 1, money: 2, percent: 3 } as const;

// Characters XML 1.0 cannot carry are dropped.
// eslint-disable-next-line no-control-regex
const INVALID_XML = /[\u0000-\u0008\u000B\u000C\u000E-\u001F￾￿]/gu;

function escapeXml(text: string): string {
  return text
    .replace(INVALID_XML, '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

/** Column letters of a zero-based index: 0 → A, 26 → AA. */
export function columnName(index: number): string {
  let name = '';
  for (let n = index + 1; n > 0; n = Math.floor((n - 1) / 26)) {
    name = String.fromCharCode(65 + ((n - 1) % 26)) + name;
  }
  return name;
}

/** A sheet name Excel accepts: no []:*?/\, at most 31 characters, never empty, unique among `taken`. */
export function sheetName(raw: string, taken: readonly string[] = []): string {
  const base =
    raw
      .replace(/[[\]:*?/\\]/gu, ' ')
      .replace(/\s+/gu, ' ')
      .trim()
      .replace(/^'+|'+$/gu, '')
      .slice(0, 31) || 'Hoja';
  let name = base;
  for (let n = 2; taken.some((other) => other.toLowerCase() === name.toLowerCase()); n += 1) {
    const suffix = ` ${n}`;
    name = base.slice(0, 31 - suffix.length) + suffix;
  }
  return name;
}

function cellXml(cell: XlsxCell, ref: string): string {
  if (cell === null) return '';
  if (typeof cell === 'object' && cell.kind === 'day') return cellXml(cell.text, ref);
  if (typeof cell === 'number') {
    return Number.isFinite(cell) ? `<c r="${ref}"><v>${cell}</v></c>` : '';
  }
  if (typeof cell === 'string') {
    return cell === ''
      ? ''
      : `<c r="${ref}" t="inlineStr"><is><t xml:space="preserve">${escapeXml(cell)}</t></is></c>`;
  }
  if (cell.kind === 'money') {
    return `<c r="${ref}" s="${STYLE.money}"><v>${cell.cents / 100}</v></c>`;
  }
  if (cell.kind === 'percent') {
    return cell.bps === null
      ? ''
      : `<c r="${ref}" s="${STYLE.percent}"><v>${cell.bps / 10_000}</v></c>`;
  }
  return `<c r="${ref}" s="${STYLE.bold}" t="inlineStr"><is><t xml:space="preserve">${escapeXml(cell.text)}</t></is></c>`;
}

function cellWidth(cell: XlsxCell): number {
  if (cell === null) return 0;
  if (typeof cell === 'string') return cell.length;
  if (typeof cell === 'number') return String(cell).length;
  if (cell.kind === 'bold' || cell.kind === 'day') return cell.text.length;
  if (cell.kind === 'money') return (cell.cents / 100).toFixed(2).length + 3;
  return 7;
}

function sheetXml(sheet: XlsxSheet): string {
  const widths: number[] = [];
  const rows = sheet.rows
    .map((row, rowIndex) => {
      const cells = row
        .map((cell, columnIndex) => {
          widths[columnIndex] = Math.max(widths[columnIndex] ?? 0, cellWidth(cell));
          return cellXml(cell, `${columnName(columnIndex)}${rowIndex + 1}`);
        })
        .join('');
      return `<row r="${rowIndex + 1}">${cells}</row>`;
    })
    .join('');
  const cols = widths
    .map(
      (width, index) =>
        `<col min="${index + 1}" max="${index + 1}" width="${Math.min(Math.max(width + 2, 10), 60)}" customWidth="1"/>`,
    )
    .join('');
  return (
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
    (cols ? `<cols>${cols}</cols>` : '') +
    `<sheetData>${rows}</sheetData></worksheet>`
  );
}

const STYLES_XML =
  '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
  '<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
  '<numFmts count="1"><numFmt numFmtId="164" formatCode="&quot;$&quot;#,##0.00;[Red]\\-&quot;$&quot;#,##0.00"/></numFmts>' +
  '<fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts>' +
  '<fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills>' +
  '<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>' +
  '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>' +
  '<cellXfs count="4">' +
  '<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>' +
  '<xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/>' +
  '<xf numFmtId="164" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>' +
  '<xf numFmtId="10" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>' +
  '</cellXfs>' +
  '<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>' +
  '</styleSheet>';

/** The workbook as the bytes of an .xlsx file. */
export function buildXlsx(sheets: readonly XlsxSheet[]): Uint8Array {
  if (sheets.length === 0) throw new RangeError('A workbook needs at least one sheet');
  const names: string[] = [];
  for (const sheet of sheets) names.push(sheetName(sheet.name, names));
  const files: Record<string, Uint8Array> = {
    '[Content_Types].xml': strToU8(
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
        '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
        '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
        '<Default Extension="xml" ContentType="application/xml"/>' +
        '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>' +
        '<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>' +
        sheets
          .map(
            (_, index) =>
              `<Override PartName="/xl/worksheets/sheet${index + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`,
          )
          .join('') +
        '</Types>',
    ),
    '_rels/.rels': strToU8(
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
        '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
        '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>' +
        '</Relationships>',
    ),
    'xl/workbook.xml': strToU8(
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
        '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>' +
        names
          .map(
            (name, index) =>
              `<sheet name="${escapeXml(name)}" sheetId="${index + 1}" r:id="rId${index + 1}"/>`,
          )
          .join('') +
        '</sheets></workbook>',
    ),
    'xl/_rels/workbook.xml.rels': strToU8(
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
        '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
        sheets
          .map(
            (_, index) =>
              `<Relationship Id="rId${index + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${index + 1}.xml"/>`,
          )
          .join('') +
        `<Relationship Id="rId${sheets.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>` +
        '</Relationships>',
    ),
    'xl/styles.xml': strToU8(STYLES_XML),
  };
  sheets.forEach((sheet, index) => {
    files[`xl/worksheets/sheet${index + 1}.xml`] = strToU8(sheetXml(sheet));
  });
  return zipSync(files, { level: 6 });
}
