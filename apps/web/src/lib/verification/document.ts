import { acceptsIneQr, type SubmittedDocument } from '@transport/shared';

/** A submitted document with the page of the INE its QR holds, when somebody read it (D16-E4). */
export type WebDocument = SubmittedDocument & { ine_qr_url?: string | null };

/**
 * Whether the QR of the INE may be read (again) on a document that is already
 * uploaded: an official id that still waits for the admin.
 */
export function canReadIneQr(
  requirementCode: string,
  document: Pick<WebDocument, 'status'> | null | undefined,
): boolean {
  return document?.status === 'pending_review' && acceptsIneQr(requirementCode);
}
