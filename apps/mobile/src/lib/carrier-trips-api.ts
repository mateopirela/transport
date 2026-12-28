import {
  cancellationText,
  cargoInsuranceState,
  isTripActive,
  licensePairsFrom,
  operatorLicenseCurrent,
  tripDocumentStoragePath,
  uploadableTripDocumentKinds,
  type AssignableOperator,
  type AssignableUnit,
  type CancelTripValues,
  type CargoInsuranceState,
  type LicensePairs,
  type ProviderStatus,
  type SharedDocumentRow,
  type Tables,
  type TripChecklistRow,
  type TripDocumentKind,
  type TripStatus,
} from '@transport/shared';
import { randomUUID } from 'expo-crypto';
import { File as LocalFile } from 'expo-file-system';

import type { PickedFile } from './document-upload';
import { listOperators, listVehicles, loadCompanyContext, ownerDocumentIssue } from './fleet-api';
import { unitLabel } from './loads-api';
import type { Supabase } from './supabase';
import { isDuplicateUpload } from './evidence-queue';
import { fileStorage } from './file-storage';

// Data access of the carrier's trips screens (B20). Everything goes through
// the user's JWT: RLS shows a carrier only the trips of its company (and their
// loads, timeline, evidence and GPS points), and the assignment changes only
// through assign_trip (B06), which validates the unit, the operator and the
// status. The assignment notifies the operator (notify_trip_event, B07).

function check<T>({ data, error }: { data: T; error: unknown }): NonNullable<T> {
  if (error) throw error;
  if (data === null || data === undefined) throw new Error('empty response');
  return data;
}

const TRIP_COLUMNS =
  'id, status, load_id, offer_id, shipper_company_id, vehicle_id, operator_id, business_unit_id, estimated_unload_end_at, cancellation_reason, cancellation_reason_code, created_at, updated_at';

type TripRow = Pick<
  Tables<'trips'>,
  | 'id'
  | 'status'
  | 'load_id'
  | 'offer_id'
  | 'shipper_company_id'
  | 'vehicle_id'
  | 'operator_id'
  | 'business_unit_id'
  | 'estimated_unload_end_at'
  | 'cancellation_reason'
  | 'cancellation_reason_code'
  | 'created_at'
  | 'updated_at'
>;

const LOAD_COLUMNS =
  'id, origin_city, origin_state, origin_address, origin_lat, origin_lng, destination_city, destination_state, destination_address, destination_lat, destination_lng, pickup_window_start, pickup_window_end, delivery_window_start, delivery_window_end, cargo_type, description, weight_kg, unit_type, special_requirements, agreed_price_cents';

export type CarrierTripLoad = Pick<
  Tables<'loads'>,
  | 'id'
  | 'origin_city'
  | 'origin_state'
  | 'origin_address'
  | 'origin_lat'
  | 'origin_lng'
  | 'destination_city'
  | 'destination_state'
  | 'destination_address'
  | 'destination_lat'
  | 'destination_lng'
  | 'pickup_window_start'
  | 'pickup_window_end'
  | 'delivery_window_start'
  | 'delivery_window_end'
  | 'cargo_type'
  | 'description'
  | 'weight_kg'
  | 'unit_type'
  | 'special_requirements'
  | 'agreed_price_cents'
>;

export interface LastPosition {
  lat: number;
  lng: number;
  recordedAt: string;
}

export interface CarrierTripSummary {
  id: string;
  status: TripStatus;
  load: CarrierTripLoad;
  vehicleId: string | null;
  operatorId: string | null;
  /** How the unit and the operator are named, when assigned. */
  unitName: string | null;
  operatorName: string | null;
  estimatedUnloadEndAt: string | null;
  /** Latest GPS point, only for trips on the road. */
  lastPosition: LastPosition | null;
  pickupAt: string;
  updatedAt: string;
}

/** Statuses in which a trip keeps a unit and an operator busy. */
const BUSY_STATUSES: readonly TripStatus[] = [
  'assigned',
  'en_route_to_pickup',
  'at_pickup',
  'loading',
  'in_transit',
  'at_delivery',
  'unloading',
];

async function lastPosition(client: Supabase, tripId: string): Promise<LastPosition | null> {
  const point = check(
    await client
      .from('trip_locations')
      .select('latitude, longitude, recorded_at')
      .eq('trip_id', tripId)
      .order('recorded_at', { ascending: false })
      .limit(1),
  )[0];
  return point
    ? { lat: point.latitude, lng: point.longitude, recordedAt: point.recorded_at }
    : null;
}

