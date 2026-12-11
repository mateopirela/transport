'use server';

import { authErrors, ineQrCopy, uuidField } from '@transport/shared';
import { revalidatePath } from 'next/cache';

import { paths } from '../routing';
import { createClient } from '../supabase/server';
import { saveIneQr } from './ine-qr';

/** Saves the QR of an official id uploaded before, while it waits for review. */
export async function attachIneQr(documentId: unknown, url: unknown): Promise<{ error?: string }> {
  const id = uuidField.safeParse(documentId);
  if (!id.success) return { error: ineQrCopy.saveFailed };
  const supabase = await createClient();
  if (!supabase) return { error: authErrors.notConfigured };
  const result = await saveIneQr(supabase, id.data, url);
  if (!result.error) {
    // The screens that list documents: the review, the client's and the fleet's.
    revalidatePath(paths.review);
    revalidatePath(paths.shipperCompany);
    revalidatePath(paths.carrier, 'layout');
  }
  return result;
}
