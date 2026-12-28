'use server';

import { authErrors, logisticsLoadsCopy, uuidField } from '@transport/shared';
import { revalidatePath } from 'next/cache';

import type { FormState } from '../forms';
import { logisticsLoadPath, paths } from '../routing';
import { createClient } from '../supabase/server';
import { cancelLoadErrorMessage } from './cancel-errors';

const e = logisticsLoadsCopy.cancel.errors;

/** Longest cancellation reason (the RPC refuses more). */
const REASON_MAX = 1000;

/**
 * Cancels a load of a client, with the reason (L-D3): logistics_cancel_load
 * decides who may (the principal, or an employee with loads.cancel) and when.
 */
export async function cancelLogisticsLoadAction(
  _prev: FormState,
  formData: FormData,
): Promise<FormState> {
  const loadId = uuidField.safeParse(formData.get('loadId'));
  if (!loadId.success) return { error: e.notFound };
  const raw = formData.get('reason');
  const reason = typeof raw === 'string' ? raw.trim() : '';
  if (reason === '') return { fieldErrors: { reason: e.reasonRequired } };
  if (reason.length > REASON_MAX) return { fieldErrors: { reason: e.reasonTooLong } };

  const supabase = await createClient();
  if (!supabase) return { error: authErrors.notConfigured };
  const { error } = await supabase.rpc('logistics_cancel_load', {
    p_load_id: loadId.data,
    p_reason: reason,
  });
  if (error) return { error: cancelLoadErrorMessage(error) };
  revalidatePath(logisticsLoadPath(loadId.data));
  revalidatePath(paths.logisticsLoads);
  revalidatePath(paths.logistics, 'layout');
  return {};
}