async function namesOf(client: Supabase, companyId: string) {
  const [vehicles, operators] = await Promise.all([
    client.from('vehicles').select('id, plate, fleet_number').eq('company_id', companyId),
    client.from('operators').select('id, full_name').eq('company_id', companyId),
  ]);
  return {
    unit: new Map(check(vehicles).map((v) => [v.id, unitLabel(v)])),
    operator: new Map(check(operators).map((o) => [o.id, o.full_name])),
  };
}

function summarize(
  trip: TripRow,
  load: CarrierTripLoad,
  names: Awaited<ReturnType<typeof namesOf>>,
  position: LastPosition | null,
): CarrierTripSummary {
  return {
    id: trip.id,
    status: trip.status,
    load,
    vehicleId: trip.vehicle_id,
    operatorId: trip.operator_id,
    unitName: trip.vehicle_id ? (names.unit.get(trip.vehicle_id) ?? null) : null,
    operatorName: trip.operator_id ? (names.operator.get(trip.operator_id) ?? null) : null,
    estimatedUnloadEndAt: trip.estimated_unload_end_at,
    lastPosition: position,
    pickupAt: load.pickup_window_start,
    updatedAt: trip.updated_at,
  };
}

/** Statuses of finished trips: the history section, paged. */
const FINISHED_STATUSES: TripStatus[] = ['delivered', 'closed', 'cancelled'];

/** Finished trips shown at first, and added by each "Ver más". */
export const HISTORY_PAGE_SIZE = 20;

/** Rows per request, below PostgREST's max_rows (1000): longer lists are paged. */
const PAGE_SIZE = 500;

/**
 * Trips of the company, unfinished or finished, in a stable order (`column`
 * then `id`), up to `max` rows. Pages of PAGE_SIZE continue after the last row
 * fetched (keyset), so a trip that changes between requests never shifts
 * another one out of the result, and lists longer than max_rows are complete.
 */
async function tripsInOrder(
  client: Supabase,
  companyId: string,
  {
    finished,
    column,
    ascending,
    max,
  }: { finished: boolean; column: 'created_at' | 'updated_at'; ascending: boolean; max: number },
): Promise<TripRow[]> {
  const rows: TripRow[] = [];
  let last: TripRow | undefined;
  while (rows.length < max) {
    const size = Math.min(PAGE_SIZE, max - rows.length);
    let query = client.from('trips').select(TRIP_COLUMNS).eq('carrier_company_id', companyId);
    query = finished
      ? query.in('status', FINISHED_STATUSES)
      : query.not('status', 'in', `(${FINISHED_STATUSES.join(',')})`);
    if (last) {
      // Server values (a timestamp and a uuid), quoted for the filter syntax.
      const op = ascending ? 'gt' : 'lt';
      const at = `"${last[column]}"`;
      query = query.or(`${column}.${op}.${at},and(${column}.eq.${at},id.${op}.${last.id})`);
    }
    const page = check(
      await query.order(column, { ascending }).order('id', { ascending }).limit(size),
    );
    rows.push(...page);
    last = page[page.length - 1];
    if (page.length < size) break;
  }
  return rows;
}

/** Loads of the given ids, in chunks so neither the URL nor max_rows limits them. */
async function loadsById(client: Supabase, ids: readonly string[]) {
  const chunks: string[][] = [];
  for (let i = 0; i < ids.length; i += 100) chunks.push(ids.slice(i, i + 100));
  const pages = await Promise.all(
    chunks.map(async (chunk) =>
      check(await client.from('loads').select(LOAD_COLUMNS).in('id', chunk)),
    ),
  );
  return new Map(pages.flat().map((l) => [l.id, l]));
}

export interface CarrierTripList {
  trips: CarrierTripSummary[];
  /** There are finished trips beyond `historyLimit`. */
  hasMoreHistory: boolean;
}

/**
 * The carrier's trips with their load, assignment and last position: every
 * unfinished trip (to assign, upcoming, on the road), however old, plus the
 * `historyLimit` most recently changed finished ones.
 */
