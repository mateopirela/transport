import { ineQrCopy } from '@transport/shared';

import type { Supabase } from './supabase';

/** Saves the page of the INE on an official id waiting for review (attach_ine_qr checks it again). */
export async function attachIneQr(
  client: Supabase,
  documentId: string,
  url: string,
): Promise<void> {
  const { error } = await client.rpc('attach_ine_qr', { p_document_id: documentId, p_url: url });
  if (error) throw error;
}

/** What to say when it was not saved: the document was reviewed meanwhile, or anything else. */
export function ineQrErrorMessage(error: unknown): string {
  const code = typeof error === 'object' && error !== null && 'code' in error ? error.code : null;
  return code === '55000' ? ineQrCopy.alreadyReviewed : ineQrCopy.saveFailed;
}
