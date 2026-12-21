import 'server-only';

import { toCents, toPaymentInboxRow, type PaymentInboxRow } from '@transport/shared';

import type { Supabase } from '../viewer';

// Reads of "Pagos por autorizar" (M1). Both functions answer only the principal
// of Logística (L10); anyone else gets 42501 and the page never gets here (it
// answers 404 first). Nothing here computes money that Postgres computes.

/** The most rows one API response holds (it caps a stored function's result at 1,000). */
const PAGE = 1000;

/**
 * What waits for the principal's decision and what is authorized and still to
 * be sent. Postgres lists the requests first, in a fixed order, and a long list
 * is read range by range until it is whole: neither the page nor the count of
 * Inicio ever stops at the first thousand.
 */
export async function fetchPaymentInbox(supabase: Supabase): Promise<PaymentInboxRow[]> {
  const rows: PaymentInboxRow[] = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await supabase
      .rpc('logistics_payment_inbox')
      .range(from, from + PAGE - 1);
    if (error) throw new Error(`logistics_payment_inbox failed: ${error.message}`);
    rows.push(...data.map(toPaymentInboxRow));
    if (data.length < PAGE) return rows;
  }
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
