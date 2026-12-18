import 'server-only';

import type { TripStatus } from '@transport/shared';

import { carrierNamesOfLoad } from '../brokered/queries';
import type { Supabase } from '../viewer';

/** Rows per page of Logística's trips: each one asks for its carrier. */
export const LOGISTICS_TRIPS_PAGE_SIZE = 20;

/** Upper bound of trips read for the general map of active trips. */
export const LOGISTICS_ACTIVE_TRIPS_LIMIT = 500;

/** Statuses of a trip that is over: it no longer shows on the map. */
const TERMINAL_TRIP_STATUSES: ReadonlySet<string> = new Set(['delivered', 'cancelled']);

/** Filters of the trips list. Every field is optional; empty ones are ignored. */
export interface LogisticsTripFilters {
  status?: TripStatus;
  /** Client (shipper company) of the load. */
  shipperId?: string;
  carrierId?: string;
  /** Partial, case-insensitive match on the origin city. */
  origin?: string;
  /** Partial, case-insensitive match on the destination city. */
  destination?: string;
  /** Inclusive ISO bounds on the pickup window start. */
  from?: string;
  to?: string;
  /** Logística employee responsible for the load. */
  responsibleId?: string;
}

/** Escapes the characters that are wildcards in a PostgREST ilike pattern. */
function likePattern(value: string): string {
  return `%${value.trim().replace(/[%_\\,()]/g, ' ')}%`;
}

export interface LogisticsTrip {
  id: string;
  loadId: string;
  status: TripStatus;
  route: string;
  pickupAt: string;
  shipperName: string;
  carrierName: string;
}

/**
 * The trips of the brokered loads, newest first (W3, D39-E1). RLS gives
 * Logística only those. It cannot read companies: the client's name comes
 * from admin_brokered_loads and the carrier's from load_negotiation_carriers.
 */
export async function listLogisticsTrips(
  supabase: Supabase,
  page: number,
  filters: LogisticsTripFilters = {},
): Promise<{ rows: LogisticsTrip[]; total: number }> {
  const from = (page - 1) * LOGISTICS_TRIPS_PAGE_SIZE;
  let query = supabase
    .from('trips')
    .select(
      `id, load_id, status, created_at, carrier_company_id,
       load:loads!trips_load_id_fkey!inner(origin_city, destination_city, pickup_window_start)`,
      { count: 'exact' },
    );
  if (filters.status) query = query.eq('status', filters.status);
  if (filters.carrierId) query = query.eq('carrier_company_id', filters.carrierId);
  if (filters.shipperId) query = query.eq('load.shipper_company_id', filters.shipperId);
  if (filters.responsibleId) query = query.eq('load.responsible_id', filters.responsibleId);
  if (filters.origin?.trim()) query = query.ilike('load.origin_city', likePattern(filters.origin));
  if (filters.destination?.trim()) {
    query = query.ilike('load.destination_city', likePattern(filters.destination));
  }
  if (filters.from) query = query.gte('load.pickup_window_start', filters.from);
  if (filters.to) query = query.lte('load.pickup_window_start', filters.to);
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
  }));
  return { rows, total: count ?? rows.length };
}

export interface ActiveTripPoint {
  id: string;
  loadId: string;
  status: TripStatus;
  route: string;
  carrierName: string;
  /** Last known position; null while the trip has not reported one. */
  lat: number | null;
  lng: number | null;
  /** ISO time of the last position; null without reports. */
  lastUpdateAt: string | null;
  /** Minutes past the delivery window end; 0 when on time or unknown. */
  delayMinutes: number;
}

/** Whole minutes `now` is past `deadline`; 0 when not late or unparseable. */
export function delayMinutes(deadline: string | null, now: Date): number {
  if (!deadline) return 0;
  const end = Date.parse(deadline);
  if (Number.isNaN(end)) return 0;
  return Math.max(0, Math.floor((now.getTime() - end) / 60_000));
}

/**
 * The active trips of the brokered loads for the general map (newest first):
 * last known position, time of the last update and delay against the
 * delivery window. RLS gives Logística only its own loads' trips and
 * positions.
 */
export async function listActiveTripPoints(
  supabase: Supabase,
  now: Date = new Date(),
): Promise<ActiveTripPoint[]> {
  const { data, error } = await supabase
    .from('trips')
    .select(
      `id, load_id, status, carrier_company_id,
       load:loads!trips_load_id_fkey!inner(origin_city, destination_city, delivery_window_end)`,
    )
    .order('created_at', { ascending: false })
    .limit(LOGISTICS_ACTIVE_TRIPS_LIMIT);
  if (error) throw new Error(`Logistics active trips query failed: ${error.message}`);
  const active = data.filter((trip) => !TERMINAL_TRIP_STATUSES.has(trip.status));
  if (active.length === 0) return [];

  const tripIds = active.map((trip) => trip.id);
  const [positions, carriers] = await Promise.all([
    supabase
      .from('trip_locations')
      .select('trip_id, lat, lng, recorded_at')
      .in('trip_id', tripIds)
      .order('recorded_at', { ascending: false }),
    Promise.all(active.map((trip) => carrierNamesOfLoad(supabase, trip.load_id))),
  ]);
  if (positions.error) {
    throw new Error(`Logistics trip positions failed: ${positions.error.message}`);
  }
  // Newest first: the first row seen per trip is its last position.
  const lastByTrip = new Map<string, (typeof positions.data)[number]>();
  for (const position of positions.data) {
    if (!lastByTrip.has(position.trip_id)) lastByTrip.set(position.trip_id, position);
  }
  return active.map((trip, index) => {
    const last = lastByTrip.get(trip.id);
    return {
      id: trip.id,
      loadId: trip.load_id,
      status: trip.status,
      route: `${trip.load.origin_city} → ${trip.load.destination_city}`,
      carrierName: carriers[index]?.get(trip.carrier_company_id) ?? '—',
      lat: last?.lat ?? null,
      lng: last?.lng ?? null,
      lastUpdateAt: last?.recorded_at ?? null,
      delayMinutes: delayMinutes(trip.load.delivery_window_end, now),
    };
  });
}

export interface LogisticsTripHistoryEntry {
  id: string;
  kind: string;
  at: string;
}

/** The history of a trip, oldest first: every event it went through. */
export async function listTripHistory(
  supabase: Supabase,
  tripId: string,
): Promise<LogisticsTripHistoryEntry[]> {
  const { data, error } = await supabase
    .from('trip_events')
    .select('id, event_type, created_at')
    .eq('trip_id', tripId)
    .order('created_at', { ascending: true })
    .order('id');
  if (error) throw new Error(`Logistics trip history failed: ${error.message}`);
  return data.map((event) => ({ id: event.id, kind: event.event_type, at: event.created_at }));
}
