import 'server-only';

import {
  parseLoadChanges,
  toCents,
  uuidField,
  type BrokeredAdminStage,
  type BrokeredQuoteStatus,
  type LoadStatus,
} from '@transport/shared';

import { listAllLoadOffers } from '../admin/queries';
import type { Supabase } from '../viewer';
import { brokeredStageStatuses } from './stages';

// Reads of the admin's inbox of brokered loads (I6, D39): admin_brokered_loads
// returns both prices of each load (only to admins and Logística; the RPC
// checks it).

export interface AdminBrokeredLoad {
  load_id: string;
  load_status: LoadStatus;
  quote_status: BrokeredQuoteStatus;
  shipper_company_id: string;
  shipper_name: string;
  origin_city: string;
  destination_city: string;
  pickup_window_start: string;
  pickup_window_end: string;
  target_price_cents: number | null;
  client_price_cents: number | null;
  carrier_price_cents: number | null;
  agreed_price_cents: number | null;
  pending_offers: number;
  requested_at: string;
  /** How many versions of the load there have been: 1 until the client corrects it (N10). */
  revision: number;
  /** When a change of the client withdrew the price for the last time (N10). */
  reopened_at: string | null;
  /** When the client asked for the quote as urgent (Q5); null once it is quoted. */
  urgent_requested_at: string | null;
}

const cents = (value: number | null | undefined) =>
  value === null || value === undefined ? null : toCents(value);

/** A row of admin_brokered_loads (or of logistics_loads, which has more columns) with its cents checked. */
export function toRow(row: Record<string, unknown>): AdminBrokeredLoad {
  const raw = row as unknown as AdminBrokeredLoad;
  return {
    ...raw,
    target_price_cents: cents(raw.target_price_cents),
    client_price_cents: cents(raw.client_price_cents),
    carrier_price_cents: cents(raw.carrier_price_cents),
    agreed_price_cents: cents(raw.agreed_price_cents),
    pending_offers: Number(raw.pending_offers),
  };
}

/** Every brokered load: the urgent requests first (Q5), then the ones to quote, then by pickup. */
export async function loadAdminBrokered(supabase: Supabase): Promise<AdminBrokeredLoad[]> {
  const { data, error } = await supabase.rpc('admin_brokered_loads').limit(500);
  if (error) throw new Error(`Brokered loads query failed: ${error.message}`);
  return data.map((row) => toRow(row));
}

/**
 * The brokered loads that wait for the admin (the dashboard): a request to
 * quote, or a published load with offers to answer. Filtered in the query,
 * so the closed loads of the inbox never push one out of the page read.
 */
export async function loadAdminBrokeredAttention(supabase: Supabase): Promise<AdminBrokeredLoad[]> {
  const { data, error } = await supabase
    .rpc('admin_brokered_loads')
    .or(
      'and(load_status.eq.draft,quote_status.in.(requested,rejected)),and(load_status.in.(published,negotiating),pending_offers.gt.0)',
    );
  if (error) throw new Error(`Brokered attention query failed: ${error.message}`);
  return data.map((row) => toRow(row));
}

/** Rows per page of Logística's loads. */
export const BROKERED_PAGE_SIZE = 25;

/**
 * A page of the brokered loads of a stage, or of all of them (W3, D39-E1):
 * the requests to quote first, then the ones that wait for the client, and by
 * pickup inside each.
 */
export async function listBrokeredLoads(
  supabase: Supabase,
  { stage, page }: { stage: BrokeredAdminStage | null; page: number },
): Promise<{ rows: AdminBrokeredLoad[]; total: number }> {
  const from = (page - 1) * BROKERED_PAGE_SIZE;
  let query = supabase.rpc('admin_brokered_loads', {}, { count: 'exact' });
  if (stage) {
    const statuses = brokeredStageStatuses(stage);
    query = query.in('load_status', statuses.load).in('quote_status', statuses.quote);
  }
  const { data, count, error } = await query
    .order('quote_status')
    .order('pickup_window_start')
    .order('load_id')
    .range(from, from + BROKERED_PAGE_SIZE - 1);
  if (error) throw new Error(`Brokered loads query failed: ${error.message}`);
  return { rows: data.map((row) => toRow(row)), total: count ?? data.length };
}

/** The carriers that negotiate a load, by company id (load_negotiation_carriers). */
export async function carrierNamesOfLoad(
  supabase: Supabase,
  loadId: string,
): Promise<Map<string, string>> {
  const { data, error } = await supabase.rpc('load_negotiation_carriers', { p_load_id: loadId });
  if (error) throw new Error(`Load carriers query failed: ${error.message}`);
  return new Map(data.map((row) => [row.carrier_company_id, row.carrier_legal_name]));
}

