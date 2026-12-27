// Edge Function `trip-route-path` (T5, D31-E2; W5, D31-E3): draws the
// assigned route of a trip by road, for its truck, from the server, and
// stores it.
//
//   POST { tripId } with the user's JWT → { source: 'road' | 'approximate' | 'unchanged' }
//   POST { loadId } with the user's JWT → { source: 'road', provider, polyline,
//     distanceM, tollsCents, at } | { source: 'unavailable' } (X13, below)
//
// 1. The user comes from the JWT (../_shared/caller.ts), never from the body.
// 2. Rate limit: 20 calls a minute per user (consume_rate_limit).
// 3. request_trip_route_path, with the user's JWT, decides: only who reads
//    the trip's route (its Gerente, a Coordinador of its unit, its operator,
//    an admin) gets an answer (a 404 for anyone else, the same as an unknown
//    trip); nothing to do when the trace is already HERE's or was asked for
//    just now; otherwise the points the road must go through, the trip's
//    truck and who drew the trace it has.
// 4. With MAPS_PROVIDER=aws (AWS2), Amazon Location Routes v2 as a truck
//    first (./amazon.ts, the same profile and tolls). Then HERE Routing as a
//    truck (./here.ts: dimensions, weight and axles, with the tolls for
//    them); if it has no key, no route or fails, Google Routes (Compute
//    Routes, essentials: a car, no traffic), unless the trace is already
//    Google's. All with the corridor's points as pass-through ones. Without
//    MAPS_PROVIDER (production until the cutover) Amazon is never asked.
// 5. store_trip_route_path_service (service role) keeps the polyline, who
//    drew it, the tolls and, for a route without a corridor (X8), the
//    kilometres, only if the route was not assigned again
//    meanwhile.
//
// Answers are cached for 30 days (route_path_cache, keyed by routePathKey:
// the provider, the truck's profile and the points), so trips of the same
// kind of truck over the same road do not pay for the same trace twice, and
// a car's route is never served as a truck's, nor one provider's as
// another's.
//
// Without AWS_LOCATION_API_KEY (or MAPS_PROVIDER=aws), HERE_API_KEY nor
// GOOGLE_ROUTES_API_KEY, or when all fail, the trip
// keeps its approximate trace (the ends of the segments joined) and the
// answer says so: the screens and the detection work with it. The keys never
// leave the server, and neither they, the points nor the polyline reach the
// logs.
import {
  awsLocationRegion,
  parseMapsProvider,
} from '../../../packages/shared/src/maps/provider.ts';
import { createLogger, type Logger } from '../../../packages/shared/src/observability/logger.ts';
import {
  decodePolyline,
  isTruckPathProvider,
  parseDistanceM,
  type RoutePathProvider,
} from '../../../packages/shared/src/roads/route-path.ts';
import { haversineKm } from '../../../packages/shared/src/geo.ts';
import { truckProfile, truckProfileKey } from '../../../packages/shared/src/roads/truck.ts';
import { callerIdOf, type VerifyCaller } from '../_shared/caller.ts';
import { AMAZON_MAX_WAYPOINTS, fetchAmazonRoute } from './amazon.ts';
import { fetchHereRoute, parseTripTruck } from './here.ts';

type FetchLike = (input: string, init: RequestInit) => Promise<Response>;

// A load that has no trip yet (X13, D31-E5) has nothing to store: its road is
// answered. request_load_route_path, with the user's JWT, refuses whoever
// cannot read the load (404); load_route_points_service (service role) gives
// the points and the truck the load asks for; then the same providers, in the
// same order and with the same cache, so a load opened again costs nothing.

export interface Dependencies {
  env: (name: string) => string | undefined;
  fetch: FetchLike;
  log?: Logger;
  /** The Cognito session check (AWS21): only the Lambda runtime passes it, on AWS. */
  verifyCaller?: VerifyCaller;
}

export const GOOGLE_ROUTES_URL = 'https://routes.googleapis.com/directions/v2:computeRoutes';
/** Compute Routes takes at most 25 intermediates. */
export const MAX_INTERMEDIATES = 25;
const ROUTES_TIMEOUT_MS = 8000;

export const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers':
    'authorization, x-client-info, apikey, content-type, x-request-id',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Expose-Headers': 'x-request-id',
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;

interface Point {
  lat: number;
  lng: number;
}