export async function listCarrierTrips(
  client: Supabase,
  companyId: string,
  historyLimit: number = HISTORY_PAGE_SIZE,
): Promise<CarrierTripList> {
  const [open, history] = await Promise.all([
    tripsInOrder(client, companyId, {
      finished: false,
      column: 'created_at',
      ascending: true,
      max: Infinity,
    }),
    // One more than shown, to know whether there is a next page.
    tripsInOrder(client, companyId, {
      finished: true,
      column: 'updated_at',
      ascending: false,
      max: historyLimit + 1,
    }),
  ]);
  const trips = [...open, ...history.slice(0, historyLimit)];
  const hasMoreHistory = history.length > historyLimit;
  if (trips.length === 0) return { trips: [], hasMoreHistory };
  const [loadById, names, positions] = await Promise.all([
    loadsById(
      client,
      trips.map((t) => t.load_id),
    ),
    namesOf(client, companyId),
    Promise.all(
      trips.map(
        async (t) =>
          [t.id, isTripActive(t.status) ? await lastPosition(client, t.id) : null] as const,
      ),
    ),
  ]);
  const positionByTrip = new Map(positions);
  return {
    trips: trips.flatMap((trip) => {
      const load = loadById.get(trip.load_id);
      return load ? [summarize(trip, load, names, positionByTrip.get(trip.id) ?? null)] : [];
    }),
    hasMoreHistory,
  };
}

export type CarrierTripEvent = Pick<
  Tables<'trip_events'>,
  'id' | 'event_type' | 'occurred_at' | 'estimated_unload_end_at' | 'received_by_name'
>;

export type CarrierTripIncident = Pick<
  Tables<'incidents'>,
  'id' | 'kind' | 'description' | 'status' | 'occurred_at'
>;

export interface AssignmentOptions {
  units: (AssignableUnit & { name: string })[];
  operators: (AssignableOperator & { name: string })[];
  /** Unit of the winning offer, the default choice. */
  offeredUnitId: string | null;
  /** Current license <-> unit kind pairs (license_unit_compatibility), as assign_trip checks them. */
  licensePairs: LicensePairs;
}

export interface CarrierTripDetail {
  trip: CarrierTripSummary;
  cancellationReason: string | null;
  events: CarrierTripEvent[];
  incidents: CarrierTripIncident[];
  evidence: { pickup: number; delivery: number };
  /** GPS points of the trip, oldest first (latest 300). */
  trail: { lat: number; lng: number }[];
  /** The chat with the shipper. */
  conversationId: string | null;
  /** The carrier's internal chat with the operator (H1, D28). */
  internalConversationId: string | null;
  /** Accounts of the company, to hide the internal chat from a lone hombre-camión (D13-E1). */
  staffCount: number;
  assignment: AssignmentOptions;
  documents: TripDocument[];
  /** What the trip still needs (trip_checklist, D22). */
  checklist: TripChecklistRow[];
  /** Kinds the carrier side may upload, in catalog order. */
  uploadableKinds: TripDocumentKind[];
  /** Documents shared with the shipper on this trip, in force and revoked (G6). */
  sharedDocuments: SharedDocumentRow[];
  /** The shipper's provider decision about the company (G6); null = pending. */
  provider: { status: ProviderStatus; notes: string | null } | null;
  /** The cargo insurance of the trip (I1): the shipper's, shown as a state. */
  cargoInsurance: CargoInsuranceState | null;
  /** What the client wrote for the contracted carrier (N2); the notes, only for the manager. */
  clientDetails: { requirements: string | null; managerNotes: string | null };
}

export type TripDocument = Pick<
  Tables<'trip_documents'>,
  'id' | 'kind' | 'storage_path' | 'file_name' | 'created_at'
>;

/**
 * Units and operators the carrier can assign, with what else they are busy
 * with. A Coordinador may only assign those of the trip's business unit
 * (`assign_trip` refuses the rest); the Gerente may use any of the company.
 */
