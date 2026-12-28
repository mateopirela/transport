import 'server-only';

import {
  cancellationText,
  cargoInsuranceState,
  uploadableTripDocumentKinds,
  uuidField,
  type AssignedTruck,
  type UnitType,
  type VerificationStatus,
} from '@transport/shared';

import type { Supabase } from '../viewer';
import { FINISHED_TRIP_STATUSES, type TripsView } from './tracking';

/** Rows per page of the trips list. */
export const TRIPS_PAGE_SIZE = 25;

/** Latest GPS points drawn on the map (about 16 h at one point per minute). */
export const MAP_POINTS_LIMIT = 1000;

const LOAD_SUMMARY =
  'origin_city, origin_state, destination_city, destination_state, pickup_window_start';

export interface TripParties {
  carrierName: string;
  carrierStatus: VerificationStatus;
  unitType: UnitType | null;
  plate: string | null;
  operatorName: string | null;
}

interface TripLoadSummary {
  origin_city: string;
  origin_state: string;
  destination_city: string;
  destination_state: string;
  pickup_window_start: string;
}

interface TripLoad extends TripLoadSummary {
  origin_lat: number;
  origin_lng: number;
  destination_lat: number;
  destination_lng: number;
  agreed_price_cents: number | null;
}

/**
 * The loads of the shipper's trips, from client_loads (I6): the client cannot
 * read the row of a load it sent to the platform, and its agreed price is the
 * client's, never the carrier's.
 */
async function tripLoads<T extends TripLoadSummary>(
  supabase: Supabase,
  loadIds: string[],
  columns: string,
): Promise<Map<string, T>> {
  const loads = new Map<string, T>();
  if (loadIds.length === 0) return loads;
  const { data, error } = await supabase
    .rpc('client_loads')
    .select(`id, ${columns}`)
    .in('id', loadIds);
  if (error) throw new Error(`Trip loads query failed: ${error.message}`);
  for (const row of data as unknown as (T & { id: string })[]) loads.set(row.id, row);
  return loads;
}

/**
 * Carrier, unit and operator of the shipper's trips (shipper_trip_parties:
 * the shipper cannot read the carrier's fleet tables directly).
 */
async function tripParties(supabase: Supabase, tripIds: string[]) {
  const parties = new Map<string, TripParties>();
  if (tripIds.length === 0) return parties;
  const { data, error } = await supabase.rpc('shipper_trip_parties', { p_trip_ids: tripIds });
  if (error) throw new Error(`Trip parties query failed: ${error.message}`);
  for (const row of data) {
    parties.set(row.trip_id, {
      carrierName: row.carrier_legal_name,
      carrierStatus: row.carrier_status,
      unitType: row.unit_type ?? null,
      plate: row.plate ?? null,
      operatorName: row.operator_name ?? null,
    });
  }
  return parties;
}

/**
 * The truck assigned to a trip of the company (N5), or null: not assigned
 * yet, or the account may not see trips (client_assigned_truck).
 */
export async function getAssignedTruck(
  supabase: Supabase,
  tripId: string,
): Promise<AssignedTruck | null> {
  const { data, error } = await supabase
    .rpc('client_assigned_truck', { p_trip_id: tripId })
    .maybeSingle();
  if (error) throw new Error(`Assigned truck query failed: ${error.message}`);
  return data;
}

/**
 * The company's active trips or its history (closed and cancelled), newest
 * first. RLS already limits a shipper to its own trips; filtering by company
 * keeps the query explicit and indexed.
 */
export async function listCompanyTrips(
  supabase: Supabase,
  companyId: string,
  { view, page }: { view: TripsView; page: number },
) {
  const from = (page - 1) * TRIPS_PAGE_SIZE;
  const finished = `(${FINISHED_TRIP_STATUSES.join(',')})`;
  let query = supabase
    .from('trips')
    .select('id, status, created_at, load_id', { count: 'exact' })
    .eq('shipper_company_id', companyId);
  query =
    view === 'history'
      ? query.in('status', FINISHED_TRIP_STATUSES)
      : query.not('status', 'in', finished);
  const { data, count, error } = await query
    .order('created_at', { ascending: false })
    .order('id')
    .range(from, from + TRIPS_PAGE_SIZE - 1);
  if (error) throw new Error(`Trips query failed: ${error.message}`);
  const [parties, loads] = await Promise.all([
    tripParties(
      supabase,
      data.map((trip) => trip.id),
    ),
    tripLoads<TripLoadSummary>(
      supabase,
      [...new Set(data.map((trip) => trip.load_id))],
      LOAD_SUMMARY,
    ),
  ]);
  return {
    rows: data.map((trip) => ({
      ...trip,
      load: loads.get(trip.load_id) ?? null,
      parties: parties.get(trip.id) ?? null,
    })),
    total: count ?? data.length,
  };
}

/**
 * Everything the trip screen shows, or null when the trip does not exist or
 * is not the company's. Locations come back only while the trip is active
 * (RLS).
 */
