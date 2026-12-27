// Brokered loads (I6, D39). A client sends a load to the platform; Transport
// sets the client's price and a lower (or equal) rate for the carriers, the
// client approves its price and the load is published at the rate. The rules
// live in Postgres (…_brokered_loads.sql); these are their pure mirrors for
// the screens and the tests. Money is integer cents (I.0.1).
import type { BrokeredQuoteStatus, LoadStatus } from './enums';
import { MAX_AMOUNT_CENTS } from './money';

/**
 * The stable detail of publish_load, which is closed (N-D4): a client sends
 * its loads to Logística and never publishes them itself.
 */
export const DIRECT_PUBLISHING_CLOSED = 'direct_publishing_closed';

/** Whether publish_load refused because the clients do not publish directly. */
export function isDirectPublishingClosedError(
  error: { details?: string | null } | null | undefined,
): boolean {
  return error?.details === DIRECT_PUBLISHING_CLOSED;
}

/** What is wrong with a quote, as admin_quote_brokered_load checks it. */
export type BrokeredQuoteProblem = 'clientPrice' | 'carrierPrice' | 'carrierOverClient';

function isPrice(value: number | null | undefined): value is number {
  return (
    typeof value === 'number' &&
    Number.isSafeInteger(value) &&
    value > 0 &&
    value <= MAX_AMOUNT_CENTS
  );
}

/**
 * Mirror of the checks of admin_quote_brokered_load: both prices are positive
 * cents up to MAX_AMOUNT_CENTS and the carriers' rate is never over the
 * client's price (Transport never loses on a load). Null when it is valid.
 */
export function brokeredQuoteProblem(
  clientPriceCents: number | null | undefined,
  carrierPriceCents: number | null | undefined,
): BrokeredQuoteProblem | null {
  if (!isPrice(clientPriceCents)) return 'clientPrice';
  if (!isPrice(carrierPriceCents)) return 'carrierPrice';
  return carrierPriceCents > clientPriceCents ? 'carrierOverClient' : null;
}

/**
 * The margin of Transport on a brokered load: the client's price minus the
 * carrier's (freight_ledgers.margin_cents). Admins only.
 */
export function brokeredMarginCents(clientPriceCents: number, carrierPriceCents: number): number {
  for (const value of [clientPriceCents, carrierPriceCents]) {
    if (!Number.isSafeInteger(value) || value < 0) {
      throw new RangeError(`prices must be non-negative integers of cents: ${String(value)}`);
    }
  }
  if (carrierPriceCents > clientPriceCents) {
    throw new RangeError('the carrier price cannot be over the client price');
  }
  return clientPriceCents - carrierPriceCents;
}

/** Where a brokered load is in the admin's inbox (/admin/intermediadas). */
export type BrokeredAdminStage =
  'toQuote' | 'waitingClient' | 'published' | 'contracted' | 'closed';

export function brokeredAdminStage(
  quoteStatus: BrokeredQuoteStatus,
  loadStatus: LoadStatus,
): BrokeredAdminStage {
  if (loadStatus === 'cancelled' || loadStatus === 'expired') return 'closed';
  if (loadStatus === 'published' || loadStatus === 'negotiating') return 'published';
  // A quote the client rejected goes back to Logística to be quoted again (L4).
  if (loadStatus === 'draft') {
    return quoteStatus === 'requested' || quoteStatus === 'rejected' ? 'toQuote' : 'waitingClient';
  }
  return 'contracted';
}

/**
 * Whether a load waits for a quote its client asked for as urgent (Q5). A
 * quote clears the date, but a load cancelled while it waited keeps it, and
 * once the pickup window ends Logística cannot quote it any more. The lists of
 * Logística put these first with the same rule (logistics_loads and
 * admin_brokered_loads).
 */
export function isUrgentQuotePending(
  quoteStatus: BrokeredQuoteStatus,
  loadStatus: LoadStatus,
  urgentRequestedAt: string | null,
  pickupWindowEnd: string,
  now: Date = new Date(),
): boolean {
  return (
    urgentRequestedAt !== null &&
    brokeredAdminStage(quoteStatus, loadStatus) === 'toQuote' &&
    new Date(pickupWindowEnd).getTime() > now.getTime()
  );
}

/**
 * Whether a margin is under the minimum (L5): an employee of Logística who
 * accepts such an offer needs the principal's approval. A margin equal to the
 * minimum is enough. The same rule is in Postgres (logistics_accept_offer).
 */
export function marginBelowMinimum(marginCents: number, minMarginCents: number): boolean {
  for (const value of [marginCents, minMarginCents]) {
    if (!Number.isSafeInteger(value) || value < 0) {
      throw new RangeError(`margins must be non-negative integers of cents: ${String(value)}`);
    }
  }
  return marginCents < minMarginCents;
}

/** How much a margin falls short of the minimum, in cents (0 when it reaches it). */
export function marginShortfallCents(marginCents: number, minMarginCents: number): number {
  return marginBelowMinimum(marginCents, minMarginCents) ? minMarginCents - marginCents : 0;
}
