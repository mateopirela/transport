import { csfQrCopy, DOCUMENT_QR_RPC, ineQrCopy, type DocumentQrKind } from '@transport/shared';

import type { Supabase } from './supabase';

/**
 * Saves the page of a QR on a document waiting for review: the INE's on an
 * official id (attach_ine_qr, D16-E4), the SAT's on a constancia
 * (attach_csf_qr, X1). Postgres checks it again.
 */
export async function attachIneQr(
  client: Supabase,
  documentId: string,
  url: string,
  kind: DocumentQrKind = 'ine',
): Promise<void> {
  const { error } = await client.rpc(DOCUMENT_QR_RPC[kind], {
    p_document_id: documentId,
    p_url: url,
  });
  if (error) throw error;
}

/** What to say when it was not saved: the document was reviewed meanwhile, or anything else. */
export function ineQrErrorMessage(error: unknown, kind: DocumentQrKind = 'ine'): string {
  const copy = kind === 'csf' ? csfQrCopy : ineQrCopy;
  const code = typeof error === 'object' && error !== null && 'code' in error ? error.code : null;
  return code === '55000' ? copy.alreadyReviewed : copy.saveFailed;
}