function json(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      ...CORS_HEADERS,
      ...headers,
      'Content-Type': 'application/json',
      'Cache-Control': 'no-store',
    },
  });
}

/** PostgREST headers for a key: new secret keys go only in `apikey`. */
function serviceHeaders(key: string): Record<string, string> {
  return key.startsWith('sb_')
    ? { apikey: key, 'Content-Type': 'application/json' }
    : { apikey: key, Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' };
}

/** What the road is asked for: a trip, or a load before it has one. */
type Subject = { kind: 'trip' | 'load'; id: string };

function parseSubject(body: unknown): Subject | null {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) return null;
  const { tripId, loadId } = body as Record<string, unknown>;
  // One or the other, never both.
  if ((tripId === undefined) === (loadId === undefined)) return null;
  const id = tripId ?? loadId;
  if (typeof id !== 'string' || !UUID.test(id)) return null;
  return { kind: tripId === undefined ? 'load' : 'trip', id: id.toLowerCase() };
}

const isPoint = (value: unknown): value is Point => {
  if (typeof value !== 'object' || value === null) return false;
  const { lat, lng } = value as Record<string, unknown>;
  return (
    typeof lat === 'number' &&
    typeof lng === 'number' &&
    Math.abs(lat) <= 90 &&
    Math.abs(lng) <= 180
  );
};

/**
 * The points between the ends, thinned evenly to what Routes takes (the
 * first and the last of them are kept).
 */
export function intermediates(points: readonly Point[], max = MAX_INTERMEDIATES): Point[] {
  const inner = points.slice(1, -1);
  if (inner.length <= max) return inner;
  return Array.from({ length: max }, (_, i) =>
    Math.round((i * (inner.length - 1)) / (max - 1)),
  ).flatMap((index) => inner.slice(index, index + 1));
}

/** The road through the points, or null when Routes has none or fails. */
export async function fetchGoogleRoute(
  points: readonly Point[],
  options: { apiKey: string; fetch: FetchLike; log: Logger },
): Promise<Pick<Trace, 'polyline' | 'distanceM'> | null> {
  const origin = points[0];
  const destination = points.at(-1);
  if (!origin || !destination || points.length < 2) return null;
  const waypoint = (p: Point, via = false) => ({
    location: { latLng: { latitude: p.lat, longitude: p.lng } },
    ...(via ? { via: true } : {}),
  });
  const response = await options.fetch(GOOGLE_ROUTES_URL, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Goog-Api-Key': options.apiKey,
      'X-Goog-FieldMask': 'routes.polyline.encodedPolyline,routes.distanceMeters',
    },
    body: JSON.stringify({
      origin: waypoint(origin),
      destination: waypoint(destination),
      intermediates: intermediates(points).map((p) => waypoint(p, true)),
      travelMode: 'DRIVE',
      routingPreference: 'TRAFFIC_UNAWARE',
      polylineQuality: 'OVERVIEW',
      polylineEncoding: 'ENCODED_POLYLINE',
      regionCode: 'MX',
    }),
    signal: AbortSignal.timeout(ROUTES_TIMEOUT_MS),
  });
  if (!response.ok) {
    options.log.warn('routes request failed', { status: response.status });
    return null;
  }
  const body = (await response.json().catch(() => null)) as {
    routes?: { polyline?: { encodedPolyline?: unknown }; distanceMeters?: unknown }[];
  } | null;
  const route = body?.routes?.[0];
  const encoded = route?.polyline?.encodedPolyline;
  if (typeof encoded !== 'string') return null;
  const decoded = decodePolyline(encoded);
  if (!decoded || decoded.length < 2) return null;
  return { polyline: encoded, distanceM: parseDistanceM(route?.distanceMeters) };
}

/**
 * Cache key of a road trace: SHA-256 (hex) of who draws it (`google`, or
 * `aws` or `here` with the profile of the truck, weight included) and its points
 * rounded to 3 decimals (about 100 m), so the same corridor between the same
 * places hits, and only for the same provider and truck.
 */
export async function routePathKey(drawnBy: string, points: readonly Point[]): Promise<string> {
  const at = points.map((p) => `${p.lat.toFixed(3)},${p.lng.toFixed(3)}`).join(';');
  const text = `${drawnBy}|${at}`;
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
}