export async function getCompanyTrip(supabase: Supabase, companyId: string, tripId: string) {
  if (!uuidField.safeParse(tripId).success) return null;
  const { data: row, error } = await supabase
    .from('trips')
    .select(
      `id, load_id, carrier_company_id, status, estimated_unload_end_at, started_at, delivered_at,
       closed_at, cancelled_at, cancellation_reason, cancellation_reason_code, vehicle_id, created_at`,
    )
    .eq('id', tripId)
    .eq('shipper_company_id', companyId)
    .maybeSingle();
  if (error) throw new Error(`Trip query failed: ${error.message}`);
  if (!row) return null;
  const loads = await tripLoads<TripLoad>(
    supabase,
    [row.load_id],
    `${LOAD_SUMMARY}, origin_lat, origin_lng, destination_lat, destination_lng, agreed_price_cents`,
  );
  const trip = { ...row, load: loads.get(row.load_id) ?? null };

  const [
    events,
    incidents,
    evidence,
    documents,
    locations,
    conversation,
    parties,
    checklist,
    requirements,
    insurance,
  ] = await Promise.all([
    supabase
      .from('trip_events')
      .select(
        'id, event_type, occurred_at, estimated_unload_end_at, incident_id, notes, received_by_name',
      )
      .eq('trip_id', trip.id)
      .order('occurred_at')
      .order('recorded_at'),
    supabase
      .from('incidents')
      .select('id, kind, description, status, occurred_at, resolution')
      .eq('trip_id', trip.id)
      .order('occurred_at'),
    supabase
      .from('trip_evidence')
      .select('id, stage, storage_path, captured_at')
      .eq('trip_id', trip.id)
      .order('captured_at'),
    supabase
      .from('trip_documents')
      .select('id, kind, storage_path, file_name, created_at')
      .eq('trip_id', trip.id)
      .order('created_at'),
    supabase
      .from('trip_locations')
      .select('recorded_at, latitude, longitude')
      .eq('trip_id', trip.id)
      .order('recorded_at', { ascending: false })
      .limit(MAP_POINTS_LIMIT),
    // The chat with the carrier; never the carrier's internal one (H1, which RLS hides too).
    supabase
      .from('conversations')
      .select('id')
      .eq('trip_id', trip.id)
      .eq('kind', 'trip')
      .maybeSingle(),
    tripParties(supabase, [trip.id]),
    supabase.rpc('trip_checklist', { p_trip_id: trip.id }),
    supabase.from('trip_document_requirements').select('kind, uploader_sides, sort_order'),
    // I1: how the cargo is insured (the policy of the trip or the annual one).
    supabase.rpc('trip_cargo_insurance', { p_trip_id: trip.id }).maybeSingle(),
  ]);
  for (const [name, result] of Object.entries({
    events,
    incidents,
    evidence,
    documents,
    locations,
    conversation,
    checklist,
    requirements,
    insurance,
  })) {
    if (result.error) throw new Error(`Trip ${name} query failed: ${result.error.message}`);
  }

  return {
    trip,
    parties: parties.get(trip.id) ?? null,
    events: events.data ?? [],
    incidents: incidents.data ?? [],
    evidence: evidence.data ?? [],
    documents: documents.data ?? [],
    /** What the trip still needs (trip_checklist, D22). */
    checklist: checklist.data ?? [],
    /**
     * Kinds the shipper may upload (trip_document_requirements), in order;
     * the cargo insurance has its own section (I1).
     */
    uploadableKinds: uploadableTripDocumentKinds(requirements.data ?? [], 'shipper').filter(
      (kind) => kind !== 'cargo_insurance',
    ),
    /** The cargo insurance of the trip (I1). */
    cargoInsurance: insurance.data ? cargoInsuranceState(insurance.data) : null,
    // Oldest first, to draw the trail in order.
    locations: (locations.data ?? []).reverse(),
    conversationId: conversation.data?.id ?? null,
  };
}

/** The trip of a contracted load of the company, if any (link from the load screen). */
export async function findLoadTrip(supabase: Supabase, companyId: string, loadId: string) {
  const { data, error } = await supabase
    .from('trips')
    .select('id, status, carrier_company_id, cancellation_reason, cancellation_reason_code')
    .eq('load_id', loadId)
    .eq('shipper_company_id', companyId)
    .maybeSingle();
  if (error) throw new Error(`Load trip query failed: ${error.message}`);
  if (!data) return null;
  const parties = (await tripParties(supabase, [data.id])).get(data.id);
  // G5: the trip keeps the structured reason; the load only its notes.
  return {
    id: data.id,
    status: data.status,
    carrier: parties ? { name: parties.carrierName, status: parties.carrierStatus } : null,
    carrierCompanyId: data.carrier_company_id,
    cancellation: cancellationText(data.cancellation_reason_code, data.cancellation_reason),
  };
}
