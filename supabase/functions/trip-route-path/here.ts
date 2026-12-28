// HERE Routing v8 as a truck, for `trip-route-path` (W5, D31-E3).
//
// HERE takes its key only in the URL, so nothing here logs a URL nor an
// error of `fetch` (its message may quote the URL): only statuses, the name
// of the error and HERE's own notice codes.
import type { Logger } from '../../../packages/shared/src/observability/logger.ts';
import {
  decodeFlexiblePolyline,
  simplifyPath,
} from '../../../packages/shared/src/roads/flexible-polyline.ts';
import { encodePolyline, parseDistanceM } from '../../../packages/shared/src/roads/route-path.ts';
import {
  parseTruckConfiguration,
  parseTruckMeasures,
  type TripTruck,
  type TruckProfile,
} from '../../../packages/shared/src/roads/truck.ts';

type FetchLike = (input: string, init: RequestInit) => Promise<Response>;

interface Point {
  lat: number;
  lng: number;
}

export interface HereRoute {
  /** Google's encoded polyline, precision 5. */
  polyline: string;
  /** Tolls for the truck's axles in cents of MXN; null when HERE gave none. */
  tollsCents: number | null;
  /** Metres of the whole route; null when a section came without them. */
  distanceM: number | null;
}

export const HERE_ROUTES_URL = 'https://router.hereapi.com/v8/routes';
const HERE_TIMEOUT_MS = 8000;
/**
 * The points of the corridor are city coordinates, often in a centre closed
 * to trucks: HERE may take the main road within this many meters instead.
 */
const VIA_SNAP_RADIUS_M = 2000;
/** The load says only that it is hazardous, not its class: every one is declared. */
const HAZARDOUS_GOODS =
  'explosive,gas,flammable,combustible,organic,poison,radioactive,corrosive,poisonousInhalation,other';

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);

/** The truck request_trip_route_path answers, or null when it is not one. */
export function parseTripTruck(value: unknown): TripTruck | null {
  if (!isObject(value)) return null;
  const { kind, unitType, axles, cargoKg, hazmat } = value;
  if (typeof axles !== 'number' || !Number.isInteger(axles)) return null;
  return {
    kind: typeof kind === 'string' ? kind : null,
    unitType: typeof unitType === 'string' ? unitType : null,
    axles,
    cargoKg: typeof cargoKg === 'number' && cargoKg > 0 ? cargoKg : null,
    hazmat: hazmat === true,
    ...parseTruckConfiguration(value),
    ...parseTruckMeasures(value),
  };
}

/** The request for a truck through the points (the first and the last are its ends). */
export function hereRoutesUrl(
  origin: Point,
  destination: Point,
  vias: readonly Point[],
  truck: TruckProfile,
  apiKey: string,
): string {
  const at = (p: Point) => `${p.lat.toFixed(5)},${p.lng.toFixed(5)}`;
  const params = new URLSearchParams({
    transportMode: 'truck',
    origin: at(origin),
    destination: at(destination),
    return: 'polyline,summary,tolls',
    'tolls[summaries]': 'total',
    currency: 'MXN',
    // The trace is kept for the whole trip (and cached): no hour nor traffic of its own.
    departureTime: 'any',
    'vehicle[height]': String(truck.heightCm),
    'vehicle[width]': String(truck.widthCm),
    'vehicle[length]': String(truck.lengthCm),
    'vehicle[grossWeight]': String(truck.grossWeightKg),
    // The truck goes loaded: the signs of current weight count the same.
    'vehicle[currentWeight]': String(truck.grossWeightKg),
    'vehicle[weightPerAxle]': String(truck.weightPerAxleKg),
    'vehicle[axleCount]': String(truck.axles),
    'vehicle[trailerCount]': String(truck.trailers),
  });
  // A straight truck is HERE's default type.
  if (truck.type === 'tractor') params.set('vehicle[type]', 'tractor');
  if (truck.hazmat) {
    params.set('vehicle[shippedHazardousGoods]', HAZARDOUS_GOODS);
    // The strictest code of tunnels, for the same reason.
    params.set('vehicle[tunnelCategory]', 'B');
  }
  for (const via of vias) {
    params.append('via', `${at(via)};snapRadius=${VIA_SNAP_RADIUS_M}!passThrough=true`);
  }
  params.set('apiKey', apiKey);
  return `${HERE_ROUTES_URL}?${params.toString()}`;
}

