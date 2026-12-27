import 'server-only';

import {
  clientCan,
  roadDistanceFactor,
  uuidField,
  type BrokeredQuoteStatus,
  type ClientLoadState,
  type ClientPermission,
  type Tables,
  type TripStatus,
} from '@transport/shared';
import { notFound, redirect } from 'next/navigation';

import { paths } from '../routing';
import { requireAccess } from '../session';
import { createClient } from '../supabase/server';
import type { Supabase } from '../viewer';
import type { LoadPrivateDetails } from './form';
import { CLIENT_STATE_ROWS } from './status';

/**
 * The signed-in shipper's client and company for a screen of /cliente (access
 * checked). With `perms`, an employee without any of them goes to the start
 * page (N8); the data is Postgres' either way.
 */
export async function shipperContext(pathname: string, ...perms: ClientPermission[]) {
  const viewer = await requireAccess(pathname);
  if (perms.length > 0 && !clientCan(viewer.client, ...perms)) redirect(paths.shipper);
  const supabase = await createClient();
  if (!supabase || !viewer.company) notFound();
  return {
    supabase,
    viewer,
    companyId: viewer.company.id,
    can: (...asked: ClientPermission[]) => clientCan(viewer.client, ...asked),
  };
}

/** ROAD_DISTANCE_FACTOR for the distance estimate (server env, with a default). */
export function serverRoadFactor(): number {
  return roadDistanceFactor(process.env.ROAD_DISTANCE_FACTOR);
}

/**
 * A load as its client reads it (client_loads, I6): every column of its load,
 * except that a load sent to the platform (D39) carries the client's price
 * (null until Transport quotes it), never the carriers' rate. The client
 * cannot read the row of a brokered load in `loads`.
 */
export type ClientLoad = Omit<
  Tables<'loads'>,
  'proposed_price_cents' | 'origin_location' | 'destination_location'
> & {
  proposed_price_cents: number | null;
  brokered_status: BrokeredQuoteStatus | null;
  target_price_cents: number | null;
  quoted_at: string | null;
  /** The version of a load sent to Logística (N10); null for one that was not. */
  revision: number | null;
  /** When a change of the client withdrew its price for the last time (N10). */
  reopened_at: string | null;
  /** When the client asked for its quote as urgent (Q5); null once Logística quoted it. */
  urgent_requested_at: string | null;
  /** The status of its trip; null until a carrier is contracted. */
  trip_status: TripStatus | null;
} & LoadPrivateDetails;

/** Rows per page of the loads list. */
export const LOADS_PAGE_SIZE = 25;

/**
 * Columns of the loads list. created_at is here because the list is ordered by
 * it: on an RPC (client_loads) PostgREST orders the selected record, so a
 * column outside the select fails with 42703 (unlike a filter, or a table).
 */
const LIST_COLUMNS =
  'id, status, origin_city, origin_state, destination_city, destination_state, pickup_window_start, unit_type, proposed_price_cents, brokered, brokered_status, trip_status, created_at';

export type ClientLoadListRow = Pick<
  ClientLoad,
  | 'id'
  | 'status'
  | 'origin_city'
  | 'origin_state'
  | 'destination_city'
  | 'destination_state'
  | 'pickup_window_start'
  | 'unit_type'
  | 'proposed_price_cents'
  | 'brokered'
  | 'brokered_status'
  | 'trip_status'
  | 'created_at'
>;

/**
 * The company's loads, newest first. RLS already limits a shipper to its own
 * loads; filtering by company keeps the query explicit and indexed.
 */
export async function listCompanyLoads(
  supabase: Supabase,
  companyId: string,
  { state, page }: { state: ClientLoadState | null; page: number },
) {
  const from = (page - 1) * LOADS_PAGE_SIZE;
  let query = supabase
    .rpc('client_loads', {}, { count: 'exact' })
    .select(LIST_COLUMNS)
    .eq('shipper_company_id', companyId)
    .is('archived_at', null);
  if (state) {
    const rows = CLIENT_STATE_ROWS[state];
    query = query.in('status', rows.status);
    if (rows.quote === null) query = query.is('brokered_status', null);
    else if (rows.quote) query = query.eq('brokered_status', rows.quote);
    if (rows.trip) query = query.in('trip_status', rows.trip);
  }
  const { data, count, error } = await query
    .order('created_at', { ascending: false })
    .order('id')
    .range(from, from + LOADS_PAGE_SIZE - 1);
  if (error) throw new Error(`Loads query failed: ${error.message}`);
  const rows = data as unknown as ClientLoadListRow[];
  return { rows, total: count ?? rows.length };
}

/** One load of the company, or null when it does not exist or is not theirs. */
export async function getCompanyLoad(
  supabase: Supabase,
  companyId: string,
  loadId: string,
): Promise<ClientLoad | null> {
  // A malformed id from the URL is "not found", not a database error.
  if (!uuidField.safeParse(loadId).success) return null;
  const { data, error } = await supabase
    .rpc('client_loads')
    .select('*')
    .eq('id', loadId)
    .eq('shipper_company_id', companyId)
    .is('archived_at', null)
    .maybeSingle();
  if (error) throw new Error(`Load query failed: ${error.message}`);
  return data as unknown as ClientLoad | null;
}
