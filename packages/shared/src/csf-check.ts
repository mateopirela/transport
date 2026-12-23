// The check of a Constancia de Situación Fiscal against the SAT (M3, M-D3,
// docs/plan-cierre-logistica.md). The Edge Function check-csf reads the QR
// and the text of the stored file and asks the SAT's validator; these are its
// pure parts: which address may be asked, what the validator answers, what
// the constancia prints and whether everything agrees. Nothing here approves:
// finish_csf_check_service decides in Postgres, with its own conditions.
//
// Everything that comes in is untrusted: the file is whatever somebody
// uploaded. The address asked is therefore built here from the three values
// of the QR, on a fixed host and path, and never the one the QR holds.
import { csfQrPayload, normalizeCsfQrUrl, SAT_QR_VALIDATOR_HOST } from './csf-qr';

/** How a check stands. `partial`: the SAT agrees, but the file leaves something for a person. */
export const CSF_CHECK_STATES = [
  'checking',
  'passed',
  'partial',
  'mismatch',
  'unreadable',
  'unreachable',
] as const;
export type CsfCheckState = (typeof CSF_CHECK_STATES)[number];

/** Why a check did not pass, and what else kept a document that passed in the manual queue. */
export const CSF_CHECK_REASONS = [
  // The file
  'file_unsupported',
  'file_too_large',
  'file_unreadable',
  'qr_not_found',
  'qr_not_validator',
  'qr_ambiguous',
  'printed_unreadable',
  'printed_doubtful',
  'issue_date_unread',
  'issued_long_ago',
  'regime_unread',
  'needs_person',
  // What does not agree
  'qr_rfc_mismatch',
  'sat_not_found',
  'sat_rfc_mismatch',
  'sat_name_mismatch',
  'sat_not_active',
  'printed_rfc_mismatch',
  'printed_name_mismatch',
  'printed_idcif_mismatch',
  // The SAT
  'sat_unreachable',
  'sat_unexpected',
  // Conditions of Postgres (finish_csf_check_service)
  'rfc_check_digit',
  'sat_listed',
  'sat_lists_unknown',
  'not_eligible',
  'approval_off',
  'expired',
] as const;
export type CsfCheckReason = (typeof CSF_CHECK_REASONS)[number];

/** The switch: nothing, only the signal in the queue, or approving too. Ships `off`. */
export const CSF_CHECK_MODES = ['off', 'check', 'approve'] as const;
export type CsfCheckMode = (typeof CSF_CHECK_MODES)[number];

/** platform_settings key of the switch. */
export const CSF_CHECK_SETTING = 'verification.csf_check';

/** The mode a stored setting means; anything else is `off`. */
export function csfCheckMode(value: unknown): CsfCheckMode {
  return CSF_CHECK_MODES.find((mode) => mode === value) ?? 'off';
}

// ---------------------------------------------------------------------------
// The address
// ---------------------------------------------------------------------------

const VALIDATOR_PATH = '/app/qr/faces/pages/mobile/validadorqr.jsf';

export interface CsfValidatorQuery {
  /** The address to ask, built from the values below. */
  url: string;
  idCif: string;
  rfc: string;
}

/**
 * What to ask the SAT for the text of a QR, or null when it is not the
 * validator of a constancia (D1=10, D2=1, D3=<idCIF>_<RFC>). Other pages of
 * sat.gob.mx are refused too: only the validator proves anything.
 */
export function csfValidatorQuery(qrText: string | null | undefined): CsfValidatorQuery | null {
  const safe = normalizeCsfQrUrl(qrText);
  const payload = csfQrPayload(safe);
  if (!safe || !payload) return null;
  const { hostname, pathname, searchParams } = new URL(safe);
  if (hostname !== SAT_QR_VALIDATOR_HOST || pathname !== VALIDATOR_PATH) return null;
  if (searchParams.get('D1') !== '10' || searchParams.get('D2') !== '1') return null;
  const d3 = encodeURIComponent(`${payload.idCif}_${payload.rfc}`);
  return {
    url: `https://${SAT_QR_VALIDATOR_HOST}${VALIDATOR_PATH}?D1=10&D2=1&D3=${d3}`,
    ...payload,
  };
}

