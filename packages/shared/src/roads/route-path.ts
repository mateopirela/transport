// The trace of an assigned route and the alert when a truck leaves it (T5,
// D31-E2). Pure and free of Node and browser APIs: the web, the app and the
// Edge Function `trip-route-path` import it.
//
//   * The trace travels as Google's encoded polyline (precision 5), the same
//     format Google Routes answers and PostGIS reads
//     (ST_LineFromEncodedPolyline): `trip_routes.path_polyline`.
//   * The detection runs in Postgres (…_route_deviation.sql,
//     trip_route_watch_points); `routeDeviationStep` mirrors it, so its rule
//     is tested here and documented in one place.
import type { LatLng } from '../geo';

/**
 * How the trace was drawn: by road (Amazon Location, HERE or Google Routes)
 * or joining the ends of the segments.
 */
export type RoutePathSource = 'road' | 'approximate';

export const ROUTE_PATH_SOURCES = [
  'road',
  'approximate',
] as const satisfies readonly RoutePathSource[];

/**
 * Who drew a road trace (W5, D31-E3; AWS2): Amazon Location (`aws`) or HERE
 * for a truck, with its dimensions, weight and axles, or Google Routes, which
 * only knows cars.
 */
export type RoutePathProvider = 'aws' | 'here' | 'google';

/** The providers whose trace is drawn for the trip's truck, with its tolls. */
export type TruckRoutePathProvider = Exclude<RoutePathProvider, 'google'>;

export const TRUCK_ROUTE_PATH_PROVIDERS = [
  'aws',
  'here',
] as const satisfies readonly TruckRoutePathProvider[];

/** Whether a provider draws for the truck (Amazon Location or HERE). */
export function isTruckPathProvider(value: unknown): value is TruckRoutePathProvider {
  return (TRUCK_ROUTE_PATH_PROVIDERS as readonly unknown[]).includes(value);
}

/** Positions in a row that open or close an episode. Mirror: route_deviation_streak(). */
export const ROUTE_DEVIATION_STREAK = 2;

/**
 * Default thresholds, in km from the trace (D31-E2): the admin may change
 * them (`route_deviation.road_km`, `route_deviation.approximate_km`).
 */
export const ROUTE_DEVIATION_DEFAULT_KM = { road: 5, approximate: 15 } as const satisfies Record<
  RoutePathSource,
  number
>;

/** The admin settings of the thresholds (platform_settings). */
export const ROUTE_DEVIATION_SETTING_KEYS = {
  road: 'route_deviation.road_km',
  approximate: 'route_deviation.approximate_km',
} as const satisfies Record<RoutePathSource, string>;

/** Whether a threshold the admin types is valid: 1 to 100 km, one decimal at most. */
export function isValidDeviationKm(value: number): boolean {
  return (
    Number.isFinite(value) &&
    value >= 1 &&
    value <= 100 &&
    Math.abs(Math.round(value * 10) - value * 10) < 1e-9
  );
}

/** "5,5" or "5.5" as a number, or null. */
export function parseDeviationKm(input: string): number | null {
  const text = input.trim().replace(',', '.');
  if (!/^\d{1,3}(?:\.\d)?$/u.test(text)) return null;
  const value = Number(text);
  return isValidDeviationKm(value) ? value : null;
}

/** A setting's value as km, or the default when it is missing or out of range. */
export function deviationThresholdKm(source: RoutePathSource, value: unknown): number {
  return typeof value === 'number' && isValidDeviationKm(value)
    ? value
    : ROUTE_DEVIATION_DEFAULT_KM[source];
}

/** The metres a provider answered for a route, or null when they are not a figure to keep (X8). */
export function parseDistanceM(value: unknown): number | null {
  return typeof value === 'number' && value > 0 && value < 20_000_000 ? value : null;
}

// ---------------------------------------------------------------------------
// Encoded polylines (Google's algorithm)
// ---------------------------------------------------------------------------

/**
 * The points of an encoded polyline, or null when it is malformed (a chunk
 * cut short, a character outside the alphabet, or a point out of range).
 */
