// Brokered loads (I6, D39). A client sends a load to the platform; Transport
// sets the client's price and a lower (or equal) rate for the carriers, the
// client approves its price and the load is published at the rate. The rules
// live in Postgres (…_brokered_loads.sql); these are their pure mirrors for
// the screens and the tests. Money is integer cents (I.0.1).
import type { BrokeredQuoteStatus, LoadStatus } from './enums';
import { MAX_AMOUNT_CENTS } from './money';

/**
 * The platform setting that lets a client publish its load directly to the
 * carriers (W2, D39-E1). Off by default: every load goes through Logística
 * (publish_load refuses with the detail DIRECT_PUBLISHING_CLOSED).
 */
export const DIRECT_PUBLISHING_SETTING = 'loads.direct_publishing';
export const DIRECT_PUBLISHING_CLOSED = 'direct_publishing_closed';

/** The setting's value, as PostgREST returns it: open only with a real `true`. */
export function isDirectPublishingOpen(value: unknown): boolean {
  return value === true;
}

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

/**
 * Where a brokered load is, as its client follows it: sent to Transport,
 * priced and waiting for the client's approval, rejected by the client (L4:
 * Transport quotes it again), or published while Transport looks for the
 * carrier. Null once contracted, cancelled or expired (the
 * load's own status says it then) and for a load that is not brokered.
 */
export type BrokeredClientStage = 'requested' | 'quoted' | 'rejected' | 'searching';

export function brokeredClientStage(
  quoteStatus: BrokeredQuoteStatus | null | undefined,
  loadStatus: LoadStatus,
): BrokeredClientStage | null {
  if (!quoteStatus) return null;
  if (loadStatus === 'draft') return quoteStatus === 'approved' ? null : quoteStatus;
  if (loadStatus === 'published' || loadStatus === 'negotiating') {
    return quoteStatus === 'approved' ? 'searching' : null;
  }
  return null;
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
