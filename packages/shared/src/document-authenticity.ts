// Signals that help the admin spot a fake INE or Constancia de Situación
// Fiscal (X1). Advisory only: they check the shape and the internal
// consistency of what the admin types from the document (and the QR the
// uploader read), never contact the INE or the SAT and never approve or
// reject anything; approving stays manual (D10-E1). Each signal has a code
// whose reason, in Spanish, is in copy/document-authenticity.ts. The reviewer
// guide is docs/fuentes/reconocer-documentos.md.
import { csfQrPayload, normalizeCsfQrUrl } from './csf-qr';
import { hasValidRfcCheckDigit, normalizeRfc, parseRfc } from './rfc';
import { toMexicoCityDate } from './verification';

export type SignalSeverity = 'ok' | 'warning' | 'alert';

/** Every signal and how much it weighs. */
const SIGNAL_SEVERITY = {
  // INE
  ine_clave_ok: 'ok',
  ine_clave_invalid: 'alert',
  ine_curp_ok: 'ok',
  ine_curp_invalid: 'alert',
  ine_curp_check_digit: 'alert',
  ine_cic_ok: 'ok',
  ine_cic_invalid: 'alert',
  ine_ocr_ok: 'ok',
  ine_ocr_invalid: 'alert',
  ine_validity_ok: 'ok',
  ine_validity_expired: 'alert',
  ine_validity_invalid: 'alert',
  ine_birthdate_match: 'ok',
  ine_birthdate_mismatch: 'alert',
  ine_sex_match: 'ok',
  ine_sex_mismatch: 'alert',
  ine_state_match: 'ok',
  ine_state_mismatch: 'warning',
  // Constancia de Situación Fiscal
  csf_rfc_ok: 'ok',
  csf_rfc_invalid: 'alert',
  csf_rfc_check_digit: 'warning',
  csf_idcif_ok: 'ok',
  csf_idcif_invalid: 'alert',
  csf_issued_ok: 'ok',
  csf_issued_future: 'alert',
  csf_issued_old: 'warning',
  csf_issued_invalid: 'alert',
  csf_qr_missing: 'warning',
  csf_qr_unexpected: 'warning',
  csf_qr_rfc_match: 'ok',
  csf_qr_rfc_mismatch: 'alert',
  csf_qr_idcif_match: 'ok',
  csf_qr_idcif_mismatch: 'alert',
} as const satisfies Record<string, SignalSeverity>;

export type DocumentSignalCode = keyof typeof SIGNAL_SEVERITY;

export const DOCUMENT_SIGNAL_CODES = Object.keys(SIGNAL_SEVERITY) as DocumentSignalCode[];

export interface DocumentSignal {
  code: DocumentSignalCode;
  severity: SignalSeverity;
}

function signal(code: DocumentSignalCode): DocumentSignal {
  return { code, severity: SIGNAL_SEVERITY[code] };
}

/** The worst severity of a list; `ok` when it is empty. */
export function worstSeverity(signals: readonly DocumentSignal[]): SignalSeverity {
  if (signals.some((s) => s.severity === 'alert')) return 'alert';
  if (signals.some((s) => s.severity === 'warning')) return 'warning';
  return 'ok';
}

/** Uppercase, without spaces or dashes; empty for nothing. */
function clean(value: string | null | undefined): string {
  return (value ?? '').toUpperCase().replace(/[\s-]/gu, '');
}

function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

/** Whether YYMMDD is a date in `century` (1900 or 2000), or in either when null. */
function isDate(yymmdd: string, century: number | null): boolean {
  const yy = Number(yymmdd.slice(0, 2));
  const mm = Number(yymmdd.slice(2, 4));
  const dd = Number(yymmdd.slice(4, 6));
  if (mm < 1 || mm > 12 || dd < 1) return false;
  const centuries = century === null ? [1900, 2000] : [century];
  return centuries.some((c) => dd <= daysInMonth(c + yy, mm));
}

// ---------------------------------------------------------------------------
// CURP (RENAPO): 4 letters, birth date YYMMDD, sex, state, 3 consonants, a
// character that tells the century (a digit before 2000, a letter from 2000)
// and the check digit.
// ---------------------------------------------------------------------------

/**
 * The state codes of the CURP in the order the INE numbers them in the clave
 * de elector (01 Aguascalientes … 32 Zacatecas); NE is born abroad.
 */
