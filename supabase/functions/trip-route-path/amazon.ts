// Amazon Location Routes v2 (CalculateRoutes) as a truck, for
// `trip-route-path` (AWS2, D60; docs/plan-aws.md §8).
//
// Asked first when MAPS_PROVIDER=aws; HERE, Google and the approximate trace
// stay as the fallback. The request mirrors HERE's (./here.ts): the truck's
// dimensions, weight, axles and hazardous load from the profile of W5
// (packages/shared/src/roads/truck.ts), the corridor's points passed through
// and the tolls in MXN.
//
// Amazon Location takes the API key in the URL, so nothing here logs a URL
// nor an error of `fetch` (its message may quote the URL): only statuses,
// the name of the error and Amazon's own notice codes.
//
// Amazon Location returns the tolls of the Monterrey–Guadalajara corridor in
// MXN (real requests of 2026-12-15). When it gives none the trace is still a truck's, without a figure, and the
// screens show the catalog's tolls.
import type { Logger } from '../../../packages/shared/src/observability/logger.ts';
import {
  decodeFlexiblePolyline,
  simplifyPath,
} from '../../../packages/shared/src/roads/flexible-polyline.ts';
import { encodePolyline, parseDistanceM } from '../../../packages/shared/src/roads/route-path.ts';
import type { TruckProfile } from '../../../packages/shared/src/roads/truck.ts';
import { amazonRoutesUrl } from '../../../packages/shared/src/maps/provider.ts';

type FetchLike = (input: string, init: RequestInit) => Promise<Response>;

interface Point {
  lat: number;
  lng: number;
}

export interface AmazonRoute {
  /** Google's encoded polyline, precision 5. */
  polyline: string;
  /** Tolls for the truck in cents of MXN; null when Amazon Location gave none. */
  tollsCents: number | null;
  /** Metres of the whole route; null when Amazon Location gave none. */
  distanceM: number | null;
}

/** CalculateRoutes takes at most 23 waypoints between the origin and the destination. */
export const AMAZON_MAX_WAYPOINTS = 23;
const AMAZON_TIMEOUT_MS = 8000;
/** As HERE's snap radius (./here.ts): a city centre may be closed to trucks. */
const WAYPOINT_MATCH_RADIUS_M = 2000;
/** The load says only that it is hazardous, not its class: every one is declared. */
const HAZARDOUS_CARGOS = [
  'Combustible',
  'Corrosive',
  'Explosive',
  'Flammable',
  'Gas',
  'HarmfulToWater',
  'Organic',
  'Other',
  'Poison',
  'PoisonousInhalation',
  'Radioactive',
];

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);
const position = (p: Point) => [Number(p.lng.toFixed(5)), Number(p.lat.toFixed(5))];

/** The body of CalculateRoutes for a truck through the points. */
export function amazonRoutesRequest(
  origin: Point,
  destination: Point,
  vias: readonly Point[],
  truck: TruckProfile,
): Record<string, unknown> {
  return {
    Origin: position(origin),
    Destination: position(destination),
    Waypoints: vias.slice(0, AMAZON_MAX_WAYPOINTS).map((via) => ({
      Position: position(via),
      PassThrough: true,
      // Amazon answers 400 to a radius without its strategy; this is the one
      // that takes more than 200 m, and the closest to HERE's snapRadius.
      Matching: { Radius: WAYPOINT_MATCH_RADIUS_M, Strategy: 'MatchMostSignificantRoad' },
    })),
    TravelMode: 'Truck',
    TravelModeOptions: {
      Truck: {
        TruckType: truck.type === 'tractor' ? 'Tractor' : 'StraightTruck',
        AxleCount: truck.axles,
        GrossWeight: truck.grossWeightKg,
        WeightPerAxle: truck.weightPerAxleKg,
        Height: truck.heightCm,
        Width: truck.widthCm,
        Length: truck.lengthCm,
        ...(truck.trailers > 0 ? { Trailer: { TrailerCount: truck.trailers } } : {}),
        ...(truck.hazmat ? { HazardousCargos: HAZARDOUS_CARGOS, TunnelRestrictionCode: 'B' } : {}),
      },
    },
    // The trace is kept for the whole trip (and cached): no hour nor traffic of its own.
    Traffic: { Usage: 'IgnoreTrafficData' },
    LegGeometryFormat: 'FlexiblePolyline',
    LegAdditionalFeatures: ['Summary', 'Tolls'],
    Tolls: { Currency: 'MXN' },
  };
}

