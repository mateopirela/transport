/**
 * Advisory authenticity checks for the official documents carriers upload
 * during onboarding: INE/IFE credential and Constancia de Situación Fiscal (CSF).
 *
 * The checks are deterministic: they validate formats and internal consistency
 * only. They do not contact INE or SAT, and they never approve or reject a
 * document. The final decision stays with the human reviewer.
 *
 * Reference formats are documented in docs/fuentes/ejemplos-documentos-oficiales.md.
 */

export type AuthenticitySeverity = 'ok' | 'warning' | 'suspect';

export type AuthenticityVerdict = 'ok' | 'review' | 'suspect';

/** Severity of every signal code. The code fully determines the severity. */
const SIGNAL_SEVERITY = {
  // INE / IFE
  ine_clave_elector_ok: 'ok',
  ine_clave_elector_invalid: 'suspect',
  ine_clave_elector_missing: 'warning',
  ine_curp_ok: 'ok',
  ine_curp_invalid_format: 'suspect',
  ine_curp_invalid_check_digit: 'suspect',
  ine_curp_missing: 'warning',
  ine_cic_ok: 'ok',
  ine_cic_invalid: 'suspect',
  ine_cic_missing: 'warning',
  ine_ocr_ok: 'ok',
  ine_ocr_invalid: 'suspect',
  ine_ocr_missing: 'warning',
  ine_vigencia_ok: 'ok',
  ine_vigencia_expired: 'suspect',
  ine_vigencia_invalid: 'suspect',
  ine_vigencia_missing: 'warning',
  ine_birthdate_consistent: 'ok',
  ine_birthdate_mismatch: 'suspect',
  ine_sex_consistent: 'ok',
  ine_sex_mismatch: 'suspect',
  ine_state_consistent: 'ok',
  ine_state_mismatch: 'warning',
  // Constancia de Situación Fiscal
  csf_rfc_ok: 'ok',
  csf_rfc_invalid: 'suspect',
  csf_rfc_invalid_check_digit: 'warning',
  csf_rfc_missing: 'warning',
  csf_idcif_ok: 'ok',
  csf_idcif_invalid: 'suspect',
  csf_idcif_missing: 'warning',
  csf_issued_ok: 'ok',
  csf_issued_future: 'suspect',
  csf_issued_old: 'warning',
  csf_issued_invalid: 'suspect',
  csf_issued_missing: 'warning',
  csf_qr_missing: 'warning',
  csf_qr_invalid_url: 'suspect',
  csf_qr_host_ok: 'ok',
  csf_qr_host_unofficial: 'suspect',
  csf_qr_params_ok: 'ok',
  csf_qr_params_invalid: 'suspect',
  csf_qr_rfc_match: 'ok',
  csf_qr_rfc_mismatch: 'suspect',
  csf_qr_idcif_match: 'ok',
  csf_qr_idcif_mismatch: 'suspect',
} as const satisfies Record<string, AuthenticitySeverity>;

export type AuthenticitySignalCode = keyof typeof SIGNAL_SEVERITY;

export const AUTHENTICITY_SIGNAL_CODES = Object.keys(
  SIGNAL_SEVERITY,
) as AuthenticitySignalCode[];

export interface AuthenticitySignal {
  code: AuthenticitySignalCode;
  severity: AuthenticitySeverity;
}

export interface AuthenticityResult {
  signals: AuthenticitySignal[];
  verdict: AuthenticityVerdict;
}

export interface AuthenticityOptions {
  /** Reference date, injectable for tests. Defaults to the current time. */
  now?: Date;
}

export interface IneAuthenticityInput {
  claveElector?: string | null;
  curp?: string | null;
  /** Código de Identificación de la Credencial (9 digits). */
  cic?: string | null;
  /** Reconocimiento óptico de caracteres (13 digits). */
  ocr?: string | null;
  /** Vigencia as a year (2030), a "YYYY" string, an ISO date or a Date. */
  vigencia?: number | string | Date | null;
}

export interface CsfAuthenticityInput {
  rfc?: string | null;
  /** Identificador de la Constancia (idCIF, 11 digits). */
  idCif?: string | null;
  /** Emission date as an ISO date string ("YYYY-MM-DD") or a Date. */
  issuedAt?: string | Date | null;
  /** URL encoded in the QR printed on the constancia. */
  qrUrl?: string | null;
}

export const SAT_QR_HOST = 'siat.sat.gob.mx';

/** A CSF older than this is flagged (days). */
export const CSF_MAX_AGE_DAYS = 90;

const DAY_MS = 24 * 60 * 60 * 1000;

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function signal(code: AuthenticitySignalCode): AuthenticitySignal {
  return { code, severity: SIGNAL_SEVERITY[code] };
}

