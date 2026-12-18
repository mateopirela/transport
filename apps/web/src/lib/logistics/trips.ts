import 'server-only';

import type { TripStatus } from '@transport/shared';

import { carrierNamesOfLoad } from '../brokered/queries';
import type { Supabase } from '../viewer';
import { requireLogisticsPermission } from './context';

/** Rows per page of Logística's trips: each one asks for its carrier. */
export const LOGISTICS_TRIPS_PAGE_SIZE = 20;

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
 *
 * Requires the `tab:viajes` permission. The result deliberately carries no
 * financial fields (price, cost, margin): those are owner-only and are read
 * through the finance queries, so employees never receive them from here.
 */
export async function listLogisticsTrips(
  supabase: Supabase,
  page: number,
): Promise<{ rows: LogisticsTrip[]; total: number }> {
  await requireLogisticsPermission('tab:viajes');
  const from = (page - 1) * LOGISTICS_TRIPS_PAGE_SIZE;
  const { data, count, error } = await supabase
    .from('trips')
    .select(
      `id, load_id, status, created_at, carrier_company_id,
       load:loads!trips_load_id_fkey!inner(origin_city, destination_city, pickup_window_start)`,
      { count: 'exact' },
    )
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
