'use server';

import { authErrors, logisticsRecordPaymentErrorText } from '@transport/shared';
import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';

import type { FormState } from '../forms';
import { readFreightPaymentForm } from '../freight/payment-form';
import { paths } from '../routing';
import { createClient } from '../supabase/server';
import { financeHref } from './finance-url';

/**
 * Records what a client paid or what was sent to a carrier
 * (logistics_record_freight_payment, M1b): the same rule as the admin's, and
 * Postgres checks that the caller is the principal or holds `finance.record`.
 * Once recorded, the row may leave the list, so the answer is on the page.
 */
export async function recordMovementAction(
  _prev: FormState,
  formData: FormData,
): Promise<FormState> {
  const form = readFreightPaymentForm(formData);
  if (form.error !== undefined) return { error: form.error };
  const supabase = await createClient();
  if (!supabase) return { error: authErrors.notConfigured };
  const { error } = await supabase.rpc('logistics_record_freight_payment', form.args);
  if (error) return { error: logisticsRecordPaymentErrorText(error) };
  revalidatePath(paths.logisticsFinance, 'layout');
  revalidatePath(paths.logistics);
  revalidatePath(paths.adminFreight);
  revalidatePath(paths.carrierCollections);
  revalidatePath(paths.shipperPortfolio);
  redirect(financeHref({ view: 'movements', saved: true }));
}