/** A road trace and who drew it. */
interface Trace {
  provider: RoutePathProvider;
  /** Google's encoded polyline, precision 5. */
  polyline: string;
  /** A truck provider's tolls (Amazon Location or HERE), in cents of MXN; null when there is no figure. */
  tollsCents: number | null;
  /** Metres by road; null when the provider gave none, or the trace was cached before X8. */
  distanceM: number | null;
  /** When the provider answered it. */
  at: string;
}

/** A trace of the cache, only if the same provider drew it. */
function cachedTrace(value: unknown, provider: Trace['provider']): Trace | null {
  if (typeof value !== 'object' || value === null) return null;
  const {
    polyline,
    provider: drawnBy,
    tollsCents,
    distanceM,
    fetchedAt,
  } = value as Record<string, unknown>;
  if (typeof polyline !== 'string' || typeof fetchedAt !== 'string' || drawnBy !== provider) {
    return null;
  }
  const tolls = isTruckPathProvider(provider) && typeof tollsCents === 'number' ? tollsCents : null;
  return {
    provider,
    polyline,
    tollsCents: tolls,
    distanceM: parseDistanceM(distanceM),
    at: fetchedAt,
  };
}

/** A PostgREST RPC with the user's JWT. */
function userRpc(
  supabaseUrl: string,
  anonKey: string,
  authorization: string,
  fetch: FetchLike,
  name: string,
  args: Record<string, unknown>,
) {
  return fetch(`${supabaseUrl}/rest/v1/rpc/${name}`, {
    method: 'POST',
    headers: { apikey: anonKey, Authorization: authorization, 'Content-Type': 'application/json' },
    body: JSON.stringify(args),
  });
}

type ServiceRpc = (name: string, args: Record<string, unknown>) => Promise<Response>;

interface DrawContext {
  service: ServiceRpc;
  deps: Dependencies;
  log: Logger;
}

/**
 * The providers to ask for the road through the points, in order: each one
 * answers its trace (from the cache when it is there) or null.
 */
function roadDrawers(
  points: readonly Point[],
  tripTruck: unknown,
  { service, deps, log, google }: DrawContext & { google: boolean },
): (() => Promise<Trace | null>)[] {
  // Returns null when the provider has no trace to give.
  const traced = async (
    provider: Trace['provider'],
    drawnBy: string,
    draw: () => Promise<Pick<Trace, 'polyline' | 'tollsCents' | 'distanceM'> | null>,
  ): Promise<Trace | null> => {
    const key = await routePathKey(drawnBy, points);
    // A cache that fails (an error answer or no connection) costs a call
    // to the provider, nothing else.
    try {
      const cached = await service('get_route_path_service', { p_key: key });
      if (cached.ok) {
        const trace = cachedTrace(await cached.json().catch(() => null), provider);
        if (trace) return trace;
      } else {
        log.warn('route path cache read failed', { status: cached.status });
      }
    } catch (error) {
      log.warn('route path cache read failed', { error });
    }
    const drawn = await draw();
    if (!drawn) return null;
    // Never in the way of storing the trip's trace.
    try {
      const put = await service('put_route_path_service', {
        p_key: key,
        p_polyline: drawn.polyline,
        p_provider: provider,
        p_tolls_cents: drawn.tollsCents,
        p_distance_m: drawn.distanceM,
      });
      if (!put.ok) log.warn('route path cache write failed', { status: put.status });
    } catch (error) {
      log.warn('route path cache write failed', { error });
    }
    return { ...drawn, provider, at: new Date().toISOString() };
  };

  const origin = points[0];
  const destination = points.at(-1);
  const truck = parseTripTruck(tripTruck);
  const drawers: (() => Promise<Trace | null>)[] = [];
  if (truck && origin && destination) {
    const profile = truckProfile(truck);
    // Amazon Location only when the environment chose it (AWS2); first, then HERE.
    if (parseMapsProvider(deps.env('MAPS_PROVIDER')) === 'aws') {
      const awsKey = deps.env('AWS_LOCATION_API_KEY');
      const region = awsLocationRegion(deps.env('AWS_LOCATION_REGION'));
      drawers.push(() =>
        traced('aws', `aws:${truckProfileKey(profile)}`, async () =>
          awsKey
            ? fetchAmazonRoute(
                { origin, destination, vias: intermediates(points, AMAZON_MAX_WAYPOINTS) },
                profile,
                { apiKey: awsKey, region, fetch: deps.fetch, log },
              )
            : null,
        ),
      );
    }
    const apiKey = deps.env('HERE_API_KEY');
    drawers.push(() =>
      traced('here', `here:${truckProfileKey(profile)}`, async () =>
        apiKey
          ? fetchHereRoute({ origin, destination, vias: intermediates(points) }, profile, {
              apiKey,
              fetch: deps.fetch,
              log,
            })
          : null,
      ),
    );
  }
  if (google) {
    const apiKey = deps.env('GOOGLE_ROUTES_API_KEY');
    drawers.push(() =>
      traced('google', 'google', async () => {
        if (!apiKey) return null;
        const route = await fetchGoogleRoute(points, {
          apiKey,
          fetch: deps.fetch,
          log,
        }).catch((error: unknown) => {
          log.warn('routes request failed', { error });
          return null;
        });
        return route ? { ...route, tollsCents: null } : null;
      }),
    );
  }
  return drawers;
}

