/**
 * The real map of the app (T3, D31-E1; react-native-maps), its pure part:
 * which provider a build can draw with, the points of a route to join and
 * the region that shows them all. No React Native here, so it is tested on
 * its own (maps.test.ts); components/route-map.tsx draws with it.
 */
import {
  assignedRoadPath,
  assignedRoutePoints,
  simplifyPath,
  type AssignedRoute,
  type LatLng,
} from '@transport/shared';

/** Which Google Maps SDK keys the native build was made with (app.config.ts, `extra.googleMaps`). */
export interface MapKeys {
  ios: boolean;
  android: boolean;
}

/**
 * `google`: the Google Maps SDK. `default`: the phone's own maps (Apple Maps
 * on iOS), which need no key. `null`: no real map in this build; the screen
 * draws the route on the schematic map (components/trip-map.tsx).
 */
export type MapProvider = 'google' | 'default' | null;

/**
 * The provider a build draws its maps with. iOS always has a map: Google's
 * with its key, Apple's without. Android has one only with its key (its SDK
 * shows nothing without it). Anything else (the web export) has none.
 */
export function mapProviderFor(platform: string, keys: MapKeys): MapProvider {
  if (platform === 'ios') return keys.ios ? 'google' : 'default';
  if (platform === 'android') return keys.android ? 'google' : null;
  return null;
}

/** `extra.googleMaps` of the app config, read defensively: a missing or odd value is "no key". */
export function mapKeysFrom(extra: unknown): MapKeys {
  const value =
    typeof extra === 'object' && extra !== null
      ? (extra as Record<string, unknown>).googleMaps
      : undefined;
  const keys =
    typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {};
  return { ios: keys.ios === true, android: keys.android === true };
}

const valid = (p: LatLng) =>
  Number.isFinite(p.lat) &&
  Number.isFinite(p.lng) &&
  Math.abs(p.lat) <= 90 &&
  Math.abs(p.lng) <= 180;

const same = (a: LatLng, b: LatLng) =>
  Math.abs(a.lat - b.lat) < 1e-6 && Math.abs(a.lng - b.lng) < 1e-6;

/**
 * The line a map draws for a load or a trip: the road trace stored with the
 * trip when Google Routes drew it on the server (T5); else from the pickup,
 * through the points of the assigned route when there is one, to the
 * delivery. The catalog keeps only the ends of its segments, so that line
 * joins them with straight strokes and the screen says the trace is
 * approximate (routeIsByRoad). Without a route it is the pickup and the
 * delivery.
 */
export function routeLine(
  pickup: LatLng,
  delivery: LatLng,
  route:
    (Pick<AssignedRoute, 'segments'> & Partial<Pick<AssignedRoute, 'path'>>) | null | undefined,
): LatLng[] {
  const road = assignedRoadPath(route);
  if (road) return road.filter(valid).map((p) => ({ lat: p.lat, lng: p.lng }));
  const inner = route ? assignedRoutePoints(route) : [];
  const line: LatLng[] = [];
  for (const point of [pickup, ...inner, delivery]) {
    if (!valid(point)) continue;
    const last = line.at(-1);
    if (!last || !same(last, point)) line.push({ lat: point.lat, lng: point.lng });
  }
  return line;
}

/** Strokes finer than this share of the line's span are not seen on the schematic map. */
const SKETCH_DETAIL = 1 / 300;

/**
 * A line with the detail the schematic map can show (X9). A road trace brings
 * up to thousands of points and that map draws a view per stroke: at its size
 * a few dozen look the same. Both ends always stay.
 */
export function sketchLine(line: readonly LatLng[]): LatLng[] {
  const shown = line.filter(valid);
  if (shown.length < 3) return shown;
  const span = (values: number[]) => Math.max(...values) - Math.min(...values);
  const size = Math.max(span(shown.map((p) => p.lat)), span(shown.map((p) => p.lng)));
  return simplifyPath(shown, size * SKETCH_DETAIL);
}

export interface MapRegion {
  latitude: number;
  longitude: number;
  latitudeDelta: number;
  longitudeDelta: number;
}

/** Room around the points, as a share of their span, so the markers are not on the edge. */
const REGION_PADDING = 0.35;
/** The least span shown (about 5 km): a single point still gets a street map, not a dot. */
const MIN_DELTA = 0.05;

/** The region that shows every point with room around them; null without a valid point. */
export function regionFor(points: readonly LatLng[]): MapRegion | null {
  const shown = points.filter(valid);
  if (shown.length === 0) return null;
  const lats = shown.map((p) => p.lat);
  const lngs = shown.map((p) => p.lng);
  const [south, north] = [Math.min(...lats), Math.max(...lats)];
  const [west, east] = [Math.min(...lngs), Math.max(...lngs)];
  return {
    latitude: (south + north) / 2,
    longitude: (west + east) / 2,
    latitudeDelta: Math.max((north - south) * (1 + REGION_PADDING), MIN_DELTA),
    longitudeDelta: Math.max((east - west) * (1 + REGION_PADDING), MIN_DELTA),
  };
}

/** Whether the map draws the road itself (T5) rather than straight strokes between the points. */
export function routeIsByRoad(
  route: Partial<Pick<AssignedRoute, 'path'>> | null | undefined,
): boolean {
  return assignedRoadPath(route) !== null;
}
