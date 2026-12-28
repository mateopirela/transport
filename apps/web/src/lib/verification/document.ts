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

/** Whether the QR of `kind` was already saved on the document. */
export function documentQrScanned(
  kind: DocumentQrKind,
  document: Pick<WebDocument, 'ine_qr_url' | 'csf_qr_url'>,
): boolean {
  return Boolean(kind === 'csf' ? document.csf_qr_url : document.ine_qr_url);
}