const CURP_STATES = [
  'AS',
  'BC',
  'BS',
  'CC',
  'CL',
  'CM',
  'CS',
  'CH',
  'DF',
  'DG',
  'GT',
  'GR',
  'HG',
  'JC',
  'MC',
  'MN',
  'MS',
  'NT',
  'NL',
  'OC',
  'PL',
  'QT',
  'QR',
  'SP',
  'SL',
  'SR',
  'TC',
  'TS',
  'TL',
  'VZ',
  'YN',
  'ZS',
] as const;

const CURP_PATTERN = new RegExp(
  `^[A-Z][AEIOUX][A-Z]{2}\\d{6}[HMX](${CURP_STATES.join('|')}|NE)[B-DF-HJ-NP-TV-Z]{3}[0-9A-Z]\\d$`,
  'u',
);

const CURP_ALPHABET = '0123456789ABCDEFGHIJKLMNÑOPQRSTUVWXYZ';

/** The check digit of the first 17 characters of a CURP. */
export function curpCheckDigit(first17: string): string {
  let sum = 0;
  for (let i = 0; i < 17; i += 1) sum += CURP_ALPHABET.indexOf(first17.charAt(i)) * (18 - i);
  return String((10 - (sum % 10)) % 10);
}

/** A well formed CURP with a real birth date (its check digit is checked apart). */
export function isCurpShape(curp: string): boolean {
  if (!CURP_PATTERN.test(curp)) return false;
  return isDate(curp.slice(4, 10), /\d/u.test(curp.charAt(16)) ? 1900 : 2000);
}

export function hasValidCurpCheckDigit(curp: string): boolean {
  return isCurpShape(curp) && curpCheckDigit(curp.slice(0, 17)) === curp.charAt(17);
}

// ---------------------------------------------------------------------------
// INE
// ---------------------------------------------------------------------------

export interface IneSignalInput {
  /** Clave de elector: 6 letters, YYMMDD, state (2 digits), sex, 3 digits. */
  claveElector?: string | null;
  curp?: string | null;
  /** CIC, the 9 digits after IDMEX on the back (models E and later). */
  cic?: string | null;
  /** OCR (13 digits, model D) or identificador del ciudadano (9 digits, models E and later). */
  ocr?: string | null;
  /** Vigencia as printed: "2034" or "2024-2034". */
  validity?: string | null;
}

const CLAVE_PATTERN = /^[A-Z]{6}\d{6}\d{2}[HMX]\d{3}$/u;

export function isClaveElectorShape(clave: string): boolean {
  return CLAVE_PATTERN.test(clave) && isDate(clave.slice(6, 12), null);
}

/**
 * The last year of a vigencia, or null when it is not one: a range that has
 * not started yet (a credential is issued in its first year) is not one either.
 */
function validityEnd(text: string, year: number): number | null {
  const match = /^(\d{4})(?:[-–/](\d{4}))?$/u.exec(text);
  if (!match) return null;
  const end = Number(match[2] ?? match[1]);
  if (match[2] !== undefined) {
    const start = Number(match[1]);
    // A credential lasts ten years at most.
    if (start > end || end - start > 10 || start > year) return null;
  }
  return end >= 1990 && end <= year + 10 ? end : null;
}

