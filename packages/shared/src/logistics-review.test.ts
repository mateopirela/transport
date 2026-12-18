import { describe, expect, it } from 'vitest';

import {
  REVIEW_REASON_MAX_LENGTH,
  classifyManualReview,
  requiresManualReview,
  summarizePendingReviews,
  validateReviewReason,
  type PendingReviewItem,
  type ReviewableDocument,
} from './logistics-review';

function doc(overrides: Partial<ReviewableDocument> = {}): ReviewableDocument {
  return {
    status: 'validated',
    inconsistencies: [],
    requiresSpecialAuthorization: false,
    ...overrides,
  };
}

function item(overrides: Partial<PendingReviewItem> = {}): PendingReviewItem {
  return {
    entityKind: 'carrier',
    status: 'validated',
    inconsistencies: [],
    requiresSpecialAuthorization: false,
    ...overrides,
  };
}

describe('classifyManualReview', () => {
  it('does not require manual review for an automatically validated document', () => {
    const result = classifyManualReview(doc());
    expect(result.requiresReview).toBe(false);
    expect(result.reasons).toEqual([]);
  });

  it('requires manual review when the document could not be validated', () => {
    const result = classifyManualReview(doc({ status: 'not_validable' }));
    expect(result.requiresReview).toBe(true);
    expect(result.reasons).toEqual(['not_validable']);
  });

  it('requires manual review when there are inconsistencies', () => {
    const result = classifyManualReview(doc({ inconsistencies: ['name_mismatch'] }));
    expect(result.requiresReview).toBe(true);
    expect(result.reasons).toEqual(['inconsistencies']);
  });

  it('requires manual review when special authorization is needed', () => {
    const result = classifyManualReview(doc({ requiresSpecialAuthorization: true }));
    expect(result.requiresReview).toBe(true);
    expect(result.reasons).toEqual(['special_authorization']);
  });

  it('collects every applicable reason', () => {
    const result = classifyManualReview(
      doc({
        status: 'not_validable',
        inconsistencies: ['expired'],
        requiresSpecialAuthorization: true,
      }),
    );
    expect(result.requiresReview).toBe(true);
    expect(result.reasons).toEqual(['not_validable', 'inconsistencies', 'special_authorization']);
  });

  it('does not ask for review on documents already decided by a human', () => {
    for (const status of ['approved', 'rejected', 'correction_requested'] as const) {
      const result = classifyManualReview(doc({ status, inconsistencies: ['x'] }));
      expect(result.requiresReview).toBe(false);
    }
  });

  it('does not ask for review on documents that are still pending', () => {
    expect(classifyManualReview(doc({ status: 'pending' })).requiresReview).toBe(false);
  });
});

describe('requiresManualReview', () => {
  it('mirrors the classification result', () => {
    expect(requiresManualReview(doc())).toBe(false);
    expect(requiresManualReview(doc({ status: 'not_validable' }))).toBe(true);
    expect(requiresManualReview(doc({ inconsistencies: ['x'] }))).toBe(true);
    expect(requiresManualReview(doc({ requiresSpecialAuthorization: true }))).toBe(true);
  });
});

describe('validateReviewReason', () => {
  it('does not require a reason to approve', () => {
    expect(validateReviewReason('approve', undefined)).toEqual({ ok: true, reason: null });
    expect(validateReviewReason('approve', '   ')).toEqual({ ok: true, reason: null });
  });

  it('keeps an optional reason when approving', () => {
    expect(validateReviewReason('approve', '  Todo en orden  ')).toEqual({
      ok: true,
      reason: 'Todo en orden',
    });
  });

  it('requires a reason to reject', () => {
    expect(validateReviewReason('reject', '')).toEqual({ ok: false, error: 'reason_required' });
    expect(validateReviewReason('reject', '   ')).toEqual({ ok: false, error: 'reason_required' });
    expect(validateReviewReason('reject', undefined)).toEqual({
      ok: false,
      error: 'reason_required',
    });
  });

  it('requires a reason to request a correction', () => {
    expect(validateReviewReason('request_correction', null)).toEqual({
      ok: false,
      error: 'reason_required',
    });
  });

  it('accepts and trims a valid reason when rejecting', () => {
    expect(validateReviewReason('reject', '  Documento ilegible ')).toEqual({
      ok: true,
      reason: 'Documento ilegible',
    });
  });

  it('rejects reasons that are too long', () => {
    const tooLong = 'a'.repeat(REVIEW_REASON_MAX_LENGTH + 1);
    expect(validateReviewReason('request_correction', tooLong)).toEqual({
      ok: false,
      error: 'reason_too_long',
    });
  });

  it('accepts a reason at the maximum length', () => {
    const atLimit = 'a'.repeat(REVIEW_REASON_MAX_LENGTH);
    expect(validateReviewReason('reject', atLimit)).toEqual({ ok: true, reason: atLimit });
  });
});

describe('summarizePendingReviews', () => {
  it('returns zero counts for an empty list', () => {
    expect(summarizePendingReviews([])).toEqual({
      total: 0,
      byKind: { client: 0, carrier: 0, vehicle: 0, operator: 0 },
    });
  });

  it('counts only documents that require manual review, by entity kind', () => {
    const summary = summarizePendingReviews([
      item({ entityKind: 'client', status: 'not_validable' }),
      item({ entityKind: 'carrier', inconsistencies: ['x'] }),
      item({ entityKind: 'carrier', requiresSpecialAuthorization: true }),
      item({ entityKind: 'vehicle' }),
      item({ entityKind: 'operator', status: 'approved' }),
      item({ entityKind: 'operator', status: 'not_validable' }),
    ]);
    expect(summary).toEqual({
      total: 4,
      byKind: { client: 1, carrier: 2, vehicle: 0, operator: 1 },
    });
  });

  it('counts a document once even with several reasons', () => {
    const summary = summarizePendingReviews([
      item({
        entityKind: 'vehicle',
        status: 'not_validable',
        inconsistencies: ['x'],
        requiresSpecialAuthorization: true,
      }),
    ]);
    expect(summary.byKind.vehicle).toBe(1);
    expect(summary.total).toBe(1);
  });
});