/** Cents of a toll price summary in MXN (its maximum when it is a range), or null. */
function mxnCents(price: unknown): number | null {
  if (!isObject(price) || price.Currency !== 'MXN') return null;
  const range = isObject(price.RangeValue) ? price.RangeValue : null;
  const amount = price.Range === true && range ? range.Max : price.Value;
  return typeof amount === 'number' && Number.isFinite(amount) && amount >= 0
    ? Math.round(amount * 100)
    : null;
}

const noticesOf = (value: unknown) =>
  (isObject(value) ? list(value.Notices) : []).filter(isObject).map((n) => ({
    code: typeof n.Code === 'string' ? n.Code.slice(0, 80) : 'unknown',
    high: n.Impact === 'High',
  }));

/** Notices that leave the tolls without a figure (TollsDataUnavailable…): they say nothing of the road. */
const isTollNotice = (code: string) => /^tolls/iu.test(code);

/**
 * The route of an Amazon Location answer, or why it is not one. A notice of
 * high impact (a road closed to this truck, a restriction it breaks) means
 * it is not a truck's route: it is refused whole and the next provider is
 * asked, as with HERE's critical notices.
 */
export function parseAmazonRoute(body: unknown): AmazonRoute | { refused: string } {
  const route = isObject(body) ? list(body.Routes)[0] : undefined;
  const legs = isObject(route) ? list(route.Legs).filter(isObject) : [];
  if (legs.length === 0) return { refused: noticesOf(body)[0]?.code ?? 'no_route' };

  const notices = [body, ...legs.map((leg) => leg.VehicleLegDetails)].flatMap(noticesOf);
  const high = notices.find((n) => n.high && !isTollNotice(n.code));
  if (high) return { refused: high.code };

  const points: Point[] = [];
  for (const leg of legs) {
    const geometry = isObject(leg.Geometry) ? leg.Geometry : null;
    const line =
      typeof geometry?.Polyline === 'string' ? decodeFlexiblePolyline(geometry.Polyline) : null;
    if (!line) return { refused: 'malformed_polyline' };
    // A leg starts where the one before it ends.
    points.push(...(points.length > 0 ? line.slice(1) : line));
  }
  const simplified = simplifyPath(points);
  if (simplified.length < 2) return { refused: 'malformed_polyline' };

  const summary = isObject(route) && isObject(route.Summary) ? route.Summary : null;
  // The total of the route; without one, legs that say they have no tolls cost nothing.
  let tollsCents: number | null = null;
  if (!notices.some((n) => isTollNotice(n.code))) {
    const tolls = summary && isObject(summary.Tolls) ? summary.Tolls : null;
    if (tolls && 'Total' in tolls) {
      tollsCents = mxnCents(tolls.Total);
    } else {
      const free = legs.every((leg) => {
        const details = isObject(leg.VehicleLegDetails) ? leg.VehicleLegDetails : null;
        return Array.isArray(details?.Tolls) && details.Tolls.length === 0;
      });
      tollsCents = free ? 0 : null;
    }
  }
  return {
    polyline: encodePolyline(simplified),
    tollsCents,
    distanceM: parseDistanceM(summary?.Distance),
  };
}

/** The road for the truck through the points, or null when Amazon Location has none or fails. */
export async function fetchAmazonRoute(
  points: { origin: Point; destination: Point; vias: readonly Point[] },
  truck: TruckProfile,
  options: { apiKey: string; region: string; fetch: FetchLike; log: Logger },
): Promise<AmazonRoute | null> {
  const { origin, destination, vias } = points;
  try {
    const url = `${amazonRoutesUrl(options.region)}?${new URLSearchParams({ key: options.apiKey })}`;
    const response = await options.fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(amazonRoutesRequest(origin, destination, vias, truck)),
      signal: AbortSignal.timeout(AMAZON_TIMEOUT_MS),
    });
    if (!response.ok) {
      options.log.warn('amazon location request failed', { status: response.status });
      return null;
    }
    const route = parseAmazonRoute(await response.json().catch(() => null));
    if ('refused' in route) {
      options.log.warn('amazon location has no route for the truck', { reason: route.refused });
      return null;
    }
    return route;
  } catch (error) {
    // Never the error itself: its message may carry the URL, and the URL the key.
    options.log.warn('amazon location request failed', {
      reason: error instanceof Error ? error.name : 'unknown',
    });
    return null;
  }
}