export function decodePolyline(encoded: string, precision = 5): LatLng[] | null {
  const factor = 10 ** precision;
  const points: LatLng[] = [];
  let index = 0;
  let lat = 0;
  let lng = 0;
  const next = (): number | null => {
    let result = 0;
    let shift = 0;
    for (;;) {
      if (index >= encoded.length) return null;
      const byte = encoded.charCodeAt(index++) - 63;
      if (byte < 0 || byte > 63) return null;
      result |= (byte & 0x1f) << shift;
      shift += 5;
      if (byte < 0x20) break;
      if (shift > 30) return null;
    }
    return result & 1 ? ~(result >> 1) : result >> 1;
  };
  while (index < encoded.length) {
    const dLat = next();
    const dLng = next();
    if (dLat === null || dLng === null) return null;
    lat += dLat;
    lng += dLng;
    const point = { lat: lat / factor, lng: lng / factor };
    if (Math.abs(point.lat) > 90 || Math.abs(point.lng) > 180) return null;
    points.push(point);
  }
  return points;
}

/** The encoded polyline of some points (the inverse of decodePolyline). */
export function encodePolyline(points: readonly LatLng[], precision = 5): string {
  const factor = 10 ** precision;
  let out = '';
  let lastLat = 0;
  let lastLng = 0;
  const push = (delta: number) => {
    let value = delta < 0 ? ~(delta << 1) : delta << 1;
    while (value >= 0x20) {
      out += String.fromCharCode((0x20 | (value & 0x1f)) + 63);
      value >>= 5;
    }
    out += String.fromCharCode(value + 63);
  };
  for (const p of points) {
    const lat = Math.round(p.lat * factor);
    const lng = Math.round(p.lng * factor);
    push(lat - lastLat);
    push(lng - lastLng);
    lastLat = lat;
    lastLng = lng;
  }
  return out;
}

// ---------------------------------------------------------------------------
// Distance from a point to the trace
// ---------------------------------------------------------------------------

const EARTH_RADIUS_M = 6_371_008.8;
const toRadians = (degrees: number) => (degrees * Math.PI) / 180;

/**
 * Distance in meters from a point to a line (its nearest segment), on a
 * local flat projection around the point: within a few meters of PostGIS's
 * spherical ST_Distance at the distances that matter here (up to tens of km).
 * Infinity for a line without points.
 */
export function distanceToPathM(point: LatLng, path: readonly LatLng[]): number {
  const [first] = path;
  if (!first) return Infinity;
  const cos = Math.cos(toRadians(point.lat));
  const project = (p: LatLng) => ({
    x: toRadians(p.lng - point.lng) * cos * EARTH_RADIUS_M,
    y: toRadians(p.lat - point.lat) * EARTH_RADIUS_M,
  });
  let previous = project(first);
  let best = Math.hypot(previous.x, previous.y);
  for (const p of path.slice(1)) {
    const current = project(p);
    const dx = current.x - previous.x;
    const dy = current.y - previous.y;
    const length = dx * dx + dy * dy;
    const t =
      length === 0 ? 0 : Math.max(0, Math.min(1, -(previous.x * dx + previous.y * dy) / length));
    best = Math.min(best, Math.hypot(previous.x + t * dx, previous.y + t * dy));
    previous = current;
  }
  return best;
}

// ---------------------------------------------------------------------------
// The rule of the detection (mirror of trip_route_watch_points)
// ---------------------------------------------------------------------------

export interface RouteDeviationState {
  /** Positions in a row beyond the threshold. */
  outStreak: number;
  /** Positions in a row within it while an episode is open. */
  inStreak: number;
  /** Whether an episode is open. */
  open: boolean;
}

export const ROUTE_DEVIATION_IDLE: RouteDeviationState = { outStreak: 0, inStreak: 0, open: false };

/**
 * One measured position: the next state, and the alert it raises (`left`
 * when an episode opens, `resumed` when it closes, null otherwise). A
 * position exactly at the threshold is on the route.
 */