/** Signals of the values the admin typed from an INE; nothing for a field left empty. */
export function ineSignals(input: IneSignalInput, now: Date = new Date()): DocumentSignal[] {
  const signals: DocumentSignal[] = [];
  const clave = clean(input.claveElector);
  const curp = clean(input.curp);
  const cic = clean(input.cic);
  const ocr = clean(input.ocr);
  const validity = (input.validity ?? '').replace(/\s/gu, '');

  const claveOk = clave !== '' && isClaveElectorShape(clave);
  if (clave) signals.push(signal(claveOk ? 'ine_clave_ok' : 'ine_clave_invalid'));

  const curpOk = curp !== '' && hasValidCurpCheckDigit(curp);
  if (curp) {
    signals.push(
      signal(
        curpOk ? 'ine_curp_ok' : isCurpShape(curp) ? 'ine_curp_check_digit' : 'ine_curp_invalid',
      ),
    );
  }
  if (cic) signals.push(signal(/^\d{9}$/u.test(cic) ? 'ine_cic_ok' : 'ine_cic_invalid'));
  if (ocr) signals.push(signal(/^(\d{13}|\d{9})$/u.test(ocr) ? 'ine_ocr_ok' : 'ine_ocr_invalid'));

  if (validity) {
    // Valid through December 31 in Mexico, not in UTC.
    const year = Number(toMexicoCityDate(now.toISOString()).slice(0, 4));
    const end = validityEnd(validity, year);
    // Valid through December 31 of its last year.
    signals.push(
      signal(
        end === null
          ? 'ine_validity_invalid'
          : end < year
            ? 'ine_validity_expired'
            : 'ine_validity_ok',
      ),
    );
  }

  // The clave de elector and the CURP of the same person share the birth
  // date, the sex and the state of birth.
  if (claveOk && curpOk) {
    signals.push(
      signal(
        clave.slice(6, 12) === curp.slice(4, 10) ? 'ine_birthdate_match' : 'ine_birthdate_mismatch',
      ),
    );
    const curpSex = curp.charAt(10);
    const claveSex = clave.charAt(14);
    if (curpSex !== 'X' && claveSex !== 'X') {
      signals.push(signal(curpSex === claveSex ? 'ine_sex_match' : 'ine_sex_mismatch'));
    }
    const curpState = curp.slice(11, 13);
    if (curpState !== 'NE') {
      const claveState = CURP_STATES[Number(clave.slice(12, 14)) - 1];
      signals.push(signal(claveState === curpState ? 'ine_state_match' : 'ine_state_mismatch'));
    }
  }
  return signals;
}

// ---------------------------------------------------------------------------
// Constancia de Situación Fiscal
// ---------------------------------------------------------------------------

export interface CsfSignalInput {
  /** The RFC on the constancia; the review passes the company's by default. */
  rfc?: string | null;
  /** idCIF, under the QR: 11 digits. */
  idCif?: string | null;
  /** "Lugar y fecha de emisión", as YYYY-MM-DD. */
  issuedOn?: string | null;
  /** The QR the uploader read, as saved on the document (null when not scanned). */
  qrUrl?: string | null;
}

/** A constancia older than this many days is flagged: ask for a recent one. */
export const CSF_MAX_AGE_DAYS = 90;

const DAY_MS = 86_400_000;

function issuedSignal(text: string, now: Date): DocumentSignal {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/u.exec(text);
  if (!match) return signal('csf_issued_invalid');
  const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])];
  if (month < 1 || month > 12 || day < 1 || day > daysInMonth(year, month)) {
    return signal('csf_issued_invalid');
  }
  const issued = Date.UTC(year, month - 1, day);
  // A day of slack for time zones.
  if (issued > now.getTime() + DAY_MS) return signal('csf_issued_future');
  if (now.getTime() - issued > CSF_MAX_AGE_DAYS * DAY_MS) return signal('csf_issued_old');
  return signal('csf_issued_ok');
}

/** Signals of a constancia: what the admin typed and the QR saved on it. */
export function csfSignals(input: CsfSignalInput, now: Date = new Date()): DocumentSignal[] {
  const signals: DocumentSignal[] = [];
  const rfc = normalizeRfc(input.rfc ?? '');
  const idCif = clean(input.idCif);
  const issuedOn = (input.issuedOn ?? '').trim();

  if (rfc) {
    signals.push(
      signal(
        !parseRfc(rfc).ok
          ? 'csf_rfc_invalid'
          : hasValidRfcCheckDigit(rfc)
            ? 'csf_rfc_ok'
            : 'csf_rfc_check_digit',
      ),
    );
  }
  if (idCif) signals.push(signal(/^\d{11}$/u.test(idCif) ? 'csf_idcif_ok' : 'csf_idcif_invalid'));
  if (issuedOn) signals.push(issuedSignal(issuedOn, now));

  if (!normalizeCsfQrUrl(input.qrUrl)) {
    signals.push(signal('csf_qr_missing'));
    return signals;
  }
  const payload = csfQrPayload(input.qrUrl);
  if (!payload) {
    signals.push(signal('csf_qr_unexpected'));
    return signals;
  }
  if (rfc) signals.push(signal(payload.rfc === rfc ? 'csf_qr_rfc_match' : 'csf_qr_rfc_mismatch'));
  if (idCif) {
    signals.push(signal(payload.idCif === idCif ? 'csf_qr_idcif_match' : 'csf_qr_idcif_mismatch'));
  }
  return signals;
}
