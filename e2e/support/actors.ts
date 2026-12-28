import { createHash, randomUUID } from 'node:crypto';

import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import {
  candidateFromRow,
  DEFAULT_TOP_N,
  evidenceStoragePath,
  matchExplanation,
  recommend,
  toRecommendation,
  type Database,
  type Recommendation,
  type TripEventType,
} from '@transport/shared';

import { DEMO_PASSWORD, users, type DemoUser } from './demo';
import { supabaseSettings } from './env';
import { DEMO_ADMIN_TOTP_KEY, DEMO_LOGISTICS_TOTP_KEY, unusedCode } from './totp';

// The carrier and the operator use the mobile app, which Playwright cannot
// drive (their UI flows are the Maestro flows in apps/mobile/.maestro). Here
// they act through the same RPCs the app calls, with their own JWT and the
// anon key: RLS and every RPC check apply exactly as on the phone.

export type Client = SupabaseClient<Database>;

/** A Supabase client signed in as a demo user (no session persistence). */
export async function signInAs(user: DemoUser): Promise<Client> {
  const { url, anonKey } = supabaseSettings();
  const client = createClient<Database>(url, anonKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { error } = await client.auth.signInWithPassword({
    email: users[user],
    password: DEMO_PASSWORD,
  });
  if (error) throw new Error(`Sign-in of ${users[user]} failed: ${error.message}`);
  return client;
}

/** Whether these credentials open a session, which is closed at once. */
export async function signsIn(email: string, password: string): Promise<boolean> {
  const { url, anonKey } = supabaseSettings();
  const { auth } = createClient<Database>(url, anonKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { error } = await auth.signInWithPassword({ email, password });
  if (error && error.code !== 'invalid_credentials') throw error;
  if (!error) await auth.signOut({ scope: 'local' });
  return !error;
}

/**
 * A Supabase client of the platform's staff past the second factor (aal2),
 * which every RPC of the admin and of Logística asks for (D46, W2).
 */
export async function signInAsStaff(user: 'admin' | 'logistica'): Promise<Client> {
  const client = await signInAs(user);
  const { data, error } = await client.auth.mfa.listFactors();
  const factorId = data?.totp[0]?.id;
  if (error || !factorId) throw new Error(`${users[user]} has no verified TOTP factor in the seed`);
  const key = user === 'admin' ? DEMO_ADMIN_TOTP_KEY : DEMO_LOGISTICS_TOTP_KEY;
  const verified = await client.auth.mfa.challengeAndVerify({
    factorId,
    code: await unusedCode(key),
  });
  if (verified.error) throw new Error(`Second factor failed: ${verified.error.message}`);
  return client;
}

let desk: Promise<Client> | undefined;
let insuranceDesk: Promise<Client> | undefined;

/**
 * The staff that quotes and negotiates the clients' loads, one per run (each
 * sign-in spends a code). The admin, who can do what Logística does, so the
 * specs of Logística keep its codes.
 */
export function deskClient(): Promise<Client> {
  desk ??= signInAsStaff('admin');
  return desk;
}

function check<T>({ data, error }: { data: T; error: { message: string } | null }): NonNullable<T> {
  if (error) throw new Error(error.message);
  if (data === null || data === undefined) throw new Error('empty response');
  return data;
}

/**
 * Recommendations of one unit, as the carrier's home screen asks for them:
 * the Edge Function `recommendations` (B08) and, when it is not served, the
 * same candidates scored with the shared pure code (apps/mobile loads-api).
 */
export async function recommendationsFor(
  carrier: Client,
  vehicleId: string,
): Promise<{ source: 'edge-function' | 'local-scoring'; recommendations: Recommendation[] }> {
  const { data, error } = await carrier.functions.invoke<{ recommendations: Recommendation[] }>(
    'recommendations',
    { body: { vehicleId, limit: DEFAULT_TOP_N } },
  );
  if (!error && data && Array.isArray(data.recommendations)) {
    return { source: 'edge-function', recommendations: data.recommendations };
  }
  const rows = check(
    await carrier.rpc('match_candidates', { p_vehicle_id: vehicleId, p_limit: 200 }),
  );
  const scored = await recommend(rows.map(candidateFromRow), { topN: DEFAULT_TOP_N });
  return {
    source: 'local-scoring',
    recommendations: scored.map((m) => toRecommendation(m, matchExplanation(m.breakdown))),
  };
}

/**
 * Carrier: first offer on a load (make_offer). Returns the offer id. A load the
 * client corrected (N10) also asks for `publishedAt`, the version that was read.
 */
export async function makeOffer(
  carrier: Client,
  input: {
    loadId: string;
    amountCents: number;
    /** Without it the carrier must run a single business unit. */
    vehicleId?: string;
    conditions?: string;
    publishedAt?: string;
  },
): Promise<string> {
  return check(
    await carrier.rpc('make_offer', {
      p_load_id: input.loadId,
      p_amount_cents: input.amountCents,
      ...(input.vehicleId ? { p_vehicle_id: input.vehicleId } : {}),
      ...(input.conditions ? { p_conditions: input.conditions } : {}),
      ...(input.publishedAt ? { p_published_at: input.publishedAt } : {}),
    }),
  );
}

/** The pending offer of the other party on a load, as the carrier sees it. */
export async function pendingShipperOffer(carrier: Client, loadId: string): Promise<string> {
  const offer = check(
    await carrier
      .from('offers')
      .select('id')
      .eq('load_id', loadId)
      .eq('side', 'shipper')
      .eq('status', 'pending')
      .maybeSingle(),
  );
  return offer.id;
}

/** The carrier's pending offer on a load, as the shipper sees it (null when none). */
export async function pendingCarrierOffer(shipper: Client, loadId: string): Promise<string | null> {
  const { data, error } = await shipper
    .from('offers')
    .select('id')
    .eq('load_id', loadId)
    .eq('side', 'carrier')
    .eq('status', 'pending')
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) throw new Error(error.message);
  return data?.id ?? null;
}

/**
 * Accepts a pending carrier offer (accept_offer contracts the load and creates
 * the trip): the client on a load of the seed published directly before N-D4,
 * Logística (`deskClient`) on every other.
 */
export async function acceptOffer(client: Client, offerId: string): Promise<void> {
  const { error } = await client.rpc('accept_offer', { p_offer_id: offerId });
  if (error) throw new Error(error.message);
}

/** Carrier: answers the shipper's counteroffer with a new amount. */
export async function counterOffer(
  carrier: Client,
  offerId: string,
  amountCents: number,
): Promise<string> {
  return check(
    await carrier.rpc('counter_offer', { p_offer_id: offerId, p_amount_cents: amountCents }),
  );
}

export interface TripRow {
  id: string;
  status: Database['public']['Enums']['trip_status'];
  created_at: string;
  estimated_unload_end_at: string | null;
  delivered_at: string | null;
}

/** A trip visible to the client (RLS), by id or by its load. */
export async function findTrip(
  client: Client,
  by: { tripId: string } | { loadId: string },
): Promise<TripRow> {
  const query = client
    .from('trips')
    .select('id, status, created_at, estimated_unload_end_at, delivered_at');
  const filtered = 'tripId' in by ? query.eq('id', by.tripId) : query.eq('load_id', by.loadId);
  return check(await filtered.maybeSingle());
}

/** Carrier: assigns unit and operator to a contracted trip (assign_trip). */
export async function assignTrip(
  carrier: Client,
  input: { tripId: string; vehicleId: string; operatorId: string },
): Promise<void> {
  const { error } = await carrier.rpc('assign_trip', {
    p_trip_id: input.tripId,
    p_vehicle_id: input.vehicleId,
    p_operator_id: input.operatorId,
  });
  if (error) throw new Error(error.message);
}

/**
 * Logística checks the policy of a trip and confirms that it covers it (N2),
 * which the departure of the trip of a brokered load waits for.
 */
export async function confirmTripCoverage(tripId: string): Promise<void> {
  // The admin does not confirm it: it is the principal's (or trips.coverage).
  insuranceDesk ??= signInAsStaff('logistica');
  const desk = await insuranceDesk;
  const coverage = check(
    await desk.rpc('logistics_trip_coverage', { p_trip_id: tripId }).maybeSingle(),
  );
  const { error } = await desk.rpc('confirm_trip_coverage', {
    p_trip_id: tripId,
    p_document_id: coverage?.document_id ?? '',
  });
  if (error) throw new Error(error.message);
}

/** Operator: records a status event with time and place (record_trip_event). */
export async function recordTripEvent(
  operator: Client,
  input: {
    tripId: string;
    event: TripEventType;
    at: { lat: number; lng: number };
    receivedBy?: string;
  },
): Promise<void> {
  if (input.event === 'departed') {
    // D31-E1: the operator confirms the assigned route before leaving, as the
    // app does. A trip without a corridor and without its road has none to confirm.
    const { error: routeError } = await operator.rpc('acknowledge_trip_route', {
      p_trip_id: input.tripId,
    });
    if (routeError && !routeError.message.includes('the trip has no assigned route')) {
      throw new Error(routeError.message);
    }
  }
  const { error } = await operator.rpc('record_trip_event', {
    p_trip_id: input.tripId,
    p_event_type: input.event,
    p_occurred_at: new Date().toISOString(),
    p_latitude: input.at.lat,
    p_longitude: input.at.lng,
    p_client_event_id: randomUUID(),
    ...(input.receivedBy ? { p_received_by_name: input.receivedBy } : {}),
    // The start of the unloading always comes with when it should end (B08).
    ...(input.event === 'unloading_started'
      ? { p_estimated_unload_end_at: new Date(Date.now() + 2 * 3_600_000).toISOString() }
      : {}),
  });
  if (error) throw new Error(error.message);
}

/** Smallest valid JPEG (1×1 px): the content of the test evidence photos. */
const PIXEL_JPEG = Buffer.from(
  '/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/wAALCAABAAEBAREA/8QAFAABAAAAAAAAAAAAAAAAAAAACf/EABQQAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQEAAD8AKp//2Q==',
  'base64',
);

/**
 * Operator: uploads one evidence photo to the private `evidence` bucket and
 * registers it (add_trip_evidence), as the evidence queue of the app does (B23).
 */
export async function addEvidencePhoto(
  operator: Client,
  input: { tripId: string; stage: 'pickup' | 'delivery'; at: { lat: number; lng: number } },
): Promise<void> {
  const path = evidenceStoragePath({
    tripId: input.tripId,
    stage: input.stage,
    fileId: randomUUID(),
  });
  // A different byte per photo, so each one has its own hash.
  const bytes = Buffer.concat([PIXEL_JPEG, Buffer.from(randomUUID())]);
  const uploaded = await operator.storage
    .from('evidence')
    .upload(path, bytes, { contentType: 'image/jpeg', upsert: false });
  if (uploaded.error) throw new Error(uploaded.error.message);
  const { error } = await operator.rpc('add_trip_evidence', {
    p_trip_id: input.tripId,
    p_stage: input.stage,
    p_storage_path: path,
    p_sha256: createHash('sha256').update(bytes).digest('hex'),
    p_captured_at: new Date().toISOString(),
    p_latitude: input.at.lat,
    p_longitude: input.at.lng,
  });
  if (error) throw new Error(error.message);
}

/** Minimum photos of a stage (trip_evidence_requirements, configurable by the admin). */
export async function minimumPhotos(client: Client, stage: 'pickup' | 'delivery'): Promise<number> {
  const row = check(
    await client
      .from('trip_evidence_requirements')
      .select('min_photos')
      .eq('stage', stage)
      .maybeSingle(),
  );
  return row.min_photos;
}

/** What the carriers read as the price of a load of `loadWithCarriers`, and its client's. */
const CARRIER_PRICE_CENTS = 2_500_000;
const CLIENT_PRICE_CENTS = 4_500_000;

/**
 * A load of the client that the carriers can already offer on, the only way
 * there is (N-D4): the client sends it to Logística (request_brokered_load),
 * the staff quotes it and the client approves. From Monterrey to Guadalajara
 * with the given unit type, its pickup window opening in a day. Returns the
 * load id. Its offers are answered by the staff (`deskClient`). `truck` is what
 * the form asks of the unit since N2; without it the load asks nothing (N3).
 */
export async function loadWithCarriers(
  shipper: Client,
  input: {
    unitType: Database['public']['Enums']['unit_type'];
    weightKg: number;
    truck?: {
      truckType: Database['public']['Enums']['truck_type'];
      bodyType: Database['public']['Enums']['unit_type'];
      bodyLengthFt: number;
      doubleTrailer: boolean;
    };
  },
): Promise<string> {
  const at = (hours: number) => new Date(Date.now() + hours * 3_600_000).toISOString();
  const loadId = check(
    await shipper.rpc('request_brokered_load', {
      p_load: {
        origin: {
          address: 'Av. Constitución 100',
          city: 'Monterrey',
          state: 'Nuevo León',
          lat: 25.6866,
          lng: -100.3161,
        },
        destination: {
          address: 'Av. Vallarta 200',
          city: 'Guadalajara',
          state: 'Jalisco',
          lat: 20.6597,
          lng: -103.3496,
        },
        pickupWindow: { start: at(24), end: at(28) },
        deliveryWindow: { start: at(48), end: at(54) },
        cargoType: 'palletized',
        description: 'Tarimas de prueba (E2E)',
        weightKg: input.weightKg,
        unitType: input.unitType,
        specialRequirements: [],
        proposedPriceCents: CARRIER_PRICE_CENTS,
        ...input.truck,
      },
    }),
  );
  const quoted = await (
    await deskClient()
  ).rpc('admin_quote_brokered_load', {
    p_load_id: loadId,
    p_client_price_cents: CLIENT_PRICE_CENTS,
    p_carrier_price_cents: CARRIER_PRICE_CENTS,
  });
  if (quoted.error) throw new Error(quoted.error.message);
  const approved = await shipper.rpc('approve_brokered_quote', {
    p_load_id: loadId,
    p_client_price_cents: CLIENT_PRICE_CENTS,
  });
  if (approved.error) throw new Error(approved.error.message);
  return loadId;
}
