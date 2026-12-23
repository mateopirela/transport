// The manual verification of Logística (L9, docs/plan-logistica.md): what the
// queue and the file of a company return, and the order of the queue. Nothing
// here authorizes or decides anything: Postgres does (logistics_verification_*,
// logistics_review_*). Only the constancia may be approved on its own, by
// finish_csf_check_service and while its switch says so (M-D3, csf-check.ts). The
// automatic signals (the check digit of the RFC, the public lists of the SAT,
// the QR of the INE and of the constancia) only put what fails or could not be
// checked first. These are the pure parts the screens use, so Vitest covers them.
import { parseCsfCheck, type CsfCheck } from './csf-check';
import { csfQrState } from './csf-qr';
import {
  COMPANY_TYPES,
  VERIFICATION_STATUSES,
  type CompanyType,
  type VerificationStatus,
} from './enums';
import { ineQrState } from './ine-qr';
import { rfcReviewIssue, type RfcKind } from './rfc';
import { pageFromOffset, parsePageParam, type PageOf } from './paging';
import type { SatListingRow } from './sat-lists';

/** What an automatic check found: it holds, it fails, or it could not be checked. */
export type CheckResult = 'pass' | 'fail' | 'unknown';

/** The automatic checks of the queue; `csf` is the constancia against the SAT (M3). */
export type VerificationCheckCode = 'rfc' | 'sat' | 'qr' | 'csf';

export interface VerificationCheck {
  code: VerificationCheckCode;
  result: CheckResult;
}

/** How a SAT lookup came out (logistics_sat_state): listed, not listed, or a list was never loaded. */
export type SatState = 'listed' | 'clear' | 'unknown';

export const SAT_STATES: readonly SatState[] = ['listed', 'clear', 'unknown'];

export const DOCUMENT_REVIEW_DECISIONS = ['approve', 'reject', 'request_correction'] as const;
export type DocumentReviewDecision = (typeof DOCUMENT_REVIEW_DECISIONS)[number];

export const COMPANY_REVIEW_DECISIONS = ['approve', 'reject'] as const;
export type CompanyReviewDecision = (typeof COMPANY_REVIEW_DECISIONS)[number];

/** The decisions that need a written reason (the RPC repeats it). */
export function decisionNeedsReason(
  decision: DocumentReviewDecision | CompanyReviewDecision,
): boolean {
  return decision !== 'approve';
}

function text(value: unknown): string | null {
  return typeof value === 'string' && value.trim() !== '' ? value : null;
}

function count(value: unknown): number {
  const n = typeof value === 'string' ? Number(value) : value;
  return typeof n === 'number' && Number.isFinite(n) && n >= 0 ? Math.trunc(n) : 0;
}

function list(value: unknown): Record<string, unknown>[] {
  return Array.isArray(value)
    ? value.filter(
        (item): item is Record<string, unknown> => typeof item === 'object' && item !== null,
      )
    : [];
}

function satState(value: unknown): SatState {
  return SAT_STATES.includes(value as SatState) ? (value as SatState) : 'unknown';
}

function taxpayer(value: unknown): RfcKind | null {
  return value === 'moral' || value === 'fisica' ? value : null;
}

// ---------------------------------------------------------------------------
// The automatic checks
// ---------------------------------------------------------------------------

/** The check digit and the shape of the RFC (D58-E1: any RFC is accepted, the team reviews it). */
function rfcCheck(rfc: string, taxpayerType: RfcKind | null): VerificationCheck {
  return {
    code: 'rfc',
    result: rfcReviewIssue(rfc, taxpayerType ?? undefined) === null ? 'pass' : 'fail',
  };
}

function satCheck(state: SatState): VerificationCheck {
  return {
    code: 'sat',
    result: state === 'listed' ? 'fail' : state === 'clear' ? 'pass' : 'unknown',
  };
}

/** The QR of an INE or of a constancia: read by whoever uploaded it, or not. */
function qrCheck(
  requirementCode: string,
  ineQrUrl: string | null,
  csfQrUrl: string | null,
): VerificationCheck | null {
  const ine = ineQrState(requirementCode, ineQrUrl);
  if (ine.state !== 'not_applicable') {
    return { code: 'qr', result: ine.state === 'scanned' ? 'pass' : 'unknown' };
  }
  const csf = csfQrState(requirementCode, csfQrUrl);
  if (csf.state !== 'not_applicable') {
    return { code: 'qr', result: csf.state === 'scanned' ? 'pass' : 'unknown' };
  }
  return null;
}