export function summarizeAuthenticity(
  signals: readonly AuthenticitySignal[],
): AuthenticityVerdict {
  if (signals.some((s) => s.severity === 'suspect')) return 'suspect';
  if (signals.some((s) => s.severity === 'warning')) return 'review';
  return 'ok';
}

function buildResult(signals: AuthenticitySignal[]): AuthenticityResult {
  return { signals, verdict: summarizeAuthenticity(signals) };
}

function normalize(value: string | null | undefined): string {
  return (value ?? '').replace(/\s+/g, '').toUpperCase();
}

function isLeapYear(year: number): boolean {
  return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
}

function daysInMonth(year: number, month: number): number {
  if (month === 2) return isLeapYear(year) ? 29 : 28;
  return [4, 6, 9, 11].includes(month) ? 30 : 31;
}

/** Valid calendar date given only two year digits (either century may apply). */
function isValidYyMmDd(value: string): boolean {
  if (!/^\d{6}$/.test(value)) return false;
  const yy = Number(value.slice(0, 2));
  const mm = Number(value.slice(2, 4));
  const dd = Number(value.slice(4, 6));
  if (mm < 1 || mm > 12 || dd < 1) return false;
  return [1900 + yy, 2000 + yy].some((year) => dd <= daysInMonth(year, mm));
}

/** Parses "YYYY-MM-DD" (optionally followed by a time) into UTC midnight ms. */
function parseIsoDate(value: string): number | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})(?:$|[T\s])/.exec(value.trim());
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (month < 1 || month > 12 || day < 1 || day > daysInMonth(year, month)) {
    return null;
  }
  return Date.UTC(year, month - 1, day);
}

// ---------------------------------------------------------------------------
// CURP
// ---------------------------------------------------------------------------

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
  'NE',
] as const;

/** Index + 1 is the numeric entity code used in the clave de elector (01-33). */
function stateLettersFromCode(code: number): string | null {
  return CURP_STATES[code - 1] ?? null;
}

const CURP_REGEX = new RegExp(
  '^[A-Z][AEIOUX][A-Z]{2}\\d{6}[HMX](' +
    CURP_STATES.join('|') +
    ')[B-DF-HJ-NP-TV-Z]{3}[0-9A-Z]\\d$',
);

const CURP_CHARSET = '0123456789ABCDEFGHIJKLMNÑOPQRSTUVWXYZ';

function curpCheckDigit(first17: string): string {
  let sum = 0;
  for (let i = 0; i < 17; i += 1) {
    const index = CURP_CHARSET.indexOf(first17.charAt(i));
    sum += index * (18 - i);
  }
  return String((10 - (sum % 10)) % 10);
}

// ---------------------------------------------------------------------------
// INE
// ---------------------------------------------------------------------------

const CLAVE_ELECTOR_REGEX = /^[A-Z]{6}\d{6}(?:0[1-9]|[12]\d|3[0-3])[HM]\d{3}$/;

function resolveVigenciaEnd(
  vigencia: number | string | Date,
): { end: number } | null {
  if (vigencia instanceof Date) {
    const time = vigencia.getTime();
    if (Number.isNaN(time)) return null;
    return { end: time };
  }
  if (typeof vigencia === 'number') {
    if (!Number.isInteger(vigencia)) return null;
    return { end: Date.UTC(vigencia, 11, 31, 23, 59, 59, 999) };
  }
  const text = vigencia.trim();
  if (/^\d{4}$/.test(text)) {
    return { end: Date.UTC(Number(text), 11, 31, 23, 59, 59, 999) };
  }
  const day = parseIsoDate(text);
  if (day === null) return null;
  return { end: day + DAY_MS - 1 };
}

function checkVigencia(
  vigencia: number | string | Date | null | undefined,
  now: Date,
): AuthenticitySignal {
  if (vigencia === null || vigencia === undefined || vigencia === '') {
    return signal('ine_vigencia_missing');
  }
  const resolved = resolveVigenciaEnd(vigencia);
  if (!resolved) return signal('ine_vigencia_invalid');

  const endYear = new Date(resolved.end).getUTCFullYear();
  const currentYear = now.getUTCFullYear();
  // INE credentials last 10 years at most; anything far beyond is implausible.
  if (endYear < 1990 || endYear > currentYear + 15) {
    return signal('ine_vigencia_invalid');
  }
  if (resolved.end < now.getTime()) return signal('ine_vigencia_expired');
  return signal('ine_vigencia_ok');
}