async function assignmentOptions(
  client: Supabase,
  companyId: string,
  trip: TripRow,
  isManager: boolean,
): Promise<AssignmentOptions> {
  const context = await loadCompanyContext(client, companyId);
  const [vehicles, operators, busy, offer, usual, pairs, refused] = await Promise.all([
    listVehicles(client, context),
    listOperators(client, companyId),
    client
      .from('trips')
      .select('id, vehicle_id, operator_id')
      .eq('carrier_company_id', companyId)
      .in('status', [...BUSY_STATUSES])
      .neq('id', trip.id),
    client.from('offers').select('vehicle_id').eq('id', trip.offer_id).maybeSingle(),
    client
      .from('vehicles')
      .select('id, current_operator_id')
      .eq('company_id', companyId)
      .is('archived_at', null),
    client.from('license_unit_compatibility').select('license_type, vehicle_kind, allowed'),
    // Y4: the units known not to match the load, as assign_trip checks them.
    client.rpc('carrier_trip_refused_units', { p_trip_id: trip.id }),
  ]);
  if (offer.error) throw offer.error;
  const others = check(busy);
  const conflicts = new Map(check(refused).map((r) => [r.vehicle_id, r.conflicts]));
  const inScope = (row: { business_unit_id: string }) =>
    isManager || row.business_unit_id === trip.business_unit_id;
  const usualOperator = new Map(check(usual).map((v) => [v.id, v.current_operator_id]));
  const now = new Date();
  return {
    units: vehicles
      .filter((v) => v.unit_type !== null && inScope(v))
      .map((v) => ({
        id: v.id,
        name: unitLabel(v),
        kind: v.kind,
        unitType: v.unit_type,
        expiredDocuments: v.unitDocumentsExpired,
        // assign_trip checks the unit and the chosen operator apart (R4).
        documentIssue: v.unitDocumentIssue,
        conflicts: conflicts.get(v.id) ?? null,
        currentOperatorId: usualOperator.get(v.id) ?? null,
        otherTrips: others.filter((t) => t.vehicle_id === v.id).length,
      })),
    operators: operators.filter(inScope).map((o) => ({
      id: o.id,
      name: o.full_name,
      hasAccount: o.profile_id !== null,
      licenseType: o.license_type,
      licenseCurrent: operatorLicenseCurrent(o, context.requirements, context.documents, now),
      documentIssue: ownerDocumentIssue(context, { type: 'operator', id: o.id }, o.full_name),
      otherTrips: others.filter((t) => t.operator_id === o.id).length,
    })),
    offeredUnitId: offer.data?.vehicle_id ?? null,
    licensePairs: licensePairsFrom(check(pairs)),
  };
}

/** One trip of the carrier with everything its detail screen shows, or null. */
export async function loadCarrierTrip(
  client: Supabase,
  companyId: string,
  tripId: string,
  isManager: boolean,
): Promise<CarrierTripDetail | null> {
  const found = await client
    .from('trips')
    .select(TRIP_COLUMNS)
    .eq('id', tripId)
    .eq('carrier_company_id', companyId)
    .maybeSingle();
  if (found.error) throw found.error;
  const trip = found.data;
  if (!trip) return null;

  const [
    load,
    names,
    events,
    incidents,
    evidence,
    trail,
    conversation,
    internalConversation,
    staff,
    assignment,
    documents,
    checklist,
    requirements,
    shared,
    provider,
    insurance,
    clientDetails,
  ] = await Promise.all([
    client.from('loads').select(LOAD_COLUMNS).eq('id', trip.load_id).single(),
    namesOf(client, companyId),
    client
      .from('trip_events')
      .select('id, event_type, occurred_at, estimated_unload_end_at, received_by_name')
      .eq('trip_id', trip.id)
      .order('occurred_at')
      .order('recorded_at'),
    client
      .from('incidents')
      .select('id, kind, description, status, occurred_at')
      .eq('trip_id', trip.id)
      .order('occurred_at', { ascending: false }),
    client.from('trip_evidence').select('stage').eq('trip_id', trip.id),
    client
      .from('trip_locations')
      .select('latitude, longitude, recorded_at')
      .eq('trip_id', trip.id)
      .order('recorded_at', { ascending: false })
      .limit(300),
    client
      .from('conversations')
      .select('id')
      .eq('trip_id', trip.id)
      .eq('kind', 'trip')
      .maybeSingle(),
    client
      .from('conversations')
      .select('id')
      .eq('trip_id', trip.id)
      .eq('kind', 'trip_internal')
      .maybeSingle(),
    client
      .from('profiles')
      .select('id', { count: 'exact', head: true })
      .eq('company_id', companyId),
    assignmentOptions(client, companyId, trip, isManager),
    client
      .from('trip_documents')
      .select('id, kind, storage_path, file_name, created_at')
      .eq('trip_id', trip.id)
      .order('created_at'),
    client.rpc('trip_checklist', { p_trip_id: trip.id }),
    client.from('trip_document_requirements').select('kind, uploader_sides, sort_order'),
    client.rpc('trip_shared_documents', { p_trip_id: trip.id }),
    client
      .from('provider_approvals')
      .select('status, notes')
      .eq('shipper_company_id', trip.shipper_company_id)
      .eq('carrier_company_id', companyId)
      .maybeSingle(),
    // I1: whether the shipper proved the cargo insurance (the state, never the policy).
    client.rpc('trip_cargo_insurance', { p_trip_id: trip.id }).maybeSingle(),
    // N2: Postgres leaves the notes for the manager out for a coordinator.
    client.rpc('trip_load_details', { p_trip_id: trip.id }).maybeSingle(),
  ]);
  if (provider.error) throw provider.error;
  if (insurance.error) throw insurance.error;
  if (clientDetails.error) throw clientDetails.error;
  if (conversation.error) throw conversation.error;
  if (internalConversation.error) throw internalConversation.error;
  if (staff.error) throw staff.error;
  const points = check(trail);
  const latest = points[0];
  const photos = check(evidence);
  return {
    trip: summarize(
      trip,
      check(load),
      names,
      latest
        ? { lat: latest.latitude, lng: latest.longitude, recordedAt: latest.recorded_at }
        : null,
    ),
    cancellationReason: cancellationText(trip.cancellation_reason_code, trip.cancellation_reason),
    events: check(events),
    incidents: check(incidents),
    evidence: {
      pickup: photos.filter((p) => p.stage === 'pickup').length,
      delivery: photos.filter((p) => p.stage === 'delivery').length,
    },
    trail: points.map((p) => ({ lat: p.latitude, lng: p.longitude })).reverse(),
    conversationId: conversation.data?.id ?? null,
    internalConversationId: internalConversation.data?.id ?? null,
    staffCount: staff.count ?? 0,
    assignment,
    documents: check(documents),
    checklist: check(checklist),
    uploadableKinds: uploadableTripDocumentKinds(check(requirements), 'carrier'),
    sharedDocuments: check(shared),
    provider: provider.data,
    clientDetails: {
      requirements: clientDetails.data?.requirements_text ?? null,
      managerNotes: clientDetails.data?.manager_notes ?? null,
    },
    cargoInsurance: insurance.data ? cargoInsuranceState(insurance.data) : null,
  };
}