/** The constancia against the SAT: only what does not agree fails; the rest was not checked. */
function csfCheck(check: CsfCheck | null): VerificationCheck | null {
  if (!check) return null;
  return {
    code: 'csf',
    result: check.state === 'passed' ? 'pass' : check.state === 'mismatch' ? 'fail' : 'unknown',
  };
}

/** The worst result of a list of checks: a failure, else something unchecked, else all holds. */
export function worstCheck(checks: readonly VerificationCheck[]): CheckResult {
  if (checks.some((check) => check.result === 'fail')) return 'fail';
  if (checks.some((check) => check.result === 'unknown')) return 'unknown';
  return 'pass';
}

/**
 * Where an item goes in the queue: what fails weighs more than what could not
 * be checked, and each one counts. A higher number goes first.
 */
export function checkWeight(checks: readonly VerificationCheck[]): number {
  return checks.reduce(
    (sum, check) => sum + (check.result === 'fail' ? 100 : check.result === 'unknown' ? 1 : 0),
    0,
  );
}

/**
 * The order of the queue (L-D5): first what fails, then what could not be
 * validated, then what passes; inside each, the oldest first. The input is not
 * changed. It never approves anything: it only says what to look at first.
 */
export function sortVerificationQueue<
  T extends { id: string; submittedAt: string; checks: readonly VerificationCheck[] },
>(items: readonly T[]): T[] {
  return [...items].sort((a, b) => {
    const byWeight = checkWeight(b.checks) - checkWeight(a.checks);
    if (byWeight !== 0) return byWeight;
    const byDate = a.submittedAt.localeCompare(b.submittedAt);
    return byDate !== 0 ? byDate : a.id.localeCompare(b.id);
  });
}

// ---------------------------------------------------------------------------
// The queue
// ---------------------------------------------------------------------------

export type VerificationOwnerType = 'company' | 'vehicle' | 'operator';

export interface QueueDocument {
  id: string;
  companyId: string;
  companyName: string;
  companyType: CompanyType;
  requirementName: string;
  ownerType: VerificationOwnerType;
  ownerLabel: string | null;
  submittedAt: string;
  checks: VerificationCheck[];
}

export interface QueueCompany {
  id: string;
  legalName: string;
  type: CompanyType;
  rfc: string;
  submittedAt: string;
  pendingDocuments: number;
  correctionDocuments: number;
  missingDocuments: number;
  checks: VerificationCheck[];
}

export interface VerificationQueue {
  /** Sorted: what fails first, then what could not be validated, then the rest. */
  documents: QueueDocument[];
  companies: QueueCompany[];
  /** How many wait in all, whatever the page. */
  documentsTotal: number;
  companiesTotal: number;
}

/** Rows per page of each list of the queue (M2). */
export const VERIFICATION_PAGE_SIZE = 50;

/** Which page of each list of the queue the URL asks for (M2). */
export interface VerificationQueuePages {
  documents: number;
  companies: number;
}

/**
 * The pages of the queue from an untrusted query string: `documentos` and
 * `empresas`. Each is at least 1 and at most 1,000,000; anything else is the first.
 */
export function parseVerificationQueuePages(
  params: Record<string, string | string[] | undefined>,
): VerificationQueuePages {
  return {
    documents: parsePageParam(params.documentos),
    companies: parsePageParam(params.empresas),
  };
}

