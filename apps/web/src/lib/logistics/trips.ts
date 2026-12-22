import 'server-only';

import {
  LOGISTICS_TRIPS_PAGE_SIZE,
  logisticsTripViewStatuses,
  TRIP_STATUSES,
  uuidField,
  type LogisticsTripFilters,
  type TripChecklistRow,
  type TripStatus,
  type UnitType,
} from '@transport/shared';

import type { Supabase } from '../viewer';
import { MAP_POINTS_LIMIT } from '../trips/queries';
import { isLogisticsSignalLost } from './signal';

/** A trip of a brokered load as Logística lists it (logistics_trips, L7). */
export interface LogisticsTrip {
  id: string;
  loadId: string;
  status: TripStatus;
  route: string;
  pickupAt: string;
  shipperName: string;
  carrierName: string;
  plate: string | null;
  lastLocatedAt: string | null;
  openIncidents: number;
  delayed: boolean;
}

/**
 * The trips of the brokered loads, newest first, with the filters of the
 * screen (L7). Postgres decides who may read them (logistics_trips: the
 * principal, or an employee with `trips.view`) and returns only names, never
 * the tables behind them.
 */
export async function listLogisticsTrips(
  supabase: Supabase,
  filters: LogisticsTripFilters,
): Promise<{ rows: LogisticsTrip[]; total: number }> {
  const statuses = filters.status
    ? [filters.status]
    : logisticsTripViewStatuses(filters.view, TRIP_STATUSES);
  const query = (limit: number, offset: number) =>
    supabase.rpc('logistics_trips', {
      p_statuses: statuses,
      p_with_open_incidents: filters.withOpenIncidents,
      p_delayed: filters.delayed,
      p_search: filters.search ?? undefined,
      p_limit: limit,
      p_offset: offset,
    });
  const offset = (filters.page - 1) * LOGISTICS_TRIPS_PAGE_SIZE;
  const { data, error } = await query(LOGISTICS_TRIPS_PAGE_SIZE, offset);
  if (error) throw new Error(`Logistics trips query failed: ${error.message}`);
  // A page past the end has no row to carry the total: ask for the first one.
  let total = data[0]?.total_count ?? 0;
  if (data.length === 0 && offset > 0) {
    const first = await query(1, 0);
    if (first.error) throw new Error(`Logistics trips query failed: ${first.error.message}`);
    total = first.data[0]?.total_count ?? 0;
  }
  const rows = data.map((trip) => ({
    id: trip.trip_id,
    loadId: trip.load_id,
    status: trip.status,
    route: `${trip.origin_city} → ${trip.destination_city}`,
    pickupAt: trip.pickup_at,
    shipperName: trip.shipper_name,
    carrierName: trip.carrier_name,
    plate: trip.plate,
    lastLocatedAt: trip.last_located_at,
    openIncidents: trip.open_incidents,
    delayed: trip.delayed,
  }));
  return { rows, total };
}

/** A trip on the road, for the general map (logistics_trip_map). */
export interface LogisticsMapTrip {
  id: string;
  status: TripStatus;
  route: string;
  carrierName: string;
  plate: string | null;
  position: { lat: number; lng: number } | null;
  lastLocatedAt: string | null;
  openIncidents: number;
  delayed: boolean;
  /** On the road, with a last point older than NO_SIGNAL_AFTER_MS (decided on the server, so the page hydrates the same). */
  noSignal: boolean;
}

export async function listLogisticsMapTrips(
  supabase: Supabase,
  now: Date,
): Promise<LogisticsMapTrip[]> {
  const { data, error } = await supabase.rpc('logistics_trip_map');
  if (error) throw new Error(`Logistics map query failed: ${error.message}`);
  return data.map((trip) => ({
    id: trip.trip_id,
    status: trip.status,
    route: `${trip.origin_city} → ${trip.destination_city}`,
    carrierName: trip.carrier_name,
    plate: trip.plate,
    position:
      trip.last_latitude !== null && trip.last_longitude !== null
        ? { lat: trip.last_latitude, lng: trip.last_longitude }
        : null,
    lastLocatedAt: trip.last_located_at,
    openIncidents: trip.open_incidents,
    delayed: trip.delayed,
    noSignal: isLogisticsSignalLost(trip.status, trip.last_located_at, now),
  }));
}

/** An incident of the follow-up list (logistics_incidents). */
export interface LogisticsIncident {
  id: string;
  tripId: string;
  kind: string;
  status: 'open' | 'resolved';
  description: string;
  occurredAt: string;
  resolution: string | null;
  route: string;
  carrierName: string;
}

export const LOGISTICS_INCIDENTS_PAGE_SIZE = 10;

export async function listLogisticsIncidents(
  supabase: Supabase,
  status: 'open' | 'resolved' | null,
  page: number,
): Promise<{ rows: LogisticsIncident[]; total: number }> {
  const query = (limit: number, offset: number) =>
    supabase.rpc('logistics_incidents', {
      p_status: status ?? undefined,
      p_limit: limit,
      p_offset: offset,
    });
  const offset = (page - 1) * LOGISTICS_INCIDENTS_PAGE_SIZE;
  const { data, error } = await query(LOGISTICS_INCIDENTS_PAGE_SIZE, offset);
  if (error) throw new Error(`Logistics incidents query failed: ${error.message}`);
  // A page past the end has no row to carry the total: ask for the first one.
  let total = data[0]?.total_count ?? 0;
  if (data.length === 0 && offset > 0) {
    const first = await query(1, 0);
    if (first.error) throw new Error(`Logistics incidents query failed: ${first.error.message}`);
    total = first.data[0]?.total_count ?? 0;
  }
  return {
    rows: data.map((row) => ({
      id: row.incident_id,
      tripId: row.trip_id,
      kind: row.kind,
      status: row.status,
      description: row.description,
      occurredAt: row.occurred_at,
      resolution: row.resolution,
      route: `${row.origin_city} → ${row.destination_city}`,
      carrierName: row.carrier_name,
    })),
    total,
  };
}

