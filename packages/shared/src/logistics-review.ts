/**
 * Pure logic for the logistics directory manual review flow.
 *
 * Automatic verification stays untouched: only documents that the automatic
 * flow could not settle (not validable, inconsistent or needing a special
 * authorization) are surfaced for a human decision.
 */
import type { ReviewDecision } from './enums';

export const REVIEW_ENTITY_KINDS = ['client', 'carrier', 'vehicle', 'operator'] as const;
export type ReviewEntityKind = (typeof REVIEW_ENTITY_KINDS)[number];

export type ManualReviewDecision = ReviewDecision;

/** Outcome of the automatic verification (and any later human decision) of a document. */
export const DOCUMENT_REVIEW_STATUSES = [
  'pending',
  'validated',
  'not_validable',
  'inconsistent',
  'approved',
  'rejected',
  'correction_requested',
] as const;
export type DocumentReviewStatus = (typeof DOCUMENT_REVIEW_STATUSES)[number];

export const MANUAL_REVIEW_REASONS = [
  'not_validable',
  'inconsistencies',
  'special_authorization',
] as const;
export type ManualReviewReason = (typeof MANUAL_REVIEW_REASONS)[number];

export const REVIEW_REASON_MAX_LENGTH = 500;

export interface ReviewableDocument {
  status: DocumentReviewStatus;
  /** Inconsistencies detected by the automatic verification. */
  inconsistencies?: readonly string[] | null;
  /** Whether the document needs a special authorization from a human. */
  requiresSpecialAuthorization?: boolean | null;
}

export interface ManualReviewClassification {
  requiresReview: boolean;
  reasons: ManualReviewReason[];
}

/** Statuses where a human already decided or the owner must act first. */
const SETTLED_BY_HUMAN_OR_OWNER: ReadonlySet<DocumentReviewStatus> = new Set([
  'approved',
  'rejected',
  'correction_requested',
]);

/**
 * Decides whether a document needs a manual review and why.
 * Documents validated automatically without special authorization never do.
 */
export function classifyManualReview(doc: ReviewableDocument): ManualReviewClassification {
  if (SETTLED_BY_HUMAN_OR_OWNER.has(doc.status) || doc.status === 'pending') {
    return { requiresReview: false, reasons: [] };
  }

  const reasons: ManualReviewReason[] = [];

  if (doc.status === 'not_validable') {
    reasons.push('not_validable');
  }
  if (doc.status === 'inconsistent' || (doc.inconsistencies?.length ?? 0) > 0) {
    reasons.push('inconsistencies');
  }
  if (doc.requiresSpecialAuthorization === true) {
    reasons.push('special_authorization');
  }

  return { requiresReview: reasons.length > 0, reasons };
}

export function requiresManualReview(doc: ReviewableDocument): boolean {
  return classifyManualReview(doc).requiresReview;
}

export type ReviewReasonError = 'reason_required' | 'reason_too_long';

export type ReviewReasonResult =
  | { ok: true; reason: string | null }
  | { ok: false; error: ReviewReasonError };

/** Whether the decision demands a written reason. */
export function reasonRequiredFor(decision: ManualReviewDecision): boolean {
  return decision === 'reject' || decision === 'request_correction';
}

/**
 * Validates and normalizes the reason of a decision. The reason is mandatory
 * when rejecting or requesting a correction, and optional when approving.
 */
export function validateReviewReason(
  decision: ManualReviewDecision,
  reason: string | null | undefined,
): ReviewReasonResult {
  const trimmed = (reason ?? '').trim();

  if (trimmed.length > REVIEW_REASON_MAX_LENGTH) {
    return { ok: false, error: 'reason_too_long' };
  }
  if (reasonRequiredFor(decision) && trimmed.length === 0) {
    return { ok: false, error: 'reason_required' };
  }
  return { ok: true, reason: trimmed.length > 0 ? trimmed : null };
}

export interface PendingReviewItem extends ReviewableDocument {
  entityKind: ReviewEntityKind;
}

export interface PendingReviewSummary {
  total: number;
  byKind: Record<ReviewEntityKind, number>;
}

/** Counts the documents that need manual review, grouped by entity kind. */
export function summarizePendingReviews(items: readonly PendingReviewItem[]): PendingReviewSummary {
  const byKind: Record<ReviewEntityKind, number> = {
    client: 0,
    carrier: 0,
    vehicle: 0,
    operator: 0,
  };
  let total = 0;

  for (const item of items) {
    if (requiresManualReview(item)) {
      byKind[item.entityKind] += 1;
      total += 1;
    }
  }

  return { total, byKind };
}
