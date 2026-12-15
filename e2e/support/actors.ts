import { createHash, randomUUID } from 'node:crypto';

import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import {
  candidateFromRow,
  DEFAULT_TOP_N,
  DIRECT_PUBLISHING_SETTING,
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

/** The admin's client of directPublishing, one per run (each sign-in spends a code). */
let settingsAdmin: Promise<Client> | undefined;

/**
 * Opens or closes direct publishing (W2, D39-E1). It is off by default: every
 * load of a client goes to Logística. The specs about a load the client
 * publishes itself open it, and close it when they are done (one worker, so
 * no other spec runs meanwhile).
 */
export async function directPublishing(open: boolean): Promise<void> {
  settingsAdmin ??= signInAsStaff('admin');
  const { error } = await (
    await settingsAdmin
  ).rpc('admin_set_platform_setting', { p_key: DIRECT_PUBLISHING_SETTING, p_value: open });
  if (error) throw new Error(error.message);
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

/** Carrier: first offer on a load (make_offer). Returns the offer id. */
export async function makeOffer(
  carrier: Client,
  input: { loadId: string; amountCents: number; vehicleId: string; conditions?: string },
): Promise<string> {
  return check(
    await carrier.rpc('make_offer', {
      p_load_id: input.loadId,
      p_amount_cents: input.amountCents,
      p_vehicle_id: input.vehicleId,
      ...(input.conditions ? { p_conditions: input.conditions } : {}),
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

/** Shipper: accepts a pending carrier offer (accept_offer contracts the load and creates the trip). */
export async function acceptOffer(shipper: Client, offerId: string): Promise<void> {
  const { error } = await shipper.rpc('accept_offer', { p_offer_id: offerId });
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

/**
 * Shipper: creates and publishes a load (create_load, publish_load) from
 * Monterrey to Guadalajara with the given unit type, its pickup window
 * opening in a day. Returns the load id. Direct publishing is open only for
 * the call.
 */
export async function publishLoad(
  shipper: Client,
  input: { unitType: Database['public']['Enums']['unit_type']; weightKg: number },
): Promise<string> {
  const at = (hours: number) => new Date(Date.now() + hours * 3_600_000).toISOString();
  const loadId = check(
    await shipper.rpc('create_load', {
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
        proposedPriceCents: 2_500_000,
      },
    }),
  );
  await directPublishing(true);
  const { error } = await shipper.rpc('publish_load', { p_load_id: loadId });
  await directPublishing(false);
  if (error) throw new Error(error.message);
  return loadId;
}
