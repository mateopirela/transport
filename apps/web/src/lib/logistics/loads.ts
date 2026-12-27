import 'server-only';

import { uuidField, type BrokeredAdminStage, type LoadStatus } from '@transport/shared';

import { toRow, type AdminBrokeredLoad } from '../brokered/queries';
import { brokeredStageStatuses } from '../brokered/stages';
import type { Supabase } from '../viewer';
import { NO_RESPONSIBLE, type LogisticsLoadFilters } from './load-filters';

// What Cargas reads (L4): RPCs of Logística (the principal and the employees
// with loads.view; Postgres checks it), never the tables. The prices of both
// sides come with them (matrix §1.2); the client and the carrier still read
// only their own through their own screens.

/** Rows per page of the Cargas tab. */
export const LOGISTICS_LOADS_PAGE_SIZE = 25;

/** A load of Cargas: the inbox row, who is in charge and what the client said about the quote. */
export interface LogisticsLoad extends AdminBrokeredLoad {
  responsible_id: string | null;
  rejected_at: string | null;
  rejection_reason: string | null;
}

function toLoad(row: Record<string, unknown>): LogisticsLoad {
  const raw = row as unknown as LogisticsLoad;
  return {
    ...toRow(row),
    responsible_id: raw.responsible_id,
    rejected_at: raw.rejected_at,
    rejection_reason: raw.rejection_reason,
  };
}

/** The statuses a stage stands for, as the arguments of the RPC (none: every stage). */
function stageArgs(stage: BrokeredAdminStage | null) {
  if (!stage) return {};
  const statuses = brokeredStageStatuses(stage);
  return { p_load_statuses: statuses.load, p_quote_statuses: statuses.quote };
}

/** One page of the loads that match the filters, the quotes asked for as urgent first (Q5), with the size of the whole list. */
export async function listLogisticsLoads(
  supabase: Supabase,
  filters: LogisticsLoadFilters,
  page: number,
): Promise<{ rows: LogisticsLoad[]; total: number }> {
  const { data, error } = await supabase.rpc('logistics_loads', {
    ...stageArgs(filters.stage),
    ...(filters.shipper ? { p_shipper: filters.shipper } : {}),
    ...(filters.responsible === NO_RESPONSIBLE
      ? { p_unassigned: true }
      : filters.responsible
        ? { p_responsible_id: filters.responsible }
        : {}),
    ...(filters.origin ? { p_origin: filters.origin } : {}),
    ...(filters.destination ? { p_destination: filters.destination } : {}),
    ...(filters.from ? { p_pickup_from: filters.from } : {}),
    ...(filters.to ? { p_pickup_to: filters.to } : {}),
    ...(filters.urgent ? { p_urgent: true } : {}),
    p_limit: LOGISTICS_LOADS_PAGE_SIZE,
    p_offset: (page - 1) * LOGISTICS_LOADS_PAGE_SIZE,
  });
  if (error) throw new Error(`Logistics loads query failed: ${error.message}`);
  const rows = data.map((row) => toLoad(row));
  return { rows, total: rows.length > 0 ? Number(data[0]?.total_count ?? rows.length) : 0 };
}

/** One load of Cargas, or null when the id is malformed or it is not a brokered load. */
export async function getLogisticsLoad(
  supabase: Supabase,
  loadId: string,
): Promise<LogisticsLoad | null> {
  if (!uuidField.safeParse(loadId).success) return null;
  const { data, error } = await supabase.rpc('logistics_loads', { p_load_id: loadId, p_limit: 1 });
  if (error) throw new Error(`Logistics load query failed: ${error.message}`);
  const row = data[0];
  return row ? toLoad(row) : null;
}

/**
 * What the detail shows besides the prices (the shape of getBrokeredDetails,
 * which the admin reads from the tables): the load, its offers with the carrier
 * and the unit, and its trip. Null when the load does not exist.
 */
export async function getLogisticsLoadDetails(supabase: Supabase, loadId: string) {
  const [facts, offers] = await Promise.all([
    supabase.rpc('logistics_load_facts', { p_load_id: loadId }),
    supabase.rpc('logistics_load_offers', { p_load_id: loadId }),
  ]);
  if (facts.error) throw new Error(`Logistics load details failed: ${facts.error.message}`);
  if (offers.error) throw new Error(`Logistics offers query failed: ${offers.error.message}`);
  const row = facts.data[0];
  if (!row) return null;
  const {
    trip_id,
    trip_status,
    trip_carrier_name,
    trip_estimated_unload_end_at,
    trip_delivered_at,
    ...load
  } = row;
  return {
    load,
    offers: offers.data.map((offer) => ({
      id: offer.id,
      side: offer.side,
      amount_cents: Number(offer.amount_cents),
      conditions: offer.conditions,
      status: offer.status,
      carrier_company_id: offer.carrier_company_id,
      created_at: offer.created_at,
      carrierName: offer.carrier_name,
      unitType: offer.unit_type,
    })),
    trip:
      trip_id && trip_status
        ? {
            id: trip_id,
            status: trip_status,
            carrierName: trip_carrier_name ?? '—',
            estimated_unload_end_at: trip_estimated_unload_end_at,
            delivered_at: trip_delivered_at,
          }
        : null,
  };
}

export type LogisticsLoadDetails = NonNullable<Awaited<ReturnType<typeof getLogisticsLoadDetails>>>;

/** Whether a load can still be cancelled by Logística: before it is contracted (L-D3). */
export function isCancellableLoad(status: LoadStatus): boolean {
  return status === 'draft' || status === 'published' || status === 'negotiating';
}
