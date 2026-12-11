import 'server-only';

import { ineQrCopy, normalizeIneQrUrl } from '@transport/shared';

import type { Supabase } from '../viewer';

/** The address of the INE that came with an upload (DocumentUpload), or null. */
export function ineQrUrlOf(input: unknown): string | null {
  if (typeof input !== 'object' || input === null) return null;
  const { ineQrUrl } = input as Record<string, unknown>;
  return typeof ineQrUrl === 'string' && ineQrUrl !== '' ? ineQrUrl : null;
}

/**
 * Saves the page of the INE read from the QR on an official id that waits for
 * review (attach_ine_qr, D16-E4). Postgres decides who may and checks the
 * address again; the check here only gives a clearer message first.
 */
export async function saveIneQr(
  supabase: Supabase,
  documentId: string,
  url: unknown,
): Promise<{ error?: string }> {
  const page = typeof url === 'string' ? normalizeIneQrUrl(url) : null;
  if (!page) return { error: ineQrCopy.notIne };
  const { error } = await supabase.rpc('attach_ine_qr', {
    p_document_id: documentId,
    p_url: page,
  });
  if (!error) return {};
  if (error.code === '55000') return { error: ineQrCopy.alreadyReviewed };
  if (error.details === 'ine_url') return { error: ineQrCopy.notIne };
  return { error: ineQrCopy.saveFailed };
}
