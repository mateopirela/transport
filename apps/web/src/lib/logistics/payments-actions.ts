'use server';

import {
  authErrors,
  isOverLimitError,
  logisticsPaymentErrorText,
  logisticsPaymentsCopy,
  uuidField,
} from '@transport/shared';
import { revalidatePath } from 'next/cache';

import type { FormState } from '../forms';
import { paths } from '../routing';
import { createClient } from '../supabase/server';

// Server actions of "Pagos por autorizar" (M1). Each one is an RPC of L10 that
// checks in Postgres that the caller is the principal and every rule of the
// payment (validated CFDI, exposure limit); nothing here decides who may. They
// read the form and word the answer in Spanish.

const c = logisticsPaymentsCopy;

/** The reason a rejection carries (the RPC refuses more). */
const REASON_MAX = 500;

function refresh(): void {
  // The view, and Inicio (its tile counts the requests).
  revalidatePath(paths.logisticsFinance, 'layout');
  revalidatePath(paths.logistics);
}

/**
 * The principal approves a request (logistics_approve_quick_pay). When it goes
 * over the exposure limit Postgres says so and the form comes back asking to
 * tick "Aprobar aunque pase el límite"; ticked, the same action resends it with
 * `p_confirm_over_limit = true`.
 */
export async function approvePaymentAction(
  _prev: FormState,
  formData: FormData,
): Promise<FormState> {
  const tripId = uuidField.safeParse(formData.get('tripId'));
  if (!tripId.success) return { error: c.errors.generic };
  const supabase = await createClient();
  if (!supabase) return { error: authErrors.notConfigured };
  const { error } = await supabase.rpc('logistics_approve_quick_pay', {
    p_trip_id: tripId.data,
    p_confirm_over_limit: formData.get('confirmOverLimit') === 'on',
  });
  if (error) {
    const details = (error as { details?: string | null }).details ?? null;
    const failure = { code: error.code, message: error.message, details };
    // Something changed meanwhile (another decision, the CFDI): the page comes back with it.
    refresh();
    return isOverLimitError(failure)
      ? { error: logisticsPaymentErrorText(failure), values: { overLimit: '1' } }
      : { error: logisticsPaymentErrorText(failure) };
  }
  refresh();
  return { message: c.approve.done };
}

/** The principal rejects a request, with the reason the carrier sees (logistics_reject_quick_pay). */
export async function rejectPaymentAction(
  _prev: FormState,
  formData: FormData,
): Promise<FormState> {
  const tripId = uuidField.safeParse(formData.get('tripId'));
  const reason = String(formData.get('reason') ?? '').trim();
  if (!tripId.success) return { error: c.errors.generic };
  if (reason === '' || reason.length > REASON_MAX) return { error: c.errors.reason };
  const supabase = await createClient();
  if (!supabase) return { error: authErrors.notConfigured };
  const { error } = await supabase.rpc('logistics_reject_quick_pay', {
    p_trip_id: tripId.data,
    p_reason: reason,
  });
  if (error) {
    const details = (error as { details?: string | null }).details ?? null;
    return {
      error: logisticsPaymentErrorText({ code: error.code, message: error.message, details }),
    };
  }
  refresh();
  return { message: c.reject.done };
}
