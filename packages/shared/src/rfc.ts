// RFC (Registro Federal de Contribuyentes).
// Persona moral: 3 letters + YYMMDD + 3-char homoclave = 12 characters.
// Persona física: 4 letters + YYMMDD + 3-char homoclave = 13 characters.
//
// A company registers with its RFC in any format (D58-E1): the forms and
// register_company only normalize it. These checks tell the admin which RFCs
// to review (rfcReviewIssue) and back the signals of a constancia.

export type RfcKind = 'moral' | 'fisica';

export type RfcIssue = 'format' | 'date' | 'generic';

export type RfcResult = { ok: true; rfc: string; kind: RfcKind } | { ok: false; issue: RfcIssue };

const RFC_PATTERN = /^([A-ZÑ&]{3,4})(\d{2})(\d{2})(\d{2})([A-Z\d]{2}[A\d])$/u;

/** SAT generic RFCs (público en general, extranjeros): not a real taxpayer. */
const GENERIC_RFCS = new Set(['XAXX010101000', 'XEXX010101000']);

/** Uppercases and strips spaces and dashes, as people often type them. */
export function normalizeRfc(input: string): string {
  return input.toUpperCase().replace(/[\s-]/gu, '');
}

function isValidRfcDate(yy: number, mm: number, dd: number): boolean {
  if (mm < 1 || mm > 12 || dd < 1) return false;
  // The century is ambiguous; YY divisible by 4 is a leap year in both
  // 19YY and 20YY (1900 is the only exception, and 2000 covers YY = 00).
  const febDays = yy % 4 === 0 ? 29 : 28;
  const daysInMonth = [31, febDays, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][mm - 1] ?? 0;
  return dd <= daysInMonth;
}

/**
 * Validates structure and embedded date. The check digit is apart
 * (hasValidRfcCheckDigit): some older RFCs do not satisfy it.
 */
export function parseRfc(input: string): RfcResult {
  const rfc = normalizeRfc(input);
  const match = RFC_PATTERN.exec(rfc);
  if (!match) return { ok: false, issue: 'format' };
  if (GENERIC_RFCS.has(rfc)) return { ok: false, issue: 'generic' };
  const [, , yy, mm, dd] = match;
  if (!isValidRfcDate(Number(yy), Number(mm), Number(dd))) return { ok: false, issue: 'date' };
  return { ok: true, rfc, kind: rfc.length === 12 ? 'moral' : 'fisica' };
}

export function isValidRfc(input: string, kind?: RfcKind): boolean {
  const result = parseRfc(input);
  return result.ok && (kind === undefined || result.kind === kind);
}

/** Longest RFC a company may register (companies_rfc_normalized). */
export const RFC_MAX_LENGTH = 30;

const CHECK_DIGIT_ALPHABET = '0123456789ABCDEFGHIJKLMN&OPQRSTUVWXYZ Ñ';

/**
 * The SAT check digit (módulo 11) of an RFC, computed from every character
 * but the last. Mirrored by public.rfc_check_digit_ok.
 */
export function rfcCheckDigit(rfc: string): string {
  // Personas morales are padded to 13 characters with a leading space.
  const padded = rfc.padStart(13, ' ');
  let sum = 0;
  for (let i = 0; i < 12; i++) {
    sum += CHECK_DIGIT_ALPHABET.indexOf(padded.charAt(i)) * (13 - i);
  }
  const remainder = sum % 11;
  return remainder === 0 ? '0' : remainder === 1 ? 'A' : String(11 - remainder);
}

/** Whether a structurally valid RFC carries its check digit. */
export function hasValidRfcCheckDigit(input: string): boolean {
  const result = parseRfc(input);
  return result.ok && result.rfc.slice(-1) === rfcCheckDigit(result.rfc);
}

/**
 * Why the admin should review a company's RFC (D58-E1), or null when it has
 * the shape of the SAT, its check digit and the length of its person type:
 * `format` (shape, date or a generic RFC), `checkDigit`, or `personType` (12
 * characters is a persona moral, 13 a física, and the company chose the other).
 */
export type RfcReviewIssue = 'format' | 'checkDigit' | 'personType';

export function rfcReviewIssue(input: string, personType?: RfcKind): RfcReviewIssue | null {
  const result = parseRfc(input);
  if (!result.ok) return 'format';
  if (result.rfc.slice(-1) !== rfcCheckDigit(result.rfc)) return 'checkDigit';
  if (personType && result.kind !== personType) return 'personType';
  return null;
}