/** How far from the load's own ends a road may start and end (as store_trip_route_path_service). */
const MAX_END_KM = 25;

/** The road of a load without a trip: answered, never stored with it. */
async function loadRoad(
  loadId: string,
  companyId: string | null,
  context: DrawContext,
): Promise<Response> {
  const { service, log } = context;
  const planned = await service('load_route_points_service', {
    p_load_id: loadId,
    p_carrier_company_id: companyId,
  });
  if (!planned.ok) {
    log.error('load_route_points_service failed', { status: planned.status });
    return json({ error: 'upstream_error' }, 502);
  }
  const rows = (await planned.json()) as unknown;
  const row = Array.isArray(rows) ? (rows[0] as Record<string, unknown> | undefined) : undefined;
  const points = Array.isArray(row?.points) ? row.points.filter(isPoint) : [];
  const origin = points[0];
  const destination = points.at(-1);
  if (!row || !origin || !destination || points.length < 2) return json({ source: 'unavailable' });

  for (const draw of roadDrawers(points, row.truck, { ...context, google: true })) {
    const trace = await draw();
    if (!trace) continue;
    const line = decodePolyline(trace.polyline) ?? [];
    const [start, end] = [line[0], line.at(-1)];
    if (
      !start ||
      !end ||
      haversineKm(start, origin) > MAX_END_KM ||
      haversineKm(end, destination) > MAX_END_KM
    ) {
      log.warn('a provider answered a trace that does not fit the route', {
        provider: trace.provider,
      });
      continue;
    }
    const { provider, polyline, distanceM, tollsCents, at } = trace;
    return json({ source: 'road', provider, polyline, distanceM, tollsCents, at });
  }
  return json({ source: 'unavailable' });
}