/** The manager stops sharing a document with the trip's shipper (G6, revoke_document_share). */
export async function revokeDocumentShare(client: Supabase, shareId: string): Promise<void> {
  const { error } = await client.rpc('revoke_document_share', { p_share_id: shareId });
  if (error) throw error;
}

/** Assigns (or reassigns) the unit and the operator; the operator gets a push. */
export async function assignTrip(
  client: Supabase,
  tripId: string,
  vehicleId: string,
  operatorId: string,
): Promise<void> {
  const { error } = await client.rpc('assign_trip', {
    p_trip_id: tripId,
    p_vehicle_id: vehicleId,
    p_operator_id: operatorId,
  });
  if (error) throw error;
}

/**
 * Cancels the trip before the operator starts loading (cancel_trip, G5): a
 * reason from the list and notes. After departure the unit waits for its
 * release (D20).
 */
export async function cancelTrip(
  client: Supabase,
  tripId: string,
  values: CancelTripValues,
): Promise<void> {
  const { error } = await client.rpc('cancel_trip', {
    p_trip_id: tripId,
    p_reason_code: values.reasonCode,
    // Blank is no notes (cancel_trip trims it to null).
    p_notes: values.notes ?? '',
  });
  if (error) throw error;
}

const TRIP_DOCUMENTS_BUCKET = 'trip-documents';

/**
 * Uploads a trip document (Carta Porte, D09) to `trip-documents` at
 * `{trip}/{uuid}.{ext}` and registers it with add_trip_document (B15), which
 * checks that the caller is the trip's carrier and uploaded that file.
 */
export async function uploadTripDocument(
  client: Supabase,
  input: { tripId: string; kind: TripDocumentKind; file: PickedFile; fileId?: string | undefined },
): Promise<void> {
  const { tripId, kind, file } = input;
  const path = tripDocumentStoragePath({
    tripId,
    // The same one again after a lost answer (X9): add_trip_document returns the document it has.
    fileId: input.fileId ?? randomUUID(),
    mimeType: file.mimeType,
  });
  const bytes = await new LocalFile(file.uri).arrayBuffer();
  const upload = await fileStorage(client)
    .from(TRIP_DOCUMENTS_BUCKET)
    .upload(path, bytes, { contentType: file.mimeType, upsert: false });
  if (upload.error && !isDuplicateUpload(upload.error)) throw upload.error;
  const { error } = await client.rpc('add_trip_document', {
    p_trip_id: tripId,
    p_kind: kind,
    p_storage_path: path,
    p_file_name: file.name ?? path.slice(path.indexOf('/') + 1),
  });
  if (error) throw error;
}

/** Short-lived link to open a trip document (the bucket policy checks the reader). */
export async function tripDocumentUrl(client: Supabase, storagePath: string): Promise<string> {
  const { data, error } = await fileStorage(client)
    .from(TRIP_DOCUMENTS_BUCKET)
    .createSignedUrl(storagePath, 60);
  if (error) throw error;
  return data.signedUrl;
}
