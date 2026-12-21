import 'server-only';

import { toCents, toPaymentInboxRow, type PaymentInboxRow } from '@transport/shared';

import type { Supabase } from '../viewer';

// Reads of "Pagos por autorizar" (M1). Both functions answer only the principal
// of Logística (L10); anyone else gets 42501 and the page never gets here (it
// answers 404 first). Nothing here computes money that Postgres computes.

/**
 * What waits for the principal's decision and what is authorized and still to
 * be sent. Postgres lists the requests first, so a long list of scheduled
 * payments never cuts a request off.
 */
export async function fetchPaymentInbox(supabase: Supabase): Promise<PaymentInboxRow[]> {
  const { data, error } = await supabase.rpc('logistics_payment_inbox');
  if (error) throw new Error(`logistics_payment_inbox failed: ${error.message}`);
  return data.map(toPaymentInboxRow);
}

export interface QuickPayExposure {
  exposureCents: number;
  /** Null: no limit. */
  limitCents: number | null;
  feeBps: number;
}

/** The exposure of the early payments against its limit. */
export async function fetchQuickPayExposure(supabase: Supabase): Promise<QuickPayExposure> {
  const { data, error } = await supabase.rpc('logistics_quick_pay_exposure').single();
  if (error) throw new Error(`logistics_quick_pay_exposure failed: ${error.message}`);
  return {
    exposureCents: toCents(data.exposure_cents),
    limitCents: data.limit_cents === null ? null : toCents(data.limit_cents),
    feeBps: data.fee_bps,
  };
}