function queueDocuments(raw: unknown): QueueDocument[] {
  return list(raw).flatMap((d): QueueDocument[] => {
    const id = text(d.id);
    const companyId = text(d.company_id);
    const submittedAt = text(d.submitted_at);
    const rfc = text(d.company_rfc);
    const type = d.company_type;
    const ownerType = d.owner_type;
    if (
      !id ||
      !companyId ||
      !submittedAt ||
      rfc === null ||
      !(COMPANY_TYPES as readonly unknown[]).includes(type) ||
      !['company', 'vehicle', 'operator'].includes(String(ownerType))
    ) {
      return [];
    }
    const checks: VerificationCheck[] = [
      rfcCheck(rfc, taxpayer(d.taxpayer_type)),
      satCheck(satState(d.sat_state)),
    ];
    const qr = qrCheck(text(d.requirement_code) ?? '', text(d.ine_qr_url), text(d.csf_qr_url));
    if (qr) checks.push(qr);
    const csf = csfCheck(parseCsfCheck(d.source_check));
    if (csf) checks.push(csf);
    return [
      {
        id,
        companyId,
        companyName: text(d.company_name) ?? '—',
        companyType: type as CompanyType,
        requirementName: text(d.requirement_name) ?? '—',
        ownerType: ownerType as VerificationOwnerType,
        ownerLabel: text(d.owner_label),
        submittedAt,
        checks,
      },
    ];
  });
}

function queueCompanies(raw: unknown): QueueCompany[] {
  return list(raw).flatMap((c): QueueCompany[] => {
    const id = text(c.id);
    const submittedAt = text(c.submitted_at);
    const rfc = text(c.rfc);
    const type = c.type;
    if (
      !id ||
      !submittedAt ||
      rfc === null ||
      !(COMPANY_TYPES as readonly unknown[]).includes(type)
    ) {
      return [];
    }
    return [
      {
        id,
        legalName: text(c.legal_name) ?? '—',
        type: type as CompanyType,
        rfc,
        submittedAt,
        pendingDocuments: count(c.pending_documents),
        correctionDocuments: count(c.correction_documents),
        missingDocuments: count(c.missing_documents),
        checks: [rfcCheck(rfc, taxpayer(c.taxpayer_type)), satCheck(satState(c.sat_state))],
      },
    ];
  });
}

/** The queue out of the json of logistics_verification_queue, sorted; null if it is not one. */
export function parseVerificationQueue(raw: unknown): VerificationQueue | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const root = raw as Record<string, unknown>;
  const documents = queueDocuments(root.documents);
  const companies = queueCompanies(root.companies);
  return {
    documents: sortVerificationQueue(documents),
    companies: sortVerificationQueue(companies),
    documentsTotal: Math.max(count(root.documents_total), documents.length),
    companiesTotal: Math.max(count(root.companies_total), companies.length),
  };
}

function pageTotal(raw: unknown): number | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const root = raw as Record<string, unknown>;
  return Array.isArray(root.items) ? count(root.total) : null;
}

/**
 * One page of the pending documents out of the json of
 * logistics_verification_queue_documents; null if it is not one. The database
 * pages by group (a malformed RFC or a SAT listing first, then what could not
 * be validated, then the rest) and age; the page is then ranked here with every
 * signal, including the QR, which only this side can read (L-D5). So the order
 * is exact inside a page and by group across pages.
 */
export function parseVerificationDocumentsPage(raw: unknown): PageOf<QueueDocument> | null {
  const total = pageTotal(raw);
  if (total === null) return null;
  const items = queueDocuments((raw as Record<string, unknown>).items);
  return { items: sortVerificationQueue(items), total: Math.max(total, items.length) };
}

/** One page of the companies in review, as the documents above. */
export function parseVerificationCompaniesPage(raw: unknown): PageOf<QueueCompany> | null {
  const total = pageTotal(raw);
  if (total === null) return null;
  const items = queueCompanies((raw as Record<string, unknown>).items);
  return { items: sortVerificationQueue(items), total: Math.max(total, items.length) };
}

// ---------------------------------------------------------------------------
// The file of a company for the reviewer
// ---------------------------------------------------------------------------

export interface VerificationDocument {
  id: string;
  requirementCode: string;
  requirementName: string;
  requiresExpiry: boolean;
  ownerType: VerificationOwnerType;
  ownerLabel: string | null;
  status: VerificationStatus;
  reviewNotes: string | null;
  reviewSource: string | null;
  expiresAt: string | null;
  submittedAt: string;
  fileName: string | null;
  ineQrUrl: string | null;
  csfQrUrl: string | null;
  /** The check of a constancia against the SAT (M3); null without one. */
  sourceCheck: CsfCheck | null;
}

export interface VerificationHistoryEntry {
  id: string;
  subject: 'document' | 'company';
  documentId: string | null;
  requirementName: string | null;
  previousStatus: VerificationStatus;
  status: VerificationStatus;
  notes: string | null;
  reviewerName: string | null;
  reviewerRole: string | null;
  source: string;
  createdAt: string;
}

