import { documentQrKind, type DocumentQrKind, type SubmittedDocument } from '@transport/shared';

/**
 * A submitted document with the page its QR holds, when somebody read it: the
 * INE's (D16-E4) or the constancia's (X1).
 */
export type WebDocument = SubmittedDocument & {
  ine_qr_url?: string | null;
  csf_qr_url?: string | null;
};

/**
 * Which QR may be read (again) on a document that is already uploaded: an
 * official id or a constancia that still waits for the admin; null otherwise.
 */
export function readableDocumentQr(
  requirementCode: string,
  document: Pick<WebDocument, 'status'> | null | undefined,
): DocumentQrKind | null {
  return document?.status === 'pending_review' ? documentQrKind(requirementCode) : null;
}

/** Statuses that mean the document was accepted, so its validity matters. */
const ACCEPTED_STATUSES = new Set(['verified', 'approved', 'auto_verified', 'manually_verified']);

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Whether the document is past its validity date. A date-only value (YYYY-MM-DD)
 * stays valid through the end of that day. Documents without a date, or already
 * rejected, are never expired by this check.
 */
export function isDocumentExpired(
  document: { status?: string | null; expires_at?: string | null } | null | undefined,
  now: Date = new Date(),
): boolean {
  if (!document) return false;
  if (document.status === 'expired') return true;
  if (!document.status || !ACCEPTED_STATUSES.has(document.status)) return false;
  if (!document.expires_at) return false;
  const parsed = new Date(document.expires_at);
  if (Number.isNaN(parsed.getTime())) return false;
  const limit = document.expires_at.length <= 10 ? parsed.getTime() + DAY_MS : parsed.getTime();
  return limit <= now.getTime();
}

/**
 * The status to show: 'expired' (its own state, never "rejected") when the
 * validity date has passed; otherwise the stored status unchanged.
 */
export function documentDisplayStatus(
  document: { status: string; expires_at?: string | null },
  now: Date = new Date(),
): string {
  return isDocumentExpired(document, now) ? 'expired' : document.status;
}

/** Whether the QR of `kind` was already saved on the document. */
export function documentQrScanned(
  kind: DocumentQrKind,
  document: Pick<WebDocument, 'ine_qr_url' | 'csf_qr_url'>,
): boolean {
  return Boolean(kind === 'csf' ? document.csf_qr_url : document.ine_qr_url);
}
