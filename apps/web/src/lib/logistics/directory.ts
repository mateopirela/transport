import { createClient } from '@/lib/supabase/server';

export const DIRECTORY_KINDS = ['client', 'carrier', 'vehicle', 'operator'] as const;
export type DirectoryKind = (typeof DIRECTORY_KINDS)[number];

export const DIRECTORY_PAGE_SIZE = 20;
const MAX_PAGE_SIZE = 100;

export type DirectoryStatusFilter = 'all' | 'pending' | 'verified' | 'rejected';

export interface DirectoryRow {
  id: string;
  kind: DirectoryKind;
  name: string;
  verificationStatus: string;
  pendingCount: number;
  createdAt: string | null;
}

export interface DirectoryPage {
  rows: DirectoryRow[];
  total: number;
  page: number;
  pageSize: number;
  pageCount: number;
}

export interface ReviewSignal {
  code: string;
  label: string | null;
  severity: string | null;
  detail: string | null;
}

export interface ReviewDocument {
  id: string;
  entityKind: DirectoryKind;
  entityId: string;
  entityName: string;
  documentType: string;
  status: string;
  requiresManualReview: boolean;
  manualReviewReason: string | null;
  signals: ReviewSignal[];
  uploadedAt: string | null;
  expiresAt: string | null;
}

export interface ReviewHistoryEntry {
  id: string;
  documentId: string | null;
  documentType: string | null;
  decision: 'approve' | 'reject' | 'request_correction';
  reason: string | null;
  reviewerId: string | null;
  reviewerName: string | null;
  signalsSnapshot: ReviewSignal[];
  createdAt: string;
}

export interface DirectoryListParams {
  kind?: DirectoryKind;
  search?: string;
  status?: DirectoryStatusFilter;
  page?: number;
  pageSize?: number;
}

export interface DirectoryEntityDetail {
  entity: DirectoryRow;
  documents: ReviewDocument[];
  history: ReviewHistoryEntry[];
}

type RawRow = Record<string, unknown>;

export function parseDirectoryKind(value: string | null | undefined): DirectoryKind | null {
  return (DIRECTORY_KINDS as readonly string[]).includes(value ?? '')
    ? (value as DirectoryKind)
    : null;
}

export function parseStatusFilter(value: string | null | undefined): DirectoryStatusFilter {
  return value === 'pending' || value === 'verified' || value === 'rejected' ? value : 'all';
}

function str(value: unknown): string | null {
  return typeof value === 'string' ? value : null;
}

function num(value: unknown): number {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string') {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return 0;
}

function toRows(data: unknown): RawRow[] {
  return Array.isArray(data) ? (data as RawRow[]) : [];
}

function toSignals(value: unknown): ReviewSignal[] {
  if (!Array.isArray(value)) return [];
  return value
    .filter((item): item is RawRow => typeof item === 'object' && item !== null)
    .map((item) => ({
      code: str(item.code) ?? 'unknown',
      label: str(item.label),
      severity: str(item.severity),
      detail: str(item.detail),
    }));
}

function toDirectoryRow(row: RawRow): DirectoryRow {
  return {
    id: String(row.id),
    kind: parseDirectoryKind(str(row.kind)) ?? 'client',
    name: str(row.name) ?? '',
    verificationStatus: str(row.verification_status) ?? 'pending',
    pendingCount: num(row.pending_count),
    createdAt: str(row.created_at),
  };
}

function toReviewDocument(row: RawRow): ReviewDocument {
  return {
    id: String(row.document_id ?? row.id),
    entityKind: parseDirectoryKind(str(row.entity_kind)) ?? 'client',
    entityId: String(row.entity_id),
    entityName: str(row.entity_name) ?? '',
    documentType: str(row.document_type) ?? '',
    status: str(row.status) ?? 'pending',
    requiresManualReview: row.requires_manual_review === true,
    manualReviewReason: str(row.manual_review_reason),
    signals: toSignals(row.signals),
    uploadedAt: str(row.uploaded_at),
    expiresAt: str(row.expires_at),
  };
}