export interface VerificationCompanyFile {
  company: {
    id: string;
    legalName: string;
    rfc: string;
    type: CompanyType;
    status: VerificationStatus;
    statusReason: string | null;
    taxpayerType: RfcKind | null;
    /** What the company entered, to compare with its documents. */
    legalRepresentativeName: string | null;
    address: string | null;
    /** The fiscal columns still empty (company_missing_fields). */
    missingFields: string[];
  };
  documents: VerificationDocument[];
  documentsTotal: number;
  missingDocuments: string[];
  satListings: SatListingRow[];
  history: VerificationHistoryEntry[];
}

const isStatus = (value: unknown): value is VerificationStatus =>
  (VERIFICATION_STATUSES as readonly unknown[]).includes(value);

/** The documents of a file out of the json of an RPC (the file or one of its pages). */
function verificationDocuments(raw: unknown): VerificationDocument[] {
  return list(raw).flatMap((d): VerificationDocument[] => {
    const id = text(d.id);
    const submittedAt = text(d.submitted_at);
    if (
      !id ||
      !submittedAt ||
      !isStatus(d.status) ||
      !['company', 'vehicle', 'operator'].includes(String(d.owner_type))
    ) {
      return [];
    }
    return [
      {
        id,
        requirementCode: text(d.requirement_code) ?? '',
        requirementName: text(d.requirement_name) ?? '—',
        requiresExpiry: d.requires_expiry === true,
        ownerType: d.owner_type as VerificationOwnerType,
        ownerLabel: text(d.owner_label),
        status: d.status,
        reviewNotes: text(d.review_notes),
        reviewSource: text(d.review_source),
        expiresAt: text(d.expires_at),
        submittedAt,
        fileName: text(d.file_name),
        ineQrUrl: text(d.ine_qr_url),
        csfQrUrl: text(d.csf_qr_url),
        sourceCheck: parseCsfCheck(d.source_check),
      },
    ];
  });
}

/** The file out of the json of logistics_verification_company; null if it is not one. */
export function parseVerificationCompany(raw: unknown): VerificationCompanyFile | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const root = raw as Record<string, unknown>;
  const c = root.company;
  if (typeof c !== 'object' || c === null) return null;
  const company = c as Record<string, unknown>;
  if (
    typeof company.id !== 'string' ||
    typeof company.legal_name !== 'string' ||
    !(COMPANY_TYPES as readonly unknown[]).includes(company.type) ||
    !isStatus(company.status)
  ) {
    return null;
  }
  const strings = (value: unknown): string[] =>
    Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : [];
  return {
    company: {
      id: company.id,
      legalName: company.legal_name,
      rfc: typeof company.rfc === 'string' ? company.rfc : '',
      type: company.type as CompanyType,
      status: company.status,
      statusReason: text(company.status_reason),
      taxpayerType: taxpayer(company.taxpayer_type),
      legalRepresentativeName: text(company.legal_representative_name),
      address: text(company.address),
      missingFields: strings(company.missing_fields),
    },
    documents: verificationDocuments(root.documents),
    documentsTotal: count(root.documents_total),
    missingDocuments: strings(root.missing_documents),
    satListings: list(root.sat_listings).flatMap((row): SatListingRow[] =>
      typeof row.list === 'string'
        ? [
            {
              list: row.list,
              listed: row.listed === true,
              status: text(row.status),
              published_on: text(row.published_on),
              list_date: text(row.list_date),
              imported_at: text(row.imported_at),
            },
          ]
        : [],
    ),
    history: list(root.history).flatMap((h): VerificationHistoryEntry[] => {
      const id = text(h.id);
      const createdAt = text(h.created_at);
      if (
        !id ||
        !createdAt ||
        !isStatus(h.status) ||
        !isStatus(h.previous_status) ||
        (h.subject !== 'document' && h.subject !== 'company')
      ) {
        return [];
      }
      return [
        {
          id,
          subject: h.subject,
          documentId: text(h.document_id),
          requirementName: text(h.requirement_name),
          previousStatus: h.previous_status,
          status: h.status,
          notes: text(h.notes),
          reviewerName: text(h.reviewer_name),
          reviewerRole: text(h.reviewer_role),
          source: text(h.source) ?? 'manual',
          createdAt,
        },
      ];
    }),
  };
}

