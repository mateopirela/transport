'use server';

import {
  authErrors,
  carrierHoldErrorText,
  holdCarrierSchema,
  ratingsCopy,
  releaseCarrierSchema,
} from '@transport/shared';
import { revalidatePath } from 'next/cache';

import { formEntries, invalidForm, refillValues, type FormState } from '../forms';
import { logisticsDirectoryCompanyPath, paths } from '../routing';
import { createClient } from '../supabase/server';

// Stops and resumes publishing loads to a carrier (N7). Both RPCs check in
// Postgres that the caller is the principal or may verify the Directorio.

const c = ratingsCopy.hold;

function revalidateCarrier(companyId: string): void {
  revalidatePath(logisticsDirectoryCompanyPath(companyId));
  revalidatePath(paths.logisticsDirectory);
}

export async function holdCarrierAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const entries = formEntries(formData);
  const parsed = holdCarrierSchema.safeParse(entries);
  if (!parsed.success) return invalidForm(parsed.error, entries);
  const supabase = await createClient();
  if (!supabase) return { error: authErrors.notConfigured };
  const { error } = await supabase.rpc('logistics_hold_carrier', {
    p_company_id: parsed.data.companyId,
    p_reason: parsed.data.reason,
  });
  // Also after an error: somebody else may have just stopped it.
  revalidateCarrier(parsed.data.companyId);
  if (error) return { error: carrierHoldErrorText(error), values: refillValues(entries) };
  return { message: c.stopped };
}

export async function releaseCarrierAction(
  _prev: FormState,
  formData: FormData,
): Promise<FormState> {
  const entries = formEntries(formData);
  const parsed = releaseCarrierSchema.safeParse(entries);
  if (!parsed.success) return invalidForm(parsed.error, entries);
  const supabase = await createClient();
  if (!supabase) return { error: authErrors.notConfigured };
  const { error } = await supabase.rpc('logistics_release_carrier', {
    p_company_id: parsed.data.companyId,
    p_reason: parsed.data.reason,
  });
  revalidateCarrier(parsed.data.companyId);
  if (error) return { error: carrierHoldErrorText(error), values: refillValues(entries) };
  return { message: c.resumed };
}
