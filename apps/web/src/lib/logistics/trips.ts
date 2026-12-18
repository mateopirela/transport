import 'server-only';

import type { TripStatus } from '@transport/shared';

import { carrierNamesOfLoad } from '../brokered/queries';
import type { Supabase } from '../viewer';

/** Rows per page of Logística's trips: each one asks for its carrier. */
export const LOGISTICS_TRIPS_PAGE_SIZE = 20;

/** Attention filters of the trips list; they combine with the status one. */
export type LogisticsTripAttention = 'incidents' | 'documents' | 'closable';

export interface LogisticsTripFilters {
  status?: TripStatus;
  attention?: LogisticsTripAttention;
}

export interface LogisticsTripListOptions {
  filters?: LogisticsTripFilters;
  /**
   * Whether the viewer may see profit (finance permission). The database
   * function enforces it too: without permission it returns no profit.
   */
  includeProfit?: boolean;
}

export interface LogisticsTrip {
  id: string;
  loadId: string;
  status: TripStatus;
  route: string;
  pickupAt: string;
  shipperName: string;
  carrierName: string;
  openIncidents: number;
  pendingDocuments: number;
  readyToClose: boolean;
  /** Profit in cents; null when the viewer has no permission to see it. */
  profitCents: number | null;
}

interface TripFlags {
  openIncidents: number;
  pendingDocuments: number;
  readyToClose: boolean;
  profitCents: number | null;
}

/**
 * Per-trip attention flags (open incidents, pending documents, closure
 * readiness and, only with permission, profit) from the permission-checked RPC.
 */
async function loadTripFlags(
  supabase: Supabase,
  includeProfit: boolean,
): Promise<Map<string, TripFlags>> {
  const { data, error } = await supabase.rpc('logistics_trip_flags');
  if (error) throw new Error(`Logistics trip flags failed: ${error.message}`);
  return new Map(
    (data ?? []).map((row) => [
      row.trip_id,
      {
        openIncidents: row.open_incidents ?? 0,
        pendingDocuments: row.pending_documents ?? 0,
        readyToClose: row.ready_to_close ?? false,
        profitCents: includeProfit ? (row.profit_cents ?? null) : null,
      },
    ]),
  );
}

function matchesAttention(flags: TripFlags | undefined, attention: LogisticsTripAttention) {
  if (!flags) return false;
  if (attention === 'incidents') return flags.openIncidents > 0;
  if (attention === 'documents') return flags.pendingDocuments > 0;
  return flags.readyToClose;
}

/**
 * The trips of the brokered loads, newest first (W3, D39-E1). RLS gives
 * Logística only those. It cannot read companies: the client's name comes
 * from admin_brokered_loads and the carrier's from load_negotiation_carriers.
 */
export async function listLogisticsTrips(
  supabase: Supabase,
  page: number,
  options: LogisticsTripListOptions = {},
): Promise<{ rows: LogisticsTrip[]; total: number }> {
  const filters = options.filters ?? {};
  const flags = await loadTripFlags(supabase, options.includeProfit ?? false);

  let attentionIds: string[] | null = null;
  if (filters.attention) {
    const attention = filters.attention;
    attentionIds = [...flags.entries()]
      .filter(([, value]) => matchesAttention(value, attention))
      .map(([id]) => id);
    if (attentionIds.length === 0) return { rows: [], total: 0 };
  }

  const from = (page - 1) * LOGISTICS_TRIPS_PAGE_SIZE;
  let query = supabase
    .from('trips')
    .select(
      `id, load_id, status, created_at, carrier_company_id,
       load:loads!trips_load_id_fkey!inner(origin_city, destination_city, pickup_window_start)`,
      { count: 'exact' },
    );
  if (filters.status) query = query.eq('status', filters.status);
  if (attentionIds) query = query.in('id', attentionIds);
  const { data, count, error } = await query
    .order('created_at', { ascending: false })
    .order('id')
    .range(from, from + LOGISTICS_TRIPS_PAGE_SIZE - 1);
  if (error) throw new Error(`Logistics trips query failed: ${error.message}`);
  if (data.length === 0) return { rows: [], total: count ?? 0 };

  const loadIds = data.map((trip) => trip.load_id);
  const [shippers, carriers] = await Promise.all([
    supabase.rpc('admin_brokered_loads').in('load_id', loadIds),
    Promise.all(loadIds.map((id) => carrierNamesOfLoad(supabase, id))),
  ]);
  if (shippers.error) throw new Error(`Logistics shippers failed: ${shippers.error.message}`);
  const shipperNames = new Map(shippers.data.map((row) => [row.load_id, row.shipper_name]));
  const rows = data.map((trip, index) => ({
    id: trip.id,
    loadId: trip.load_id,
    status: trip.status,
    route: `${trip.load.origin_city} → ${trip.load.destination_city}`,
    pickupAt: trip.load.pickup_window_start,
    shipperName: shipperNames.get(trip.load_id) ?? '—',
    carrierName: carriers[index]?.get(trip.carrier_company_id) ?? '—',
    openIncidents: flags.get(trip.id)?.openIncidents ?? 0,
    pendingDocuments: flags.get(trip.id)?.pendingDocuments ?? 0,
    readyToClose: flags.get(trip.id)?.readyToClose ?? false,
    profitCents: flags.get(trip.id)?.profitCents ?? null,
  }));
  return { rows, total: count ?? rows.length };
}