/** Cents of a price in MXN ({ type: 'value', value } or { type: 'range', maximum }), or null. */
function mxnCents(price: unknown): number | null {
  if (!isObject(price) || price.currency !== 'MXN') return null;
  const amount = price.type === 'range' ? price.maximum : price.value;
  return typeof amount === 'number' && Number.isFinite(amount) && amount >= 0
    ? Math.round(amount * 100)
    : null;
}

const noticesOf = (value: unknown) =>
  (isObject(value) ? list(value.notices) : []).filter(isObject).map((n) => ({
    code: typeof n.code === 'string' ? n.code.slice(0, 80) : 'unknown',
    critical: n.severity === 'critical',
  }));

/**
 * Notices that leave the tolls without a figure to trust, for good or for a
 * while (tollsDataUnavailable, tollsDataTemporarilyUnavailable,
 * currencyUnsupported): they say nothing of the road.
 */
const isTollNotice = (code: string) => /^(?:tolls|currency)/iu.test(code);

/**
 * The route of a HERE answer, or why it is not one. A critical notice means
 * the route breaks something of the request (a road closed to this truck, a
 * low bridge): it is not a truck's route, so it is refused whole and the trip
 * gets another provider's trace, with its warning.
 */
export function parseHereRoute(body: unknown): HereRoute | { refused: string } {
  const route = isObject(body) ? list(body.routes)[0] : undefined;
  const sections = isObject(route) ? list(route.sections).filter(isObject) : [];
  if (sections.length === 0) {
    return { refused: noticesOf(body)[0]?.code ?? 'no_route' };
  }
  const notices = [route, ...sections].flatMap(noticesOf);
  const critical = notices.find((n) => n.critical && !isTollNotice(n.code));
  if (critical) return { refused: critical.code };

  const points: Point[] = [];
  let distanceM: number | null = 0;
  let tollsCents: number | null = notices.some((n) => isTollNotice(n.code)) ? null : 0;
  for (const section of sections) {
    const line =
      typeof section.polyline === 'string' ? decodeFlexiblePolyline(section.polyline) : null;
    if (!line) return { refused: 'malformed_polyline' };
    // A section starts where the one before it ends.
    points.push(...(points.length > 0 ? line.slice(1) : line));
    // Without a total, a section with tolls has no figure; one without tolls costs nothing.
    const length = parseDistanceM(isObject(section.summary) ? section.summary.length : null);
    distanceM = distanceM === null || length === null ? null : distanceM + length;
    const summary = isObject(section.summary) ? section.summary.tolls : undefined;
    const total = isObject(summary) ? summary.total : undefined;
    const cents =
      total === undefined ? (list(section.tolls).length === 0 ? 0 : null) : mxnCents(total);
    tollsCents = tollsCents === null || cents === null ? null : tollsCents + cents;
  }
  const simplified = simplifyPath(points);
  if (simplified.length < 2) return { refused: 'malformed_polyline' };
  return { polyline: encodePolyline(simplified), tollsCents, distanceM };
}

/** The road for the truck through the points, or null when HERE has none or fails. */
export async function fetchHereRoute(
  points: { origin: Point; destination: Point; vias: readonly Point[] },
  truck: TruckProfile,
  options: { apiKey: string; fetch: FetchLike; log: Logger },
): Promise<HereRoute | null> {
  const { origin, destination, vias } = points;
  try {
    const response = await options.fetch(
      hereRoutesUrl(origin, destination, vias, truck, options.apiKey),
      { method: 'GET', signal: AbortSignal.timeout(HERE_TIMEOUT_MS) },
    );
    if (!response.ok) {
      options.log.warn('here request failed', { status: response.status });
      return null;
    }
    const route = parseHereRoute(await response.json().catch(() => null));
    if ('refused' in route) {
      options.log.warn('here has no route for the truck', { reason: route.refused });
      return null;
    }
    return route;
  } catch (error) {
    // Never the error itself: its message may carry the URL, and the URL the key.
    options.log.warn('here request failed', {
      reason: error instanceof Error ? error.name : 'unknown',
    });
    return null;
  }
}
