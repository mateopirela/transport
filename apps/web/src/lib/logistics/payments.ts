import 'server-only';

import { toCents, toPaymentInboxRow, type PaymentInboxRow } from '@transport/shared';

import type { Supabase } from '../viewer';

// Reads of "Pagos por autorizar" (M1). Both functions answer the principal
// of Logística and who sees Finanzas (M1b); anyone else gets 42501 and the page
// never gets here. Nothing here computes money that Postgres computes.

/** The most rows one API response holds (it caps a stored function's result at 1,000). */
const PAGE = 1000;

/**
 * What waits for a decision and what is authorized and still to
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

/** One money movement in a history. Positive amounts raise the balance, negative ones lower it. */
export interface PaymentMovement {
  id: string;
  /** ISO 8601 timestamp of when the movement happened. */
  occurredAt: string;
  /** Signed integer cents. */
  amountCents: number;
}

export interface PaymentHistoryRow extends PaymentMovement {
  /** Running balance in cents after this movement is applied. */
  balanceCents: number;
}

export interface PaymentHistoryRange {
  /** Inclusive lower bound, ISO date or timestamp. */
  from?: string;
  /** Inclusive upper bound, ISO date or timestamp. */
  to?: string;
}

/**
 * Orders movements by date (ties by id, so the result is stable) and attaches the
 * running balance. The balance always starts from the first movement of the whole
 * list; a date range only narrows which rows are returned, so the balance of a
 * row never depends on the filter. Pure integer-cents arithmetic: no rounding.
 */
export function buildPaymentHistory(
  movements: readonly PaymentMovement[],
  range: PaymentHistoryRange = {},
): PaymentHistoryRow[] {
  const sorted = [...movements].sort((a, b) => {
    const byDate = Date.parse(a.occurredAt) - Date.parse(b.occurredAt);
    return byDate !== 0 ? byDate : a.id.localeCompare(b.id);
  });
  const from = range.from === undefined ? Number.NEGATIVE_INFINITY : Date.parse(range.from);
  const to = range.to === undefined ? Number.POSITIVE_INFINITY : Date.parse(range.to);

  const rows: PaymentHistoryRow[] = [];
  let balanceCents = 0;
  for (const movement of sorted) {
    balanceCents += movement.amountCents;
    const at = Date.parse(movement.occurredAt);
    if (at >= from && at <= to) rows.push({ ...movement, balanceCents });
  }
  return rows;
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