// ---------------------------------------------------------------------------
// The documents of the file, a page at a time (M2b)
// ---------------------------------------------------------------------------

// The edge functions import this module, so it takes no schema library: a plain pattern.
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Documents per page of the reviewer's file. */
export const VERIFICATION_FILE_PAGE_SIZE = 25;

/** Which page of the documents of the file the URL asks for, and which document it points to. */
export interface VerificationFileParams {
  page: number;
  /** A document to land on (a queue link): its page wins over `page`. */
  documentId: string | null;
}

/**
 * The page and the target document from an untrusted query string: `revision`
 * (1 to 1,000,000, else the first) and `doc` (a UUID, else none).
 */
export function parseVerificationFileParams(
  params: Record<string, string | string[] | undefined>,
): VerificationFileParams {
  const raw = Array.isArray(params.doc) ? params.doc[0] : params.doc;
  return {
    page: parsePageParam(params.revision),
    documentId: raw !== undefined && UUID_PATTERN.test(raw) ? raw.toLowerCase() : null,
  };
}

/** One page of the documents of the file, and where it starts. */
export interface VerificationDocumentsPage extends PageOf<VerificationDocument> {
  /** 1-based page the rows belong to (the one the target document is on, when there is one). */
  page: number;
  /** Whether the document the URL pointed to is in this company. */
  targetFound: boolean;
}

/**
 * One page out of the json of logistics_verification_company_documents; null
 * if it is not one. The page number comes from the offset the RPC used, which
 * is the start of the page of the target document when there is one.
 */
export function parseVerificationDocumentsFilePage(raw: unknown): VerificationDocumentsPage | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const root = raw as Record<string, unknown>;
  if (!Array.isArray(root.items)) return null;
  const items = verificationDocuments(root.items);
  return {
    items,
    total: Math.max(count(root.total), items.length),
    page: pageFromOffset(count(root.offset), Math.max(count(root.limit), 1)),
    targetFound: root.target_found === true,
  };
}

/**
 * Whether a company can be approved from what the file shows: no fiscal datum
 * and no required document missing. The RPC repeats it; this only decides
 * whether the screen offers "Aprobar" with a warning.
 */
export function companyReadyToApprove(
  file: Pick<VerificationCompanyFile, 'missingDocuments'> & {
    company: Pick<VerificationCompanyFile['company'], 'missingFields'>;
  },
): boolean {
  return file.company.missingFields.length === 0 && file.missingDocuments.length === 0;
}

/** The decisions Logística can take on a company in `status`: approve or reject, never suspend. */
export function logisticsCompanyDecisions(status: VerificationStatus): CompanyReviewDecision[] {
  switch (status) {
    case 'pending_review':
      return ['approve', 'reject'];
    case 'rejected':
      return ['approve'];
    default:
      return [];
  }
}

// ---------------------------------------------------------------------------
// Invitations of a client or a carrier
// ---------------------------------------------------------------------------

export const COMPANY_INVITATION_KINDS = ['client_company', 'carrier_company'] as const;
export type CompanyInvitationKind = (typeof COMPANY_INVITATION_KINDS)[number];

export interface CompanyInvitationRow {
  id: string;
  kind: CompanyInvitationKind;
  inviteeName: string | null;
  createdAt: string;
  expiresAt: string;
  acceptedAt: string | null;
  revokedAt: string | null;
  createdByName: string | null;
  acceptedCompanyId: string | null;
  acceptedCompanyName: string | null;
}

export type CompanyInvitationState = 'pending' | 'accepted' | 'revoked' | 'expired';

/** Where a link stands. A revoked one stays revoked after its date; a used one stays used. */
export function companyInvitationState(
  row: Pick<CompanyInvitationRow, 'acceptedAt' | 'revokedAt' | 'expiresAt'>,
  now: Date = new Date(),
): CompanyInvitationState {
  if (row.acceptedAt) return 'accepted';
  if (row.revokedAt) return 'revoked';
  return new Date(row.expiresAt).getTime() <= now.getTime() ? 'expired' : 'pending';
}