export async function handleTripRoutePath(request: Request, deps: Dependencies): Promise<Response> {
  const log = deps.log ?? createLogger({ service: 'trip-route-path' });
  if (request.method === 'OPTIONS')
    return new Response(null, { status: 204, headers: CORS_HEADERS });
  if (request.method !== 'POST') return json({ error: 'method_not_allowed' }, 405);

  const authorization = request.headers.get('Authorization');
  if (!authorization?.startsWith('Bearer ')) return json({ error: 'unauthorized' }, 401);

  const supabaseUrl = deps.env('SUPABASE_URL');
  const anonKey = deps.env('SUPABASE_ANON_KEY');
  const serviceKey = deps.env('SUPABASE_SERVICE_ROLE_KEY');
  if (!supabaseUrl || !anonKey || !serviceKey) return json({ error: 'not_configured' }, 500);

  let subject: Subject | null = null;
  try {
    subject = parseSubject(await request.json());
  } catch {
    // Invalid JSON: same answer as an invalid body.
  }
  if (!subject) return json({ error: 'invalid_request' }, 400);

  try {
    const userId = await callerIdOf(supabaseUrl, anonKey, authorization, deps);
    if (!userId) return json({ error: 'unauthorized' }, 401);

    const limited = await userRpc(
      supabaseUrl,
      anonKey,
      authorization,
      deps.fetch,
      'consume_rate_limit',
      {
        p_bucket: 'trip_route_path',
      },
    );
    if (!limited.ok) {
      const error = (await limited.json().catch(() => ({}))) as { code?: string };
      if (limited.status === 401 || error.code === '42501')
        return json({ error: 'unauthorized' }, 401);
      log.error('consume_rate_limit failed', { status: limited.status, code: error.code });
      return json({ error: 'upstream_error' }, 502);
    }
    const retryAfter: unknown = await limited.json();
    if (typeof retryAfter !== 'number' || !Number.isInteger(retryAfter) || retryAfter < 0) {
      throw new Error('malformed rate limit answer');
    }
    if (retryAfter > 0) {
      return json({ error: 'rate_limited' }, 429, { 'Retry-After': String(retryAfter) });
    }

    const service: ServiceRpc = (name, args) =>
      deps.fetch(`${supabaseUrl}/rest/v1/rpc/${name}`, {
        method: 'POST',
        headers: serviceHeaders(serviceKey),
        body: JSON.stringify(args),
      });

    if (subject.kind === 'load') {
      const allowed = await userRpc(
        supabaseUrl,
        anonKey,
        authorization,
        deps.fetch,
        'request_load_route_path',
        { p_load_id: subject.id },
      );
      if (!allowed.ok) {
        const error = (await allowed.json().catch(() => ({}))) as { code?: string };
        if (error.code === '42501') return json({ error: 'not_found' }, 404);
        log.error('request_load_route_path failed', { status: allowed.status, code: error.code });
        return json({ error: 'upstream_error' }, 502);
      }
      const companyId: unknown = await allowed.json();
      return await loadRoad(subject.id, typeof companyId === 'string' ? companyId : null, {
        service,
        deps,
        log,
      });
    }
    const tripId = subject.id;

    const requested = await userRpc(
      supabaseUrl,
      anonKey,
      authorization,
      deps.fetch,
      'request_trip_route_path',
      { p_trip_id: tripId },
    );
    if (!requested.ok) {
      const error = (await requested.json().catch(() => ({}))) as { code?: string };
      // Unknown trip or not the caller's: the same answer, nothing revealed.
      if (error.code === '42501') return json({ error: 'not_found' }, 404);
      log.error('request_trip_route_path failed', { status: requested.status, code: error.code });
      return json({ error: 'upstream_error' }, 502);
    }
    const rows = (await requested.json()) as unknown;
    const row = Array.isArray(rows) ? (rows[0] as Record<string, unknown> | undefined) : undefined;
    // Nothing to do: no route, already by road, cancelled, or asked for just now.
    if (!row) return json({ source: 'unchanged' });
    const assignedAt = row.assigned_at;
    const points = Array.isArray(row.points) ? row.points.filter(isPoint) : [];
    if (typeof assignedAt !== 'string' || points.length < 2) {
      log.error('request_trip_route_path returned an unexpected row');
      return json({ error: 'upstream_error' }, 502);
    }

    // A trace of Google is only asked for again in case a truck's replaces it.
    const hasGoogle = row.provider === 'google';
    const drawers = roadDrawers(points, row.truck, { service, deps, log, google: !hasGoogle });

    for (const draw of drawers) {
      const trace = await draw();
      if (!trace) continue;
      const forTruck = isTruckPathProvider(trace.provider);
      const stored = await service('store_trip_route_path_service', {
        p_trip_id: tripId,
        p_assigned_at: assignedAt,
        p_polyline: trace.polyline,
        p_provider: trace.provider,
        p_truck: forTruck ? row.truck : null,
        p_tolls_cents: trace.tollsCents,
        p_tolls_at: trace.tollsCents === null ? null : trace.at,
        p_distance_m: trace.distanceM,
      });
      if (stored.ok) {
        // False: the trip was assigned again meanwhile; the next screen asks again.
        return json({ source: (await stored.json()) === true ? 'road' : 'unchanged' });
      }
      const error = (await stored.json().catch(() => ({}))) as { code?: string };
      if (error.code !== '22023') {
        log.error('store_trip_route_path_service failed', {
          status: stored.status,
          code: error.code,
        });
        return json({ error: 'upstream_error' }, 502);
      }
      // A line that does not join the pickup and the delivery: the next provider.
      log.warn('a provider answered a trace that does not fit the route', {
        provider: trace.provider,
      });
    }
    return json({ source: hasGoogle ? 'unchanged' : 'approximate' });
  } catch (error) {
    log.error('trip-route-path failed', { error });
    return json({ error: 'upstream_error' }, 502);
  }
}
