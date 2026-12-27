import 'server-only';

import {
  csfQrCopy,
  DOCUMENT_QR_RPC,
  ineQrCopy,
  normalizeDocumentQrUrl,
  type DocumentQrKind,
} from '@transport/shared';

import type { Supabase } from '../viewer';

/**
 * The QR that came with an upload (DocumentUpload): the INE's (`ineQrUrl`,
 * D16-E4) or the constancia's (`csfQrUrl`, X1), or null.
 */
export function documentQrOf(input: unknown): { kind: DocumentQrKind; url: string } | null {
  if (typeof input !== 'object' || input === null) return null;
  const { ineQrUrl, csfQrUrl } = input as Record<string, unknown>;
  if (typeof ineQrUrl === 'string' && ineQrUrl !== '') return { kind: 'ine', url: ineQrUrl };
  if (typeof csfQrUrl === 'string' && csfQrUrl !== '') return { kind: 'csf', url: csfQrUrl };
  return null;
}

/** What to say about a QR of `kind`. */
export function documentQrCopy(kind: DocumentQrKind) {
  const copy = kind === 'csf' ? csfQrCopy : ineQrCopy;
  return {
    notMatching: kind === 'csf' ? csfQrCopy.notMatching : ineQrCopy.notIne,
    alreadyReviewed: copy.alreadyReviewed,
    saveFailed: copy.saveFailed,
  };
}

/**
 * Saves the page read from the QR of a document that waits for review:
 * attach_ine_qr on an official id (D16-E4), attach_csf_qr on a constancia
 * (X1). Postgres decides who may and checks the address again; the check
 * here only gives a clearer message first.
 */
export async function saveDocumentQr(
  supabase: Supabase,
  kind: DocumentQrKind,
  documentId: string,
  url: unknown,
): Promise<{ error?: string }> {
  const copy = documentQrCopy(kind);
  const page = typeof url === 'string' ? normalizeDocumentQrUrl(kind, url) : null;
  if (!page) return { error: copy.notMatching };
  const { error } = await supabase.rpc(DOCUMENT_QR_RPC[kind], {
    p_document_id: documentId,
    p_url: page,
  });
  if (!error) return {};
  if (error.code === '55000') return { error: copy.alreadyReviewed };
  if (error.details === 'ine_url' || error.details === 'sat_url')
    return { error: copy.notMatching };
  return { error: copy.saveFailed };
}