/**
 * What Logística checks before the unit leaves (logistics_trip_coverage, N2):
 * the policy in force and what the client asked of it. The generated type says
 * that every column is there.
 */
export interface TripCoverage {
  confirmation_required: boolean;
  confirmed_at: string | null;
  confirmed_by_name: string | null;
  document_id: string | null;
  document_source: 'trip' | 'annual' | null;
  /** When the policy of the trip was uploaded, or when the annual one ends. */
  document_date: string | null;
  shipper_company_id: string;
  declared_value_cents: number | null;
  insurance_requirements: string | null;
  requirements_text: string | null;
  can_confirm: boolean;
}

/**
 * Everything the trip screen shows (L7), or null when the trip does not exist
 * or the caller does not read it. The timeline, evidence, incidents, documents
 * and positions come from the tables whose policies Logística passes since L7;
 * the parties and the closing list, from RPCs.
 */
export async function getLogisticsTrip(supabase: Supabase, tripId: string) {
  if (!uuidField.safeParse(tripId).success) return null;
  const detail = await supabase.rpc('logistics_trip_detail', { p_trip_id: tripId }).maybeSingle();
  if (detail.error) throw new Error(`Logistics trip query failed: ${detail.error.message}`);
  const trip = detail.data;
  if (!trip) return null;

  const [events, incidents, evidence, documents, locations, checklist, conversation, coverage] =
    await Promise.all([
      supabase
        .from('trip_events')
        .select(
          'id, event_type, occurred_at, estimated_unload_end_at, incident_id, notes, received_by_name',
        )
        .eq('trip_id', tripId)
        .order('occurred_at')
        .order('recorded_at'),
      supabase
        .from('incidents')
        .select('id, kind, description, status, occurred_at, resolution')
        .eq('trip_id', tripId)
        .order('occurred_at'),
      supabase
        .from('trip_evidence')
        .select('id, stage, storage_path, captured_at')
        .eq('trip_id', tripId)
        .order('captured_at'),
      supabase
        .from('trip_documents')
        .select('id, kind, storage_path, file_name, created_at')
        .eq('trip_id', tripId)
        .order('created_at'),
      supabase
        .from('trip_locations')
        .select('recorded_at, latitude, longitude')
        .eq('trip_id', tripId)
        .order('recorded_at', { ascending: false })
        .limit(MAP_POINTS_LIMIT),
      supabase.rpc('trip_checklist', { p_trip_id: tripId }),
      // The chat of the contracted trip (`trip`): the policy opens it only with
      // `trips.chats` (or to the principal), never the carrier's internal one.
      supabase
        .from('conversations')
        .select('id')
        .eq('trip_id', tripId)
        .eq('kind', 'trip')
        .maybeSingle(),
      supabase.rpc('logistics_trip_coverage', { p_trip_id: tripId }).maybeSingle(),
    ]);
  for (const [name, result] of Object.entries({
    events,
    incidents,
    evidence,
    documents,
    locations,
    checklist,
    conversation,
    coverage,
  })) {
    if (result.error)
      throw new Error(`Logistics trip ${name} query failed: ${result.error.message}`);
  }

  return {
    trip: {
      id: trip.trip_id,
      loadId: trip.load_id,
      status: trip.status,
      shipperName: trip.shipper_name,
      carrierName: trip.carrier_name,
      plate: trip.plate,
      unitType: trip.unit_type as UnitType | null,
      operatorName: trip.operator_name,
      origin: { lat: trip.origin_lat, lng: trip.origin_lng, city: trip.origin_city },
      destination: {
        lat: trip.destination_lat,
        lng: trip.destination_lng,
        city: trip.destination_city,
      },
      pickupStart: trip.pickup_start,
      pickupEnd: trip.pickup_end,
      deliveryStart: trip.delivery_start,
      deliveryEnd: trip.delivery_end,
      startedAt: trip.started_at,
      estimatedUnloadEndAt: trip.estimated_unload_end_at,
      cancelledAt: trip.cancelled_at,
      cancellationReason: trip.cancellation_reason,
      cancellationReasonCode: trip.cancellation_reason_code,
      delayed: trip.delayed,
      costsRegistered: trip.costs_registered,
    },
    events: events.data ?? [],
    incidents: incidents.data ?? [],
    evidence: evidence.data ?? [],
    documents: documents.data ?? [],
    checklist: (checklist.data ?? []) as TripChecklistRow[],
    // Oldest first, to draw the trail in order.
    locations: (locations.data ?? []).reverse(),
    conversationId: conversation.data?.id ?? null,
    coverage: coverage.data as TripCoverage | null,
  };
}

/** The messages of the chat of a trip, oldest first (RLS: `trips.chats` or the principal). */
export async function getLogisticsTripChat(supabase: Supabase, conversationId: string) {
  const { data, error } = await supabase
    .from('messages')
    .select('id, sender_id, sender_role, body, attachments, created_at')
    .eq('conversation_id', conversationId)
    .order('created_at', { ascending: false })
    .limit(200);
  if (error) throw new Error(`Logistics chat query failed: ${error.message}`);
  return data.reverse();
}