// ---------------------------------------------------------------------------
// Names
// ---------------------------------------------------------------------------

/** Uppercase, without accents (Ñ stays Ñ), dots or repeated spaces. */
function plainName(value: string): string {
  return value
    .normalize('NFC')
    .toUpperCase()
    .replace(/#/gu, ' ')
    .replace(/Ñ/gu, '#')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/gu, '')
    .replace(/#/gu, 'Ñ')
    .replace(/[.'’´`"]/gu, '')
    .replace(/[^A-ZÑ&\d]+/gu, ' ')
    .trim();
}

/** The same without spaces: some PDFs lose them when their text is read. */
const compact = (value: string) => plainName(value).replace(/ /gu, '');

/** Each "régimen de capital" as the SAT spells it and as people write it. */
const CAPITAL_REGIMES: readonly (readonly [long: string, short: string])[] = [
  ['SOCIEDAD ANONIMA PROMOTORA DE INVERSION DE CAPITAL VARIABLE', 'SAPI DE CV'],
  ['SOCIEDAD ANONIMA PROMOTORA DE INVERSION', 'SAPI'],
  ['SOCIEDAD ANONIMA BURSATIL DE CAPITAL VARIABLE', 'SAB DE CV'],
  ['SOCIEDAD ANONIMA BURSATIL', 'SAB'],
  ['SOCIEDAD DE RESPONSABILIDAD LIMITADA DE CAPITAL VARIABLE', 'S DE RL DE CV'],
  ['SOCIEDAD DE RESPONSABILIDAD LIMITADA', 'S DE RL'],
  ['SOCIEDAD POR ACCIONES SIMPLIFICADA DE CAPITAL VARIABLE', 'SAS DE CV'],
  ['SOCIEDAD POR ACCIONES SIMPLIFICADA', 'SAS'],
  ['SOCIEDAD ANONIMA DE CAPITAL VARIABLE', 'SA DE CV'],
  ['SOCIEDAD ANONIMA', 'SA'],
  ['SOCIEDAD CIVIL', 'SC'],
  ['ASOCIACION CIVIL', 'AC'],
];

/** "S. A. de C. V." is also written with spaces between its letters. */
const joinInitials = (name: string) =>
  name
    .replace(/\bS A P I\b/gu, 'SAPI')
    .replace(/\bS A B\b/gu, 'SAB')
    .replace(/\bS A S\b/gu, 'SAS')
    .replace(/\bS A\b/gu, 'SA')
    .replace(/\bC V\b/gu, 'CV')
    .replace(/\bR L\b/gu, 'RL');

/** The name without its capital regime, and that regime in its short form. */
function splitRegime(value: string): { base: string; regime: string | null } {
  const name = joinInitials(plainName(value));
  for (const [long, short] of CAPITAL_REGIMES) {
    for (const suffix of [long, short]) {
      if (name === suffix) return { base: '', regime: short };
      if (name.endsWith(` ${suffix}`)) {
        return { base: name.slice(0, -suffix.length - 1).trim(), regime: short };
      }
    }
  }
  return { base: name, regime: null };
}

/** Whether every character of a name counts when it is compared: plainName drops the rest. */
const isLatin = (name: string) =>
  /^[A-Za-z\d\u0300-\u036f\s.,;:'’´`"&()/_-]*$/u.test(name.normalize('NFD'));

export type TaxpayerName =
  | { kind: 'moral'; name: string; regime: string | null }
  | { kind: 'fisica'; given: string; paternal: string; maternal: string };

/**
 * Whether the name a company registered is the taxpayer's. Accents, dots,
 * case and the capital regime written in full or in initials do not matter; a
 * different regime does. A person may put the surnames first. A name with a
 * letter that is not Latin, or that is not seen, is nobody's: compared without
 * it, it would pass while a person reads something else.
 */
export function isTaxpayerName(registered: string, taxpayer: TaxpayerName): boolean {
  if (!isLatin(registered)) return false;
  if (taxpayer.kind === 'fisica') {
    const { given, paternal, maternal } = taxpayer;
    const surnames = `${paternal} ${maternal}`;
    const name = compact(registered);
    return (
      compact(given) !== '' &&
      compact(surnames) !== '' &&
      (name === compact(`${given} ${surnames}`) || name === compact(`${surnames} ${given}`))
    );
  }
  const own = splitRegime(registered);
  const official = splitRegime(taxpayer.name);
  const officialRegime = taxpayer.regime
    ? (splitRegime(taxpayer.regime).regime ?? plainName(taxpayer.regime))
    : official.regime;
  return (
    official.base !== '' &&
    compact(own.base) === compact(official.base) &&
    (own.regime === null || own.regime === officialRegime)
  );
}

// ---------------------------------------------------------------------------
// What the SAT answers
// ---------------------------------------------------------------------------

export type SatValidatorAnswer =
  | { kind: 'found'; rfc: string; name: TaxpayerName; status: string }
  /** The SAT has no constancia with that idCIF and RFC. */
  | { kind: 'not_found' }
  /** Not a page of the validator we know: it changed, or it is an error page. */
  | { kind: 'unexpected' };

const ENTITIES: Readonly<Record<string, string>> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
  aacute: 'á',
  eacute: 'é',
  iacute: 'í',
  oacute: 'ó',
  uacute: 'ú',
  ntilde: 'ñ',
  uuml: 'ü',
  Aacute: 'Á',
  Eacute: 'É',
  Iacute: 'Í',
  Oacute: 'Ó',
  Uacute: 'Ú',
  Ntilde: 'Ñ',
  Uuml: 'Ü',
};

function decodeEntities(text: string): string {
  return text.replace(
    /&(?:#(\d{1,7})|#x([\da-f]{1,6})|([a-z]{2,8}));/giu,
    (all, dec, hex, name) => {
      if (typeof name === 'string') return ENTITIES[name] ?? all;
      const code = dec === undefined ? parseInt(String(hex), 16) : Number(dec);
      return code > 0 && code <= 0x10ffff && !(code >= 0xd800 && code <= 0xdfff)
        ? String.fromCodePoint(code)
        : all;
    },
  );
}

/** The text of a piece of HTML, in one line. */
const textOf = (html: string) =>
  decodeEntities(html.replace(/<[^<>]*>/gu, ' '))
    .replace(/\s+/gu, ' ')
    .trim();

/** A label, without accents, case or its colon. */
const plainLabel = (value: string) =>
  value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/gu, '')
    .toLowerCase()
    .replace(/\s*:\s*$/u, '')
    .trim();

/** The cells of every table, in order. */
function cells(html: string): string[] {
  return html
    .split(/<td(?=[\s>])/iu)
    .slice(1)
    .map((piece) => {
      const start = piece.indexOf('>') + 1;
      const end = piece.search(/<\/td/iu);
      return textOf(end < 0 ? piece.slice(start) : piece.slice(start, end));
    });
}

/**
 * Reads the page of the validator: a sentence with the RFC and tables whose
 * rows are a label and its value. Anything that is not exactly that is
 * `unexpected`, so a change in the page stops the approvals, never loosens them.
 */
export function parseSatValidator(html: string): SatValidatorAnswer {
  const text = textOf(html);
  const flat = plainLabel(text);
  if (
    flat.includes('no se encontro informacion de la cedula') ||
    flat.includes('no se le ha emitido su cedula de identificacion fiscal')
  ) {
    return { kind: 'not_found' };
  }
  const rfc = /El RFC:\s?([A-ZÑ&\d]{12,13}),\s?tiene asociada/iu.exec(text)?.[1]?.toUpperCase();
  if (!rfc) return { kind: 'unexpected' };

  const values = new Map<string, string>();
  const all = cells(html);
  for (let i = 0; i + 1 < all.length; i += 1) {
    const label = plainLabel(all[i] ?? '');
    if ((all[i] ?? '').endsWith(':') && !values.has(label)) values.set(label, all[i + 1] ?? '');
  }
  const value = (label: string) => values.get(label)?.trim() ?? '';

  const status = plainName(value('situacion del contribuyente'));
  const moral = value('denominacion o razon social');
  const given = value('nombre');
  if (!status || (!moral && !given)) return { kind: 'unexpected' };
  return {
    kind: 'found',
    rfc,
    status,
    name: moral
      ? { kind: 'moral', name: moral, regime: value('regimen de capital') || null }
      : {
          kind: 'fisica',
          given,
          paternal: value('apellido paterno'),
          maternal: value('apellido materno'),
        },
  };
}

/** The situations in which the taxpayer is active. */
const ACTIVE = new Set(['ACTIVO', 'REACTIVADO']);

// ---------------------------------------------------------------------------
// What the constancia prints
// ---------------------------------------------------------------------------

export interface PrintedCsf {
  /** Every RFC next to its label. */
  rfcs: string[];
  /** Every idCIF. */
  idCifs: string[];
  /** The day it was issued, `YYYY-MM-DD`; null when there is none, or more than one. */
  issuedOn: string | null;
  regime: string | null;
  /** The names, without spaces: some PDFs lose them. */
  moral: string | null;
  fisica: { given: string; paternal: string; maternal: string } | null;
}

/** The most text that is read: a constancia has a few thousand characters. */
const MAX_TEXT = 100_000;

/** Labels of the constancia (Anexo 1 de la RMF, B.1). A value ends where the next label starts. */
const LABEL =
  /(RFC\s?:|CURP\s?:|Nombre\s?\(s\)\s?:|Primer\s?Apellido\s?:|Segundo\s?Apellido\s?:|Denominaci[oó]n\s?\/\s?Raz[oó]n\s?Social\s?:|R[eé]gimen\s?Capital\s?:|Nombre\s?Comercial\s?:|Fecha\s?(?:de\s?)?inicio\s?de\s?operaciones\s?:|Estatus\s?en\s?el\s?padr[oó]n\s?:|Fecha\s?de\s?[uú]ltimo\s?cambio\s?de\s?estado\s?:|Datos\s?del\s?domicilio|id\s?CIF\s?:)/iu;

const MONTHS = [
  'ENERO',
  'FEBRERO',
  'MARZO',
  'ABRIL',
  'MAYO',
  'JUNIO',
  'JULIO',
  'AGOSTO',
  'SEPTIEMBRE',
  'OCTUBRE',
  'NOVIEMBRE',
  'DICIEMBRE',
];

/** "Lugar y Fecha de Emisión: MONTERREY, NUEVO LEON A 05 DE ENERO DE 2027". Other dates have no "A". */
function issuedOn(flat: string): string | null {
  if (!flat.includes('FECHADEEMISION')) return null;
  const pattern = new RegExp(`A(\\d{1,2})DE(${MONTHS.join('|')})DE(\\d{4})`, 'gu');
  const days = new Set(
    [...flat.matchAll(pattern)].map(
      ([, day = '', month = '', year = '']) =>
        `${year}-${String(MONTHS.indexOf(month) + 1).padStart(2, '0')}-${day.padStart(2, '0')}`,
    ),
  );
  const [day = ''] = days;
  // JavaScript may take a February 30 for a March 2.
  const time = Date.parse(`${day}T00:00:00Z`);
  const real = !Number.isNaN(time) && new Date(time).toISOString().startsWith(day);
  return days.size === 1 && real ? day : null;
}

/** The requirement asks for one of the last 3 months. A date to come is not one. */
function isRecent(day: string, today: string): boolean {
  const oldest = new Date(`${today}T00:00:00Z`);
  const date = oldest.getUTCDate();
  oldest.setUTCMonth(oldest.getUTCMonth() - 3);
  // Three months before May 31 is the last day of February.
  if (oldest.getUTCDate() !== date) oldest.setUTCDate(0);
  return day <= today && day >= oldest.toISOString().slice(0, 10);
}

/** What a constancia prints in its text, or null when it has no text like one. */
export function readPrintedCsf(text: string): PrintedCsf | null {
  const line = text.slice(0, MAX_TEXT).normalize('NFC').replace(/\s+/gu, ' ');
  const flat = compact(line.replace(/:/gu, ' '));
  if (!flat.includes('CONSTANCIADESITUACIONFISCAL')) return null;

  // split() with one group alternates: text, label, text, label, text…
  const parts = line.split(LABEL);
  const found = new Map<string, string[]>();
  for (let i = 1; i < parts.length; i += 2) {
    const label = compact(parts[i] ?? '');
    found.set(label, [...(found.get(label) ?? []), (parts[i + 1] ?? '').trim()]);
  }
  const first = (label: string) => found.get(label)?.[0] ?? '';

  const rfcs = (found.get('RFC') ?? []).flatMap(
    (value) => /^[A-ZÑ&]{3,4}\d{6}[A-Z\d]{3}(?![A-Z\d])/iu.exec(value)?.[0].toUpperCase() ?? [],
  );
  const idCifs = (found.get('IDCIF') ?? []).flatMap(
    (value) => /^\d{11}(?!\d)/u.exec(value)?.[0] ?? [],
  );
  const moral = first('DENOMINACIONRAZONSOCIAL') || null;
  const given = first('NOMBRES');
  if (rfcs.length === 0 || idCifs.length === 0 || (!moral && !given)) return null;
  return {
    rfcs,
    idCifs,
    issuedOn: issuedOn(flat),
    regime: first('REGIMENCAPITAL') || null,
    moral,
    fisica: given
      ? { given, paternal: first('PRIMERAPELLIDO'), maternal: first('SEGUNDOAPELLIDO') }
      : null,
  };
}

function printsName(printed: PrintedCsf, name: TaxpayerName): boolean {
  if (name.kind === 'moral') {
    const short = (regime: string) => splitRegime(regime).regime ?? plainName(regime);
    return (
      printed.moral !== null &&
      isLatin(printed.moral) &&
      compact(printed.moral) === compact(name.name) &&
      (!printed.regime || !name.regime || short(printed.regime) === short(name.regime))
    );
  }
  const { fisica } = printed;
  return (
    fisica !== null &&
    isLatin(`${fisica.given}${fisica.paternal}${fisica.maternal}`) &&
    compact(fisica.given) === compact(name.given) &&
    compact(fisica.paternal) === compact(name.paternal) &&
    compact(fisica.maternal) === compact(name.maternal)
  );
}

// ---------------------------------------------------------------------------
// The verdict
// ---------------------------------------------------------------------------

export interface CsfVerdict {
  state: Exclude<CsfCheckState, 'checking'>;
  reasons: CsfCheckReason[];
}

/**
 * Whether the constancia, the SAT and the company agree. `passed` needs all of
 * it: the SAT knows the QR, its RFC, name and situation are the company's, and
 * the file prints that same RFC, idCIF and name, was issued in the last 3
 * months and has nothing that may hide what it says.
 */
export function compareCsf(input: {
  company: { rfc: string; legalName: string };
  query: Pick<CsfValidatorQuery, 'rfc' | 'idCif'>;
  sat: SatValidatorAnswer;
  printed: PrintedCsf | null;
  /** What a person sees may not be what was read. */
  doubtful: boolean;
  /** `YYYY-MM-DD`. */
  today: string;
}): CsfVerdict {
  const { company, query, sat, printed, doubtful, today } = input;
  if (query.rfc !== company.rfc) return { state: 'mismatch', reasons: ['qr_rfc_mismatch'] };
  if (sat.kind === 'unexpected') return { state: 'unreachable', reasons: ['sat_unexpected'] };
  if (sat.kind === 'not_found') return { state: 'mismatch', reasons: ['sat_not_found'] };

  const reasons: CsfCheckReason[] = [];
  if (sat.rfc !== company.rfc) reasons.push('sat_rfc_mismatch');
  if (!isTaxpayerName(company.legalName, sat.name)) reasons.push('sat_name_mismatch');
  if (!ACTIVE.has(sat.status)) reasons.push('sat_not_active');
  if (printed) {
    if (printed.rfcs.some((rfc) => rfc !== company.rfc)) reasons.push('printed_rfc_mismatch');
    if (printed.idCifs.some((id) => id !== query.idCif)) reasons.push('printed_idcif_mismatch');
    if (!printsName(printed, sat.name)) reasons.push('printed_name_mismatch');
  }
  if (reasons.length > 0) return { state: 'mismatch', reasons };
  if (!printed) return { state: 'partial', reasons: ['printed_unreadable'] };
  if (doubtful) reasons.push('printed_doubtful');
  if (sat.name.kind === 'moral' && !(printed.regime && sat.name.regime)) {
    reasons.push('regime_unread');
  }
  if (!printed.issuedOn) reasons.push('issue_date_unread');
  else if (!isRecent(printed.issuedOn, today)) reasons.push('issued_long_ago');
  return { state: reasons.length > 0 ? 'partial' : 'passed', reasons };
}

// ---------------------------------------------------------------------------
// What the reviewer sees
// ---------------------------------------------------------------------------

export interface CsfCheck {
  state: CsfCheckState;
  reasons: CsfCheckReason[];
  checkedAt: string | null;
  /** The address read from the file by the server, not the one the uploader sent. */
  qrUrl: string | null;
  /** When it was approved on its own; null if it was not. */
  approvedAt: string | null;
  /** When a reviewer sent it back to the queue: it is not checked again. */
  revertedAt: string | null;
}

/** The check out of the json of the queue and the file; null when there is none. */
export function parseCsfCheck(raw: unknown): CsfCheck | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const row = raw as Record<string, unknown>;
  const state = CSF_CHECK_STATES.find((known) => known === row.state);
  if (!state) return null;
  const date = (value: unknown) => (typeof value === 'string' ? value : null);
  const reasons = Array.isArray(row.reasons) ? (row.reasons as unknown[]) : [];
  return {
    state,
    reasons: CSF_CHECK_REASONS.filter((reason) => reasons.includes(reason)),
    checkedAt: date(row.checked_at),
    qrUrl: typeof row.qr_url === 'string' ? normalizeCsfQrUrl(row.qr_url) : null,
    approvedAt: date(row.approved_at),
    revertedAt: date(row.reverted_at),
  };
}

export interface AutomaticApproval {
  id: string;
  companyId: string;
  companyName: string;
  requirementName: string;
  approvedAt: string;
  revertedAt: string | null;
  /** Still the approved document of the company: it can be sent back. */
  inForce: boolean;
  /** Whether the file of the company still lists the document. */
  listed: boolean;
}

export interface AutomaticApprovals {
  mode: CsfCheckMode;
  items: AutomaticApproval[];
  total: number;
}

/** One page of logistics_automatic_approvals; null if the json is not one. */
export function parseAutomaticApprovals(raw: unknown): AutomaticApprovals | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const root = raw as Record<string, unknown>;
  if (!Array.isArray(root.items)) return null;
  const items = (root.items as unknown[]).flatMap((item): AutomaticApproval[] => {
    if (typeof item !== 'object' || item === null) return [];
    const row = item as Record<string, unknown>;
    const { id, company_id: companyId, approved_at: approvedAt } = row;
    if (typeof id !== 'string' || typeof companyId !== 'string' || typeof approvedAt !== 'string') {
      return [];
    }
    return [
      {
        id,
        companyId,
        companyName: typeof row.company_name === 'string' ? row.company_name : '—',
        requirementName: typeof row.requirement_name === 'string' ? row.requirement_name : '—',
        approvedAt,
        revertedAt: typeof row.reverted_at === 'string' ? row.reverted_at : null,
        inForce: row.in_force === true,
        listed: row.listed === true,
      },
    ];
  });
  const total = typeof root.total === 'number' ? root.total : 0;
  return { mode: csfCheckMode(root.mode), items, total: Math.max(total, items.length) };
}
