'use server';

import { authErrors, ineQrCopy, uuidField } from '@transport/shared';
import { revalidatePath } from 'next/cache';

import { paths } from '../routing';
import { createClient } from '../supabase/server';
import { saveDocumentQr } from './ine-qr';

/**
 * Saves the QR of a document uploaded before, while it waits for review: the
 * INE's on an official id (D16-E4) or the SAT's on a constancia (X1).
 */
export async function attachDocumentQr(
  kind: unknown,
  documentId: unknown,
  url: unknown,
): Promise<{ error?: string }> {
  const id = uuidField.safeParse(documentId);
  if (!id.success || (kind !== 'ine' && kind !== 'csf')) return { error: ineQrCopy.saveFailed };
  const supabase = await createClient();
  if (!supabase) return { error: authErrors.notConfigured };
  const result = await saveDocumentQr(supabase, kind, id.data, url);
  if (!result.error) {
    // The screens that list documents: the review, the client's and the fleet's.
    revalidatePath(paths.review);
    revalidatePath(paths.shipperCompany);
    revalidatePath(paths.carrier, 'layout');
  }
  return result;
}