function toHistoryEntry(row: RawRow): ReviewHistoryEntry {
  const decision = str(row.decision);
  return {
    id: String(row.id),
    documentId: str(row.document_id),
    documentType: str(row.document_type),
    decision:
      decision === 'approve' || decision === 'reject' || decision === 'request_correction'
        ? decision
        : 'request_correction',
    reason: str(row.reason),
    reviewerId: str(row.reviewer_id),
    reviewerName: str(row.reviewer_name),
    signalsSnapshot: toSignals(row.signals_snapshot),
    createdAt: str(row.created_at) ?? '',
  };
}

async function callRpc(fn: string, args: Record<string, unknown>): Promise<unknown> {
  const supabase = await createClient();
  // The RPC argument/return types are intentionally loosened here; results are normalized above.
  const client = supabase as unknown as {
    rpc: (
      name: string,
      params: Record<string, unknown>,
    ) => Promise<{ data: unknown; error: { message: string } | null }>;
  };
  const { data, error } = await client.rpc(fn, args);
  if (error) {
    throw new Error(error.message);
  }
  return data;
}

/** Paginated and filterable directory (clients, carriers, vehicles, operators). */
export async function listDirectory(params: DirectoryListParams = {}): Promise<DirectoryPage> {
  const pageSize = Math.min(Math.max(Math.floor(params.pageSize ?? DIRECTORY_PAGE_SIZE), 1), MAX_PAGE_SIZE);
  const page = Math.max(Math.floor(params.page ?? 1), 1);
  const search = params.search?.trim() ?? '';

  const data = await callRpc('logistics_directory_list', {
    p_kind: params.kind ?? null,
    p_search: search.length > 0 ? search : null,
    p_status: params.status && params.status !== 'all' ? params.status : null,
    p_entity_id: null,
    p_limit: pageSize,
    p_offset: (page - 1) * pageSize,
  });

  const raw = toRows(data);
  const total = raw.length > 0 ? num(raw[0]?.total_count) : 0;

  return {
    rows: raw.map(toDirectoryRow),
    total,
    page,
    pageSize,
    pageCount: Math.max(Math.ceil(total / pageSize), 1),
  };
}

/** Documents that need a human decision (not auto-validated), oldest first. */
export async function getReviewQueue(
  options: { kind?: DirectoryKind; limit?: number } = {},
): Promise<ReviewDocument[]> {
  const limit = Math.min(Math.max(Math.floor(options.limit ?? 50), 1), MAX_PAGE_SIZE);
  const data = await callRpc('logistics_review_queue', {
    p_kind: options.kind ?? null,
    p_entity_id: null,
    p_only_pending: true,
    p_limit: limit,
  });
  return toRows(data).map(toReviewDocument);
}

/** Total pending manual-review documents, used for the navigation badge. */
export async function getPendingReviewCount(): Promise<number> {
  const data = await callRpc('logistics_review_queue', {
    p_kind: null,
    p_entity_id: null,
    p_only_pending: true,
    p_limit: MAX_PAGE_SIZE,
  });
  return toRows(data).length;
}

/** Review history for an entity, newest first. */
export async function getReviewHistory(
  kind: DirectoryKind,
  entityId: string,
  limit = 50,
): Promise<ReviewHistoryEntry[]> {
  const data = await callRpc('logistics_review_history', {
    p_entity_kind: kind,
    p_entity_id: entityId,
    p_limit: Math.min(Math.max(Math.floor(limit), 1), 200),
  });
  return toRows(data).map(toHistoryEntry);
}

/** Entity detail with documents (including automatic signals) and review history. */
export async function getDirectoryEntityDetail(
  kind: DirectoryKind,
  entityId: string,
): Promise<DirectoryEntityDetail | null> {
  const [entityData, documentsData, history] = await Promise.all([
    callRpc('logistics_directory_list', {
      p_kind: kind,
      p_search: null,
      p_status: null,
      p_entity_id: entityId,
      p_limit: 1,
      p_offset: 0,
    }),
    callRpc('logistics_review_queue', {
      p_kind: kind,
      p_entity_id: entityId,
      p_only_pending: false,
      p_limit: MAX_PAGE_SIZE,
    }),
    getReviewHistory(kind, entityId),
  ]);

  const entityRow = toRows(entityData)[0];
  if (!entityRow) return null;

  return {
    entity: toDirectoryRow(entityRow),
    documents: toRows(documentsData).map(toReviewDocument),
    history,
  };
}