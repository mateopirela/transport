/**
 * The real map of the app (T3, D31-E1), its pure part: which provider a build
 * can draw with, the points of a route to join, the region that shows them all
 * and what the Android map with streets draws and asks for (X11). No React
 * Native here, so it is tested on its own (maps.test.ts);
 * components/route-map.tsx and components/trip-map.tsx draw with it.
 */
import {
  AWS_LOCATION_DEFAULT_REGION,
  amazonStyleUrl,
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
 * `amazon`: MapLibre with the streets of Amazon Location (Android, X11).
 * `google`: the Google Maps SDK. `default`: the phone's own maps (Apple Maps
 * on iOS), which need no key. `null`: no real map in this build; the screen
 * draws the route on the schematic map (components/trip-map.tsx).
 */
export type MapProvider = 'amazon' | 'google' | 'default' | null;

/**
 * The provider a build draws its maps with. iOS always has a map: Google's
 * with its key, Apple's without. Android has one only with a key: Amazon
 * Location's first, because the routes come from that service and its terms do
 * not let them be drawn on another provider's map (X9), then Google's.
 * Anything else (the web export) has none.
 */
export function mapProviderFor(
  platform: string,
  keys: MapKeys,
  amazonKey: string | null = null,
): MapProvider {
  if (platform === 'ios') return keys.ios ? 'google' : 'default';
  if (platform === 'android') return amazonKey ? 'amazon' : keys.android ? 'google' : null;
  return null;
}

/**
 * The key of the Android map with streets (X11, `transport-<stage>-android`),
 * or null without it. It has its own variable, apart from
 * EXPO_PUBLIC_MAPS_PROVIDER: it works the same with either backend. Public,
 * like any key inside an app: it only draws tiles.
 */
export function amazonMapKey(): string | null {
  return process.env.EXPO_PUBLIC_AWS_LOCATION_API_KEY_ANDROID?.trim() || null;
}

/**
 * The maps host of Amazon Location and the headers that name the app. The key
 * answers only to them (infra/src/android-app.ts; maps.test.ts compares both).
 */
export const AMAZON_MAPS = {
  match: `^https://maps\\.geo\\.${AWS_LOCATION_DEFAULT_REGION}\\.amazonaws\\.com/`,
  headers: {
    'X-Android-Package': 'mx.transport.app',
    'X-Android-Cert': 'F9:EC:89:1C:CF:48:BE:7D:1A:84:6F:9D:A7:A1:9D:4E:9A:83:86:C9',
  },
} as const;

/** The page that names every source of the map; its credit on screen opens it. */
export const AMAZON_MAPS_SOURCES_URL =
  'https://docs.aws.amazon.com/location/latest/developerguide/data-attribution.html';

/** The style of the map with streets, in the theme of the app. */
export function amazonMapStyle(scheme: 'light' | 'dark'): string {
  return amazonStyleUrl(AWS_LOCATION_DEFAULT_REGION, amazonMapKey() ?? '', {
    truck: false,
    scheme,
  });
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

/** A trip as the maps draw it (components/trip-map.tsx). */
export interface MapTrip {
  key: string;
  origin: LatLng;
  destination: LatLng;
  /** Last GPS point, if any. */
  position: LatLng | null;
  /** Earlier GPS points, oldest first (detail screen only). */
  trail?: readonly LatLng[];
  /** The line of its route (routeLine), drawn instead of a straight stroke between the ends. */
  route?: readonly LatLng[] | undefined;
  /** Whether `route` is the road itself (routeIsByRoad): over streets, only then it is drawn. */
  byRoad?: boolean;
  /** Where the unit is free before the pickup, joined to it (a load's route only). */
  start?: LatLng | null | undefined;
}

export interface MapInk {
  accent: string;
  info: string;
  text: string;
  textDim: string;
  bg: string;
}

/** Strokes and dots of both maps, in points. */
export const MAP_LINE_WIDTH = 2;
export const MAP_ROUTE_WIDTH = 4;
const STOP_RADIUS = 6;
const POSITION_RADIUS = 11;
const TRAIL_RADIUS = 3;
/** Room around the shapes of the map with streets: the pins, and the legend at the bottom. */
export const MAP_PADDING = { top: 24, left: 24, right: 24, bottom: 48 };

interface ShapeProperties {
  /** Also what tells our features from the map's own. */
  shape: 'line' | 'trail' | 'dot';
  color: string;
  width?: number;
  radius?: number;
  outline?: string;
  number?: string;
}

interface ShapeFeature {
  type: 'Feature';
  properties: ShapeProperties;
  geometry:
    { type: 'LineString'; coordinates: number[][] } | { type: 'Point'; coordinates: number[] };
}

export interface MapShapes {
  data: { type: 'FeatureCollection'; features: ShapeFeature[] };
  /** West, south, east and north, as MapLibre takes them. */
  bounds: [number, number, number, number];
}

/**
 * What the map with streets draws over them (X11): the road of each trip, the
 * positions it sent, its ends and its last position with its number in the
 * list. Only a real road is a line (D31-E5): points joined by straight
 * strokes, as the schematic map does, cross the streets where no road exists.
 * Null without a valid point.
 */
export function mapShapes(
  trips: readonly MapTrip[],
  ink: MapInk,
  emphasizeRoute: boolean,
): MapShapes | null {
  const lines: ShapeFeature[] = [];
  const dots: ShapeFeature[] = [];
  const all: LatLng[] = [];
  const road = (points: readonly LatLng[]) => {
    const shown = points.filter(valid);
    if (shown.length < 2) return;
    all.push(...shown);
    lines.push({
      type: 'Feature',
      properties: {
        shape: 'line',
        color: emphasizeRoute ? ink.accent : ink.textDim,
        width: emphasizeRoute ? MAP_ROUTE_WIDTH : MAP_LINE_WIDTH,
      },
      geometry: { type: 'LineString', coordinates: shown.map((p) => [p.lng, p.lat]) },
    });
  };
  const dot = (at: LatLng | null | undefined, color: string, number?: string) => {
    if (!at || !valid(at)) return;
    all.push(at);
    dots.push({
      type: 'Feature',
      properties: {
        shape: 'dot',
        color,
        outline: ink.bg,
        radius: number ? POSITION_RADIUS : STOP_RADIUS,
        ...(number ? { number } : {}),
      },
      geometry: { type: 'Point', coordinates: [at.lng, at.lat] },
    });
  };
  trips.forEach((t, i) => {
    if (t.byRoad) road(t.route ?? []);
    for (const at of t.trail ?? []) {
      if (!valid(at)) continue;
      all.push(at);
      dots.push({
        type: 'Feature',
        properties: { shape: 'trail', color: ink.accent, outline: ink.bg, radius: TRAIL_RADIUS },
        geometry: { type: 'Point', coordinates: [at.lng, at.lat] },
      });
    }
    dot(t.start, ink.textDim);
    dot(t.origin, ink.accent);
    dot(t.destination, ink.info);
    dot(t.position, ink.text, String(i + 1));
  });
  const region = regionFor(all);
  if (!region) return null;
  // The room around the points is MAP_PADDING's; only the least span is the region's.
  const half = (span: number) => Math.max(span / (1 + REGION_PADDING), MIN_DELTA) / 2;
  const [lat, lng] = [half(region.latitudeDelta), half(region.longitudeDelta)];
  return {
    data: { type: 'FeatureCollection', features: [...lines, ...dots] },
    bounds: [
      region.longitude - lng,
      region.latitude - lat,
      region.longitude + lng,
      region.latitude + lat,
    ],
  };
}