export function checkIneAuthenticity(
  input: IneAuthenticityInput,
  options: AuthenticityOptions = {},
): AuthenticityResult {
  const now = options.now ?? new Date();
  const signals: AuthenticitySignal[] = [];

  // Clave de elector
  const clave = normalize(input.claveElector);
  let claveValid = false;
  if (!clave) {
    signals.push(signal('ine_clave_elector_missing'));
  } else if (
    CLAVE_ELECTOR_REGEX.test(clave) &&
    isValidYyMmDd(clave.slice(6, 12))
  ) {
    claveValid = true;
    signals.push(signal('ine_clave_elector_ok'));
  } else {
    signals.push(signal('ine_clave_elector_invalid'));
  }

  // CURP
  const curp = normalize(input.curp);
  let curpValid = false;
  if (!curp) {
    signals.push(signal('ine_curp_missing'));
  } else if (!CURP_REGEX.test(curp) || !isValidYyMmDd(curp.slice(4, 10))) {
    signals.push(signal('ine_curp_invalid_format'));
  } else if (curpCheckDigit(curp.slice(0, 17)) !== curp.charAt(17)) {
    signals.push(signal('ine_curp_invalid_check_digit'));
  } else {
    curpValid = true;
    signals.push(signal('ine_curp_ok'));
  }

  // CIC
  const cic = normalize(input.cic);
  if (!cic) signals.push(signal('ine_cic_missing'));
  else if (/^\d{9}$/.test(cic)) signals.push(signal('ine_cic_ok'));
  else signals.push(signal('ine_cic_invalid'));

  // OCR
  const ocr = normalize(input.ocr);
  if (!ocr) signals.push(signal('ine_ocr_missing'));
  else if (/^\d{13}$/.test(ocr)) signals.push(signal('ine_ocr_ok'));
  else signals.push(signal('ine_ocr_invalid'));

  // Vigencia
  signals.push(checkVigencia(input.vigencia, now));

  // CURP vs clave de elector consistency (only when both are well formed)
  if (claveValid && curpValid) {
    const claveDate = clave.slice(6, 12);
    const curpDate = curp.slice(4, 10);
    signals.push(
      signal(
        claveDate === curpDate
          ? 'ine_birthdate_consistent'
          : 'ine_birthdate_mismatch',
      ),
    );

    const curpSex = curp.charAt(10);
    // "X" (non-binary) has no counterpart in the clave de elector.
    if (curpSex !== 'X') {
      signals.push(
        signal(
          curpSex === clave.charAt(14) ? 'ine_sex_consistent' : 'ine_sex_mismatch',
        ),
      );
    }

    const claveState = stateLettersFromCode(Number(clave.slice(12, 14)));
    signals.push(
      signal(
        claveState !== null && claveState === curp.slice(11, 13)
          ? 'ine_state_consistent'
          : 'ine_state_mismatch',
      ),
    );
  }

  return buildResult(signals);
}

// ---------------------------------------------------------------------------
// RFC
// ---------------------------------------------------------------------------

const RFC_REGEX = /^[A-ZÑ&]{3,4}\d{6}[A-Z0-9]{3}$/;

function rfcCharValue(char: string): number {
  if (char >= '0' && char <= '9') return char.charCodeAt(0) - 48;
  if (char === ' ') return 37;
  if (char === 'Ñ') return 38;
  if (char === '&') return 24;
  const code = char.charCodeAt(0);
  // A-N => 10..23, O-Z => 25..36 (24 is "&")
  if (code >= 65 && code <= 78) return code - 55;
  if (code >= 79 && code <= 90) return code - 54;
  return 0;
}

function rfcCheckDigit(rfc: string): string {
  // `rfc` excludes the check digit: 12 chars for a person, 11 for a company
  // (companies are left-padded with a space to reach 12).
  const padded = rfc.length === 11 ? ` ${rfc}` : rfc;
  const body = padded.slice(0, 12);
  let sum = 0;
  for (let i = 0; i < 12; i += 1) {
    sum += rfcCharValue(body.charAt(i)) * (13 - i);
  }
  const digit = 11 - (sum % 11);
  if (digit === 11) return '0';
  if (digit === 10) return 'A';
  return String(digit);
}

function checkRfc(rfc: string): AuthenticitySignal {
  if (!rfc) return signal('csf_rfc_missing');
  const lettersLength = rfc.length - 9;
  if (
    (rfc.length !== 12 && rfc.length !== 13) ||
    !RFC_REGEX.test(rfc) ||
    !/^[A-ZÑ&]+$/.test(rfc.slice(0, lettersLength)) ||
    !isValidYyMmDd(rfc.slice(lettersLength, lettersLength + 6))
  ) {
    return signal('csf_rfc_invalid');
  }
  if (rfcCheckDigit(rfc.slice(0, -1)) !== rfc.charAt(rfc.length - 1)) {
    return signal('csf_rfc_invalid_check_digit');
  }
  return signal('csf_rfc_ok');
}

// ---------------------------------------------------------------------------
// CSF QR URL
// ---------------------------------------------------------------------------

