// The Directorio of Logística (L8, docs/plan-logistica.md): the filters of the
// list and the shape of what the two RPCs return. Nothing here authorizes
// anything: Postgres does (logistics_directory_list, logistics_directory_company).
// These are the pure parts the screens use, so Vitest covers them.
import {
  COMPANY_TYPES,
  VERIFICATION_STATUSES,
  type CompanyType,
  type VerificationStatus,
} from './enums';
import { parsePageParam, type PageOf } from './paging';

/** Rows per page of the list. */
export const DIRECTORY_PAGE_SIZE = 25;

/** Rows per page of the fleet and of the documents in the file of a company (M2). */
export const DIRECTORY_FILE_PAGE_SIZE = 25;

/** Which page of each long list of a company's file the URL asks for (M2). */
export interface DirectoryFilePages {
  fleet: number;
  documents: number;
  /** The clients' ratings of a carrier (N7). */
  ratings: number;
}

/**
 * The pages of the file of a company from an untrusted query string: `unidades`
 * for the fleet, `documentos` for the documents and `evaluaciones` for the
 * ratings. Each is at least 1 and at
 * most 1,000,000; anything else is the first page.
 */
export function parseDirectoryFilePages(params: Record<string, Param>): DirectoryFilePages {
  return {
    fleet: parsePageParam(params.unidades),
    documents: parsePageParam(params.documentos),
    ratings: parsePageParam(params.evaluaciones),
  };
}

export interface DirectoryFilters {
  kind: CompanyType | null;
  status: VerificationStatus | null;
  search: string;
  expiredOnly: boolean;
  page: number;
}

type Param = string | string[] | undefined;

function first(value: Param): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

/**
 * The filters of the list from an untrusted query string. Anything unknown is
 * "no filter"; the search is trimmed and cut at 100 characters (the limit of
 * the RPC); the page is at least 1.
 */
export function parseDirectoryFilters(params: Record<string, Param>): DirectoryFilters {
  const kind = first(params.tipo);
  const status = first(params.estado);
  const page = Number.parseInt(first(params.p) ?? '', 10);
  return {
    kind: (COMPANY_TYPES as readonly string[]).includes(kind ?? '') ? (kind as CompanyType) : null,
    status: (VERIFICATION_STATUSES as readonly string[]).includes(status ?? '')
      ? (status as VerificationStatus)
      : null,
    search: (first(params.q) ?? '').trim().slice(0, 100),
    expiredOnly: first(params.vencidos) === '1',
    page: Number.isFinite(page) ? Math.min(Math.max(page, 1), 1000) : 1,
  };
}

/** The numbers of one company, as both RPCs return them. Money is null unless the caller is the principal. */
export interface DirectoryStats {
  tripsTotal: number;
  tripsActive: number;
  tripsCompleted: number;
  tripsCancelled: number;
  routesCount: number;
  lastTripAt: string | null;
  incidentsTotal: number;
  incidentsOpen: number;
  fleetCount: number;
  availableCount: number;
  operatorsCount: number;
  documentsRequired: number;
  documentsMissing: number;
  documentsExpired: number;
  billedCents: number | null;
  pendingCents: number | null;
}

function count(value: unknown): number {
  const n = typeof value === 'string' ? Number(value) : value;
  return typeof n === 'number' && Number.isFinite(n) && n >= 0 ? Math.trunc(n) : 0;
}

function cents(value: unknown): number | null {
  if (value === null || value === undefined) return null;
  const n = typeof value === 'string' ? Number(value) : value;
  return typeof n === 'number' && Number.isSafeInteger(n) ? n : null;
}

function text(value: unknown): string | null {
  return typeof value === 'string' && value.trim() !== '' ? value : null;
}

/** The numbers out of a row of the list or of the `stats` of a file (snake_case, as Postgres names them). */
export function parseDirectoryStats(raw: unknown): DirectoryStats {
  const row = (typeof raw === 'object' && raw !== null ? raw : {}) as Record<string, unknown>;
  return {
    tripsTotal: count(row.trips_total),
    tripsActive: count(row.trips_active),
    tripsCompleted: count(row.trips_completed),
    tripsCancelled: count(row.trips_cancelled),
    routesCount: count(row.routes_count),
    lastTripAt: text(row.last_trip_at),
    incidentsTotal: count(row.incidents_total),
    incidentsOpen: count(row.incidents_open),
    fleetCount: count(row.fleet_count),
    availableCount: count(row.available_count),
    operatorsCount: count(row.operators_count),
    documentsRequired: count(row.documents_required),
    documentsMissing: count(row.documents_missing),
    documentsExpired: count(row.documents_expired),
    billedCents: cents(row.billed_cents),
    pendingCents: cents(row.pending_cents),
  };
}

/**
 * Compliance: the share of the required documents the company has approved and
 * current. Null when it must present none (there is nothing to be compliant with).
 */
export function directoryCompliance(
  stats: Pick<DirectoryStats, 'documentsRequired' | 'documentsMissing'>,
): { met: number; required: number; percent: number } | null {
  if (stats.documentsRequired <= 0) return null;
  const met = Math.max(stats.documentsRequired - stats.documentsMissing, 0);
  return {
    met,
    required: stats.documentsRequired,
    percent: Math.round((met / stats.documentsRequired) * 100),
  };
}

/** What asks Logística to look at a company: the reasons, most urgent first. */
export type DirectoryAttention = 'expired_documents' | 'open_incidents' | 'missing_documents';

export function directoryAttention(
  stats: Pick<DirectoryStats, 'documentsExpired' | 'incidentsOpen' | 'documentsMissing'>,
): DirectoryAttention[] {
  const reasons: DirectoryAttention[] = [];
  if (stats.documentsExpired > 0) reasons.push('expired_documents');
  if (stats.incidentsOpen > 0) reasons.push('open_incidents');
  if (stats.documentsMissing > 0) reasons.push('missing_documents');
  return reasons;
}

