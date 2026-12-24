import 'server-only';

import {
  financeToday,
  pendingRequestCount,
  toCents,
  type BrokeredQuoteStatus,
  type LoadStatus,
  type LogisticsHomeCounts,
  type LogisticsHomeFinance,
} from '@transport/shared';

import type { Supabase } from '../viewer';
import { fetchPaymentInbox } from './payments';

// What Inicio reads (L12): two RPCs that answer each count only to who holds
// its key (null for the rest), and, for who sees Finanzas (M1b), its row of the month
// (L10). Never a table.

/** How many urgent loads the board lists; the rest are counted under them. */
export const HOME_URGENT_LIMIT = 5;

const toCount = (value: number | string | null): number | null =>
  value === null ? null : Number(value);

/**
 * The counts of the board plus the pending urgent quotes, kept apart from
 * `urgentLoads` (the brokered loads without a carrier within 48 hours): a load
 * can be in one, the other or both.
 */
export interface LogisticsHomeAttentionCounts extends LogisticsHomeCounts {
  /** Urgent quotes requested by a client that logistics has not answered; null if not readable. */
  urgentQuotes: number | null;
}

/** The counts of the board; null in each one the account may not read. */
export async function loadHomeCounts(supabase: Supabase): Promise<LogisticsHomeAttentionCounts> {
  const { data, error } = await supabase.rpc('logistics_home');
  if (error) throw new Error(`Logistics home query failed: ${error.message}`);
  const row = data[0];
  return {
    urgentQuotes: toCount(row?.urgent_quotes ?? null),
    toQuote: toCount(row?.to_quote ?? null),
    quotesWaiting: toCount(row?.quotes_waiting ?? null),
    pendingOffers: toCount(row?.pending_offers ?? null),
    urgentLoads: toCount(row?.urgent_loads ?? null),
    activeTrips: toCount(row?.active_trips ?? null),
    delayedTrips: toCount(row?.delayed_trips ?? null),
    openIncidents: toCount(row?.open_incidents ?? null),
  };
}

export interface UrgentLoad {
  id: string;
  loadStatus: LoadStatus;
  quoteStatus: BrokeredQuoteStatus;
  shipperName: string;
  route: string;
  pickupAt: string;
  pendingOffers: number;
  /** The pickup window already started. */
  late: boolean;
}

/** The brokered loads without a carrier that are picked up within 48 hours (or are late). */
export async function loadUrgentLoads(supabase: Supabase): Promise<UrgentLoad[]> {
  const { data, error } = await supabase.rpc('logistics_home_urgent_loads', {
    p_limit: HOME_URGENT_LIMIT,
  });
  if (error) throw new Error(`Logistics urgent loads query failed: ${error.message}`);
  const now = Date.now();
  return data.map((row) => ({
    id: row.load_id,
    loadStatus: row.load_status,
    quoteStatus: row.quote_status,
    shipperName: row.shipper_name,
    route: `${row.origin_city} → ${row.destination_city}`,
    pickupAt: row.pickup_window_start,
    pendingOffers: Number(row.pending_offers),
    late: new Date(row.pickup_window_start).getTime() < now,
  }));
}

/**
 * Revenue and margin of the current month (America/Mexico_City), for who sees
 * Finanzas. Null when the function does not answer (finance not there, or an
 * error): the board then draws no finance tile and says nothing about it.
 */
export async function loadHomeFinance(supabase: Supabase): Promise<LogisticsHomeFinance | null> {
  const today = financeToday();
  const month = `${today.slice(0, 7)}-01`;
  const { data, error } = await supabase.rpc('logistics_finance_accrual', {
    p_from: month,
    p_to: month,
  });
  if (error) return null;
  const row = data.find((candidate) => candidate.month === month);
  if (!row) return null;
  return {
    revenueCents: toCents(row.revenue_cents),
    marginCents: toCents(row.margin_cents),
    marginBps: row.margin_bps,
  };
}

/**
 * How many quick pay requests wait for a decision (M1): the count of the inbox,
 * read on the server only for who decides them (M1b). Null when it cannot be read: the board then draws no tile and says
 * nothing about it.
 */
export async function loadPendingPayments(supabase: Supabase): Promise<number | null> {
  try {
    return pendingRequestCount(await fetchPaymentInbox(supabase));
  } catch {
    return null;
  }
}