interface ParsedUrl {
  scheme: string;
  host: string;
  path: string;
  params: Record<string, string>;
}

function safeDecode(value: string): string {
  try {
    return decodeURIComponent(value.replace(/\+/g, ' '));
  } catch {
    return value;
  }
}

/** Minimal URL parser; rejects userinfo tricks such as "siat.sat.gob.mx@evil.com". */
function parseUrl(raw: string): ParsedUrl | null {
  const match =
    /^([a-z][a-z0-9+.-]*):\/\/([^/?#:@\s]+)(?::\d+)?(?=[/?#]|$)([^?#]*)(?:\?([^#]*))?(?:#.*)?$/i.exec(
      raw,
    );
  if (!match) return null;
  const params: Record<string, string> = {};
  const query = match[4] ?? '';
  for (const pair of query.split('&')) {
    if (!pair) continue;
    const eq = pair.indexOf('=');
    const key = safeDecode(eq === -1 ? pair : pair.slice(0, eq));
    const value = eq === -1 ? '' : safeDecode(pair.slice(eq + 1));
    if (!(key in params)) params[key] = value;
  }
  return {
    scheme: (match[1] ?? '').toLowerCase(),
    host: (match[2] ?? '').toLowerCase(),
    path: match[3] ?? '',
    params,
  };
}

function checkQr(
  rawUrl: string | null | undefined,
  rfc: string,
  idCif: string,
): AuthenticitySignal[] {
  const url = (rawUrl ?? '').trim();
  if (!url) return [signal('csf_qr_missing')];

  const parsed = parseUrl(url);
  if (!parsed) return [signal('csf_qr_invalid_url')];

  if (parsed.scheme !== 'https' || parsed.host !== SAT_QR_HOST) {
    // Parameters of a non-official page are not trustworthy; stop here.
    return [signal('csf_qr_host_unofficial')];
  }

  const signals: AuthenticitySignal[] = [signal('csf_qr_host_ok')];

  // Expected shape: .../validadorqr.jsf?D1=10&D2=1&D3=<idCIF>_<RFC>
  const d3 = /^(\d{11})_([A-Z&Ñ0-9]{12,13})$/i.exec(
    (parsed.params['D3'] ?? '').trim(),
  );
  if (!/\/validadorqr\.jsf$/i.test(parsed.path) || !d3) {
    signals.push(signal('csf_qr_params_invalid'));
    return signals;
  }
  signals.push(signal('csf_qr_params_ok'));

  const qrIdCif = d3[1] ?? '';
  const qrRfc = (d3[2] ?? '').toUpperCase();

  if (rfc) {
    signals.push(signal(qrRfc === rfc ? 'csf_qr_rfc_match' : 'csf_qr_rfc_mismatch'));
  }
  if (idCif) {
    signals.push(
      signal(qrIdCif === idCif ? 'csf_qr_idcif_match' : 'csf_qr_idcif_mismatch'),
    );
  }
  return signals;
}

// ---------------------------------------------------------------------------
// CSF
// ---------------------------------------------------------------------------

function checkIssuedAt(
  issuedAt: string | Date | null | undefined,
  now: Date,
): AuthenticitySignal {
  if (issuedAt === null || issuedAt === undefined || issuedAt === '') {
    return signal('csf_issued_missing');
  }
  let issued: number | null;
  if (issuedAt instanceof Date) {
    const time = issuedAt.getTime();
    issued = Number.isNaN(time)
      ? null
      : Date.UTC(
          issuedAt.getUTCFullYear(),
          issuedAt.getUTCMonth(),
          issuedAt.getUTCDate(),
        );
  } else {
    issued = parseIsoDate(issuedAt);
  }
  if (issued === null) return signal('csf_issued_invalid');

  const nowMs = now.getTime();
  // One day of tolerance for time zones.
  if (issued > nowMs + DAY_MS) return signal('csf_issued_future');
  if (nowMs - issued > CSF_MAX_AGE_DAYS * DAY_MS) {
    return signal('csf_issued_old');
  }
  return signal('csf_issued_ok');
}

export function checkCsfAuthenticity(
  input: CsfAuthenticityInput,
  options: AuthenticityOptions = {},
): AuthenticityResult {
  const now = options.now ?? new Date();
  const signals: AuthenticitySignal[] = [];

  const rfc = normalize(input.rfc);
  signals.push(checkRfc(rfc));

  const idCif = normalize(input.idCif);
  if (!idCif) signals.push(signal('csf_idcif_missing'));
  else if (/^\d{11}$/.test(idCif)) signals.push(signal('csf_idcif_ok'));
  else signals.push(signal('csf_idcif_invalid'));

  signals.push(checkIssuedAt(input.issuedAt, now));
  signals.push(...checkQr(input.qrUrl, rfc, idCif));

  return buildResult(signals);
}