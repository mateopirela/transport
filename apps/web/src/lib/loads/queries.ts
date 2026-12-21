import 'server-only';

import {
  DIRECT_PUBLISHING_SETTING,
  isDirectPublishingOpen,
  roadDistanceFactor,
  uuidField,
  type BrokeredQuoteStatus,
  type Tables,
} from '@transport/shared';
import { notFound } from 'next/navigation';

import { requireAccess } from '../session';
import { createClient } from '../supabase/server';
import type { Supabase } from '../viewer';
import { isQuoteFilter, type LoadListFilter } from './status';

/** The signed-in shipper's client and company for a loads screen (access checked). */
export async function shipperContext(pathname: string) {
  const viewer = await requireAccess(pathname);
  const supabase = await createClient();
  if (!supabase || !viewer.company) notFound();
  return { supabase, companyId: viewer.company.id };
}

/**
 * Whether the clients publish directly to the carriers (W2, D39-E1): off
 * unless an admin opened it. On a failed query it counts as off, which is what
 * publish_load would answer too.
 */
export async function directPublishingOpen(supabase: Supabase): Promise<boolean> {
  const { data } = await supabase
    .from('platform_settings')
    .select('value')
    .eq('key', DIRECT_PUBLISHING_SETTING)
    .maybeSingle();
  return isDirectPublishingOpen(data?.value);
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
};

/** Rows per page of the loads list. */
export const LOADS_PAGE_SIZE = 25;

/**
 * Columns of the loads list. created_at is here because the list is ordered by
 * it: on an RPC (client_loads) PostgREST orders the selected record, so a
 * column outside the select fails with 42703 (unlike a filter, or a table).
 */
const LIST_COLUMNS =
  'id, status, origin_city, origin_state, destination_city, destination_state, pickup_window_start, unit_type, proposed_price_cents, brokered, brokered_status, created_at';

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
  | 'created_at'
>;

/**
 * The company's loads, newest first. RLS already limits a shipper to its own
 * loads; filtering by company keeps the query explicit and indexed.
 */
export async function listCompanyLoads(
  supabase: Supabase,
  companyId: string,
  { status, page }: { status: LoadListFilter | null; page: number },
) {
  const from = (page - 1) * LOADS_PAGE_SIZE;
  let query = supabase
    .rpc('client_loads', {}, { count: 'exact' })
    .select(LIST_COLUMNS)
    .eq('shipper_company_id', companyId)
    .is('archived_at', null);
  if (status && isQuoteFilter(status)) {
    // A load sent to Transport stays a draft until the client accepts its price.
    query = query.eq('status', 'draft').eq('brokered_status', status);
  } else if (status) {
    query = query.eq('status', status);
    // "Borrador" is what the client has not sent yet.
    if (status === 'draft') query = query.eq('brokered', false);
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

/** A request to change a contracted load, as the client reads it. */
export type LoadChangeRequest = Tables<'load_change_requests'>;

/**
 * The change requests of one load, newest first. A major change to a load
 * that is already contracted goes to Transport for review instead of being
 * saved directly; RLS limits the rows to the client's own company.
 */
export async function listLoadChangeRequests(
  supabase: Supabase,
  loadId: string,
): Promise<LoadChangeRequest[]> {
  // A malformed id from the URL has no requests, it is not a database error.
  if (!uuidField.safeParse(loadId).success) return [];
  const { data, error } = await supabase
    .from('load_change_requests')
    .select('*')
    .eq('load_id', loadId)
    .order('created_at', { ascending: false })
    .order('id');
  if (error) throw new Error(`Load change requests query failed: ${error.message}`);
  return data ?? [];
}