export interface DirectoryCompany {
  id: string;
  legalName: string;
  rfc: string;
  type: CompanyType;
  status: VerificationStatus;
  taxpayerType: string | null;
  isOwnerOperator: boolean;
  contactName: string | null;
  contactEmail: string | null;
  contactPhone: string | null;
  legalRepresentativeName: string | null;
  address: string | null;
  createdAt: string | null;
}

export interface DirectoryRoute {
  origin: string;
  destination: string;
  trips: number;
}

export interface DirectoryUnit {
  id: string;
  plate: string;
  fleetNumber: string | null;
  kind: string | null;
  unitType: string | null;
  capacityKg: number | null;
  missingDocuments: number;
  availableCity: string | null;
  availableState: string | null;
  availableFrom: string | null;
}

export interface DirectoryDocument {
  id: string;
  requirement: string;
  ownerType: 'company' | 'vehicle' | 'operator';
  ownerLabel: string | null;
  status: VerificationStatus;
  expiresAt: string | null;
  expired: boolean;
}

export interface DirectoryProfile {
  company: DirectoryCompany;
  stats: DirectoryStats;
  routes: DirectoryRoute[];
  fleet: DirectoryUnit[];
  documents: DirectoryDocument[];
  missingDocuments: string[];
  /** How many units and documents the company has in all (the lists are read a page at a time). */
  fleetTotal: number;
  documentsTotal: number;
}

function list(value: unknown): Record<string, unknown>[] {
  return Array.isArray(value)
    ? value.filter(
        (item): item is Record<string, unknown> => typeof item === 'object' && item !== null,
      )
    : [];
}

function directoryUnits(raw: unknown): DirectoryUnit[] {
  return list(raw).map((v) => ({
    id: text(v.id) ?? '',
    plate: text(v.plate) ?? '—',
    fleetNumber: text(v.fleet_number),
    kind: text(v.kind),
    unitType: text(v.unit_type),
    capacityKg: typeof v.capacity_kg === 'number' ? v.capacity_kg : null,
    missingDocuments: count(v.missing_documents),
    availableCity: text(v.available_city),
    availableState: text(v.available_state),
    availableFrom: text(v.available_from),
  }));
}

function directoryDocuments(raw: unknown): DirectoryDocument[] {
  return list(raw)
    .filter(
      (d) =>
        (VERIFICATION_STATUSES as readonly unknown[]).includes(d.status) &&
        ['company', 'vehicle', 'operator'].includes(String(d.owner_type)),
    )
    .map((d) => ({
      id: text(d.id) ?? '',
      requirement: text(d.requirement) ?? '—',
      ownerType: d.owner_type as DirectoryDocument['ownerType'],
      ownerLabel: text(d.owner_label),
      status: d.status as VerificationStatus,
      expiresAt: text(d.expires_at),
      expired: d.expired === true,
    }));
}

function pageTotal(raw: unknown): number | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const root = raw as Record<string, unknown>;
  return Array.isArray(root.items) ? count(root.total) : null;
}

/** One page of the fleet out of the json of logistics_directory_company_vehicles; null if it is not one. */
export function parseDirectoryUnitsPage(raw: unknown): PageOf<DirectoryUnit> | null {
  const total = pageTotal(raw);
  if (total === null) return null;
  const items = directoryUnits((raw as Record<string, unknown>).items);
  return { items, total: Math.max(total, items.length) };
}

/** One page of the documents out of the json of logistics_directory_company_documents; null if it is not one. */
export function parseDirectoryDocumentsPage(raw: unknown): PageOf<DirectoryDocument> | null {
  const total = pageTotal(raw);
  if (total === null) return null;
  const items = directoryDocuments((raw as Record<string, unknown>).items);
  return { items, total: Math.max(total, items.length) };
}

/** The file of a company out of the json of logistics_directory_company or of logistics_directory_company_summary (no fleet or documents then); null if it is not one. */
export function parseDirectoryProfile(raw: unknown): DirectoryProfile | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const root = raw as Record<string, unknown>;
  const company = root.company;
  if (typeof company !== 'object' || company === null) return null;
  const c = company as Record<string, unknown>;
  const type = c.type;
  const status = c.status;
  if (
    typeof c.id !== 'string' ||
    typeof c.legal_name !== 'string' ||
    !(COMPANY_TYPES as readonly unknown[]).includes(type) ||
    !(VERIFICATION_STATUSES as readonly unknown[]).includes(status)
  ) {
    return null;
  }
  return {
    company: {
      id: c.id,
      legalName: c.legal_name,
      rfc: typeof c.rfc === 'string' ? c.rfc : '',
      type: type as CompanyType,
      status: status as VerificationStatus,
      taxpayerType: text(c.taxpayer_type),
      isOwnerOperator: c.is_owner_operator === true,
      contactName: text(c.contact_name),
      contactEmail: text(c.contact_email),
      contactPhone: text(c.contact_phone),
      legalRepresentativeName: text(c.legal_representative_name),
      address: text(c.address),
      createdAt: text(c.created_at),
    },
    stats: parseDirectoryStats(root.stats),
    routes: list(root.routes).map((r) => ({
      origin: text(r.origin_city) ?? '—',
      destination: text(r.destination_city) ?? '—',
      trips: count(r.trips),
    })),
    fleet: directoryUnits(root.fleet),
    documents: directoryDocuments(root.documents),
    fleetTotal: count(root.fleet_total),
    documentsTotal: count(root.documents_total),
    missingDocuments: Array.isArray(root.missing_documents)
      ? root.missing_documents.filter((n): n is string => typeof n === 'string')
      : [],
  };
}
