import type { XlsxCell, XlsxSheet } from './xlsx';

// A sheet of the Excel as a CSV that Google Sheets imports (Y1). Amounts are
// plain numbers in pesos with a point and two decimals (no "$", no thousands
// separator) and days are YYYY-MM-DD, which Sheets reads the same in any locale.

export const CSV_MIME = 'text/csv; charset=utf-8';

/**
 * The file starts with a byte order mark on purpose: it says "UTF-8" to who
 * opens it. Sheets reads the accents with or without it (Excel's own "CSV
 * UTF-8" carries one), but Excel, on a double click, breaks them without it.
 */
const BOM = '\uFEFF';

/**
 * Text a spreadsheet could run as a formula: it starts with = + - @ (or their
 * full-width forms), also after spaces, or with a tab or a line break (OWASP,
 * "CSV Injection"). People type the names and descriptions; nobody types a formula.
 */
const FORMULA = /^(?:[\t\r\n]|\s*[=+\-@＝＋－＠])/u;

function textField(text: string): string {
  const safe = FORMULA.test(text) ? `'${text}` : text;
  // ; and tab too: Sheets guesses the separator from the file.
  return /[",;\t\r\n]|^\s|\s$/u.test(safe) ? `"${safe.replaceAll('"', '""')}"` : safe;
}

function field(cell: XlsxCell): string {
  if (cell === null) return '';
  if (typeof cell === 'string') return textField(cell);
  // Figures are ours, not typed text: a negative one keeps its minus and stays a number.
  if (typeof cell === 'number') return Number.isFinite(cell) ? String(cell) : '';
  switch (cell.kind) {
    case 'money':
      return (cell.cents / 100).toFixed(2);
    case 'percent':
      return cell.bps === null ? '' : `${(cell.bps / 100).toFixed(2)}%`;
    case 'day':
      return cell.iso;
    case 'bold':
      return textField(cell.text);
  }
}

/** The rows of a sheet as the text of a CSV file (RFC 4180: commas, CRLF). */
export function sheetCsv(sheet: XlsxSheet): string {
  return BOM + sheet.rows.map((row) => `${row.map(field).join(',')}\r\n`).join('');
}