export function routeDeviationStep(
  state: RouteDeviationState,
  distanceM: number,
  thresholdM: number,
): { state: RouteDeviationState; alert: 'left' | 'resumed' | null } {
  if (distanceM > thresholdM) {
    const outStreak = state.outStreak + 1;
    if (!state.open && outStreak >= ROUTE_DEVIATION_STREAK) {
      return { state: { outStreak, inStreak: 0, open: true }, alert: 'left' };
    }
    return { state: { outStreak, inStreak: 0, open: state.open }, alert: null };
  }
  if (!state.open) return { state: ROUTE_DEVIATION_IDLE, alert: null };
  const inStreak = state.inStreak + 1;
  if (inStreak >= ROUTE_DEVIATION_STREAK) return { state: ROUTE_DEVIATION_IDLE, alert: 'resumed' };
  return { state: { outStreak: 0, inStreak, open: true }, alert: null };
}

// ---------------------------------------------------------------------------
// The episodes, as the screens read them
// ---------------------------------------------------------------------------

/** One episode off the route (`trip_route_deviations`). */
export interface RouteDeviation {
  id: string;
  startedAt: string;
  /** Null while it lasts. */
  endedAt: string | null;
  /** `resumed`: the truck came back; `trip_ended`: the trip ended first. */
  endReason: 'resumed' | 'trip_ended' | null;
  maxDistanceKm: number;
  lastDistanceKm: number;
  last: LatLng;
  lastRecordedAt: string;
  thresholdKm: number;
  pathSource: RoutePathSource;
}

/** Columns of `trip_route_deviations` the screens read. */
export const ROUTE_DEVIATION_SELECT =
  'id, started_at, ended_at, end_reason, max_distance_m, last_distance_m, last_lat, last_lng, last_recorded_at, threshold_m, path_source';

/** How many episodes a trip's screen lists (the latest first). */
export const ROUTE_DEVIATIONS_SHOWN = 20;

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const str = (value: unknown): string | null =>
  typeof value === 'string' && value !== '' ? value : null;
const num = (value: unknown): number | null =>
  typeof value === 'number' && Number.isFinite(value) ? value : null;

/** An episode of a row (ROUTE_DEVIATION_SELECT), or null when it is malformed. */
export function parseRouteDeviation(row: unknown): RouteDeviation | null {
  if (!isObject(row)) return null;
  const id = str(row.id);
  const startedAt = str(row.started_at);
  const lastRecordedAt = str(row.last_recorded_at);
  const max = num(row.max_distance_m);
  const last = num(row.last_distance_m);
  const lat = num(row.last_lat);
  const lng = num(row.last_lng);
  const threshold = num(row.threshold_m);
  const source = str(row.path_source);
  if (!id || !startedAt || !lastRecordedAt || max === null || last === null) return null;
  if (lat === null || lng === null || threshold === null) return null;
  if (source !== 'road' && source !== 'approximate') return null;
  const endedAt = str(row.ended_at);
  const reason = str(row.end_reason);
  return {
    id,
    startedAt,
    endedAt,
    endReason: endedAt && (reason === 'resumed' || reason === 'trip_ended') ? reason : null,
    maxDistanceKm: max / 1000,
    lastDistanceKm: last / 1000,
    last: { lat, lng },
    lastRecordedAt,
    thresholdKm: threshold / 1000,
    pathSource: source,
  };
}

/** The episodes of some rows, the latest first; malformed rows are left out. */
export function parseRouteDeviations(rows: unknown): RouteDeviation[] {
  if (!Array.isArray(rows)) return [];
  return rows
    .map(parseRouteDeviation)
    .filter((d): d is RouteDeviation => d !== null)
    .sort((a, b) => b.startedAt.localeCompare(a.startedAt));
}

/**
 * The open episode the screens warn about ("Fuera de ruta"), only while the
 * trip is on the road after the pickup: once it ends, Postgres closes it.
 */
export function openRouteDeviation(
  deviations: readonly RouteDeviation[],
  status: string,
): RouteDeviation | null {
  if (status !== 'in_transit' && status !== 'at_delivery' && status !== 'unloading') return null;
  return deviations.find((d) => d.endedAt === null) ?? null;
}