const LOAD_COLUMNS =
  'id, origin_address, origin_city, origin_state, destination_address, destination_city, destination_state, pickup_window_start, pickup_window_end, delivery_window_start, delivery_window_end, cargo_type, description, weight_kg, volume_m3, unit_type, special_requirements, notes, truck_type, body_type, body_length_ft, double_trailer, axle_configuration, loading_minutes, unloading_minutes';

/**
 * What the detail of a brokered load shows besides its prices: the load, the
 * offers with the carrier and the unit of each, and its trip. Every name comes
 * from an RPC that answers the admin and Logística, which cannot read
 * companies nor vehicles. Null when the load does not exist or is not theirs.
 */
export async function getBrokeredDetails(supabase: Supabase, loadId: string) {
  if (!uuidField.safeParse(loadId).success) return null;
  const { data: load, error } = await supabase
    .from('loads')
    .select(LOAD_COLUMNS)
    .eq('id', loadId)
    .eq('brokered', true)
    .maybeSingle();
  if (error) throw new Error(`Brokered load details failed: ${error.message}`);
  if (!load) return null;
  const [offers, carriers, vehicles, trip] = await Promise.all([
    listAllLoadOffers(supabase, load.id),
    carrierNamesOfLoad(supabase, load.id),
    supabase.rpc('load_offer_vehicles', { p_load_id: load.id }),
    supabase
      .from('trips')
      .select('id, status, carrier_company_id, estimated_unload_end_at, delivered_at')
      .eq('load_id', load.id)
      .maybeSingle(),
  ]);
  if (vehicles.error) throw new Error(`Offered units query failed: ${vehicles.error.message}`);
  if (trip.error) throw new Error(`Brokered trip query failed: ${trip.error.message}`);
  const unitTypes = new Map(vehicles.data.map((row) => [row.vehicle_id, row.unit_type]));
  return {
    load,
    offers: offers.map((offer) => ({
      ...offer,
      carrierName: carriers.get(offer.carrier_company_id) ?? '—',
      unitType: (offer.vehicle_id && unitTypes.get(offer.vehicle_id)) || null,
    })),
    trip: trip.data && {
      ...trip.data,
      carrierName: carriers.get(trip.data.carrier_company_id) ?? '—',
    },
  };
}

export type BrokeredLoadDetails = NonNullable<Awaited<ReturnType<typeof getBrokeredDetails>>>;

/** How many approved carriers a brokered load reaches, and how many of them with incomplete data (N3). */
export async function getLoadReach(supabase: Supabase, loadId: string) {
  if (!uuidField.safeParse(loadId).success) return null;
  const { data, error } = await supabase.rpc('logistics_load_reach', { p_load_id: loadId });
  if (error) throw new Error(`Load reach query failed: ${error.message}`);
  return data[0] ?? null;
}

export type LoadReach = NonNullable<Awaited<ReturnType<typeof getLoadReach>>>;

/** What the client changed after sending the load, newest first (N10). */
export async function getLoadCorrections(supabase: Supabase, loadId: string) {
  if (!uuidField.safeParse(loadId).success) return [];
  const { data, error } = await supabase.rpc('logistics_load_changes', { p_load_id: loadId });
  if (error) throw new Error(`Load changes query failed: ${error.message}`);
  return data.map((row) => ({
    id: row.id,
    changedAt: row.changed_at,
    // Null for a deleted account, which the generated types do not say.
    changedBy: row.changed_by_name as string | null,
    changes: parseLoadChanges(row.changes),
    priceWithdrawn: row.price_withdrawn,
    clientPriceCents: cents(row.client_price_before_cents),
    carrierPriceCents: cents(row.carrier_price_before_cents),
    offersClosed: row.offers_closed,
  }));
}

export type LoadCorrection = Awaited<ReturnType<typeof getLoadCorrections>>[number];

/** One brokered load, or null when the id is malformed or not a brokered load. */
export async function getAdminBrokered(
  supabase: Supabase,
  loadId: string,
): Promise<AdminBrokeredLoad | null> {
  if (!uuidField.safeParse(loadId).success) return null;
  const { data, error } = await supabase
    .rpc('admin_brokered_loads')
    .eq('load_id', loadId)
    .maybeSingle();
  if (error) throw new Error(`Brokered load query failed: ${error.message}`);
  return data ? toRow(data) : null;
}
