// The assigned route of a trip (T1, D31-E1): the corridor of the catalog a
// trip must follow, stored with the trip when it is assigned (table
// `trip_routes`, …_trip_routes.sql) and confirmed by its operator before
// leaving. Pure: the web and the app read the row, draw its points on the map
// and open the navigation with them. Before a trip exists (the load detail),
// the same shape comes from the catalog with `assignedRouteFromSuggestion`.
//
// Without a corridor for its pair a trip has its own route, from the pickup to
// the delivery (X8, D31-E4): mandatory once its road is drawn
// (`isRouteAvailable`), and until then nothing to show nor to confirm.
import type { TripStatus } from '../enums';
import { haversineKm, type LatLng } from '../geo';
import {
  ROAD_DATA_STATUSES,
  TOLL_VEHICLE_CLASSES,
  type RoadCorridor,
  type RoadDataStatus,
  type TollVehicleClass,
} from './catalog';
import {
  decodePolyline,
  isTruckPathProvider,
  type RoutePathProvider,
  type RoutePathSource,
} from './route-path';
import type { SuggestedRoute } from './suggest';
import { hasTruckMeasures } from './truck';

export interface AssignedRoutePlace extends LatLng {
  city: string;
  state: string;
}

/** One segment of the copy kept in `trip_routes.segments`, in travel order. */
export interface AssignedRouteSegment {
  id: string;
  code: string;
  name: string;
  highway: string | null;
  /** Where the truck enters the segment. */
  from: AssignedRoutePlace;
  /** Where it leaves it. */
  to: AssignedRoutePlace;
  distanceKm: number;
  /** "Cuota" (true) or "libre" (false). */
  isToll: boolean;
  /** Toll of the unit's class; null when it charges and the tariff is unknown. */
  tollCents: number | null;
  dataStatus: RoadDataStatus | null;
}

/** The stored trace of a trip's route, pickup first (T5, W5). */
export interface AssignedRoutePath {
  source: RoutePathSource;
  /** Who drew a road trace; null for an approximate one (D31-E3). */
  provider: RoutePathProvider | null;
  points: LatLng[];
  /**
   * The tolls the truck's provider (Amazon Location or HERE) counted for its
   * axles and when; null when it gave none or the trace is not a truck's.
   */
  tolls: { cents: number; at: string } | null;
  /**
   * The version of a road trace (X8): what the operator confirms, so another
   * road stored meanwhile is not confirmed unseen. Absent when it has none.
   */
  drawnAt?: string;
  /** A truck's trace drawn with real dimensions of the unit, all or some (X6). */
  measured?: boolean;
}

export interface AssignedRoute {
  /**
   * `trip`: stored with the trip, mandatory. `catalog`: what the catalog
   * would assign to the load today (no trip yet, or a trip without a row).
   */
  source: 'trip' | 'catalog';
  corridor: { id: string; code: string; name: string };
  /**
   * No corridor of the catalog (X8): the road between the pickup and the
   * delivery. Its kilometres and tolls are the provider's, `corridor` only
   * names its ends and its one segment says nothing the screens list. While
   * its road is not drawn it has no segments and its distance is 0.
   * Absent: a corridor.
   */
  direct?: boolean;
  /** The corridor is run from its destination to its origin. */
  reversed: boolean;
  segments: AssignedRouteSegment[];
  distanceKm: number;
  tollClass: TollVehicleClass;
  /** Sum of the known tolls of the class. */
  tollsCents: number;
  /** Some toll segment has no tariff for the class: the total is a floor. */
  tollsMissing: boolean;
  /** When the route was stored with the trip; null for a catalog route. */
  assignedAt: string | null;
  /** When the operator confirmed it; null while they have not. */
  acknowledgedAt: string | null;
  /**
   * The stored trace (T5): by road when the server drew it, else the ends of
   * the segments joined (`approximate`). Null for a catalog route or a row
   * without one.
   */
  path: AssignedRoutePath | null;
}

/** Columns of `trip_routes` the screens read (everything but who confirmed). */
export const TRIP_ROUTE_SELECT =
  'trip_id, corridor_id, corridor_code, corridor_name, reversed, distance_km, toll_class, tolls_cents, tolls_missing, segments, assigned_at, acknowledged_at, path_source, path_provider, path_truck, path_polyline, path_tolls_cents, path_tolls_at, path_drawn_at';

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const str = (value: unknown): string | null =>
  typeof value === 'string' && value !== '' ? value : null;
/** PostgREST sends numeric and bigint columns as numbers or as strings. */
const num = (value: unknown): number | null => {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value !== 'string' || value.trim() === '') return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
};

function place(value: unknown): AssignedRoutePlace | null {
  if (!isObject(value)) return null;
  const city = str(value.city);
  const lat = num(value.lat);
  const lng = num(value.lng);
  if (!city || lat === null || lng === null || Math.abs(lat) > 90 || Math.abs(lng) > 180) {
    return null;
  }
  return { city, state: str(value.state) ?? '', lat, lng };
}

function segment(value: unknown): AssignedRouteSegment | null {
  if (!isObject(value)) return null;
  const id = str(value.id);
  const code = str(value.code);
  const name = str(value.name);
  const from = place(value.from);
  const to = place(value.to);
  const distanceKm = num(value.distanceKm);
  if (!id || !code || !name || !from || !to || distanceKm === null || distanceKm <= 0) return null;
  const isToll = value.isToll === true;
  const toll = num(value.tollCents);
  const status = str(value.dataStatus);
  return {
    id,
    code,
    name,
    highway: str(value.highway),
    from,
    to,
    distanceKm,
    isToll,
    tollCents: isToll ? toll : 0,
    dataStatus: (ROAD_DATA_STATUSES as readonly string[]).includes(status ?? '')
      ? (status as RoadDataStatus)
      : null,
  };
}

/** The stored trace of a row (T5), or null when it has none or it does not decode. */
function storedPath(row: Record<string, unknown>): AssignedRoute['path'] {
  const source = str(row.path_source);
  const polyline = str(row.path_polyline);
  if ((source !== 'road' && source !== 'approximate') || !polyline) return null;
  const points = decodePolyline(polyline);
  if (!points || points.length < 2) return null;
  // A road trace without a known provider is never taken for a truck's.
  const provider =
    source === 'road'
      ? isTruckPathProvider(row.path_provider)
        ? row.path_provider
        : 'google'
      : null;
  const cents = num(row.path_tolls_cents);
  const at = str(row.path_tolls_at);
  const tolls = isTruckPathProvider(provider) && cents !== null && at ? { cents, at } : null;
  const measured = isTruckPathProvider(provider) && hasTruckMeasures(row.path_truck);
  const drawnAt = source === 'road' ? str(row.path_drawn_at) : null;
  return { source, provider, points, tolls, measured, ...(drawnAt ? { drawnAt } : {}) };
}

/**
 * The assigned route of a `trip_routes` row (TRIP_ROUTE_SELECT), or null when
 * there is none or it is malformed: a route with a segment that cannot be
 * drawn is not shown as if it were whole.
 */
export function parseAssignedRoute(row: unknown): AssignedRoute | null {
  if (!isObject(row) || !Array.isArray(row.segments)) return null;
  const id = str(row.corridor_id);
  // Without a corridor the row carries the trip's own id (trip_routes_corridor).
  const direct = id !== null && id === str(row.trip_id);
  const path = storedPath(row);
  const pending = direct && path?.source !== 'road';
  const code = str(row.corridor_code);
  const name = str(row.corridor_name);
  const distanceKm = pending ? 0 : num(row.distance_km);
  const tollsCents = num(row.tolls_cents);
  const tollClass = str(row.toll_class);
  const segments = pending ? [] : row.segments.map(segment);
  if (!id || !code || !name || distanceKm === null || tollsCents === null) return null;
  if (!tollClass || !(TOLL_VEHICLE_CLASSES as readonly string[]).includes(tollClass)) return null;
  if (!pending && (segments.length === 0 || segments.some((s) => s === null))) return null;
  return {
    source: 'trip',
    corridor: { id, code, name },
    ...(direct ? { direct } : {}),
    reversed: row.reversed === true,
    segments: segments as AssignedRouteSegment[],
    distanceKm,
    tollClass: tollClass as TollVehicleClass,
    tollsCents,
    tollsMissing: row.tolls_missing === true,
    assignedAt: str(row.assigned_at),
    acknowledgedAt: str(row.acknowledged_at),
    // The line between the ends is no route: it is never drawn as one.
    path: pending ? null : path,
  };
}

/**
 * The route the catalog gives a load today, in the shape of an assigned one:
 * what the load detail shows before the trip exists. The suggestion names its
 * segments; their points come from the corridor of the catalog. Null when the
 * corridor is no longer in the catalog.
 */
export function assignedRouteFromSuggestion(
  route: SuggestedRoute,
  corridors: readonly RoadCorridor[],
): AssignedRoute | null {
  const corridor = corridors.find((c) => c.id === route.corridor.id);
  if (!corridor) return null;
  const byId = new Map(corridor.segments.map((s) => [s.id, s]));
  const segments: AssignedRouteSegment[] = [];
  for (const s of route.segments) {
    const source = byId.get(s.id);
    if (!source) return null;
    const [from, to] = route.reversed ? [source.to, source.from] : [source.from, source.to];
    segments.push({
      id: s.id,
      code: s.code,
      name: s.name,
      highway: s.highway,
      from: { city: from.city, state: from.state, lat: from.lat, lng: from.lng },
      to: { city: to.city, state: to.state, lat: to.lat, lng: to.lng },
      distanceKm: s.distanceKm,
      isToll: s.isToll,
      tollCents: s.tollCents,
      dataStatus: s.dataStatus,
    });
  }
  if (segments.length === 0) return null;
  return {
    source: 'catalog',
    corridor: route.corridor,
    reversed: route.reversed,
    segments,
    distanceKm: route.distanceKm,
    tollClass: route.tollClass,
    tollsCents: route.tollsCents,
    tollsMissing: route.tollsMissing,
    assignedAt: null,
    acknowledgedAt: null,
    path: null,
  };
}

/**
 * `count` points of a line at even distances along it, without its ends: what
 * the navigation is told to pass through so it follows the line (X8). They are
 * vertices of the line, so each one is on the road; all of them when the line
 * has no more.
 */
export function pointsAlongPath(path: readonly LatLng[], count: number): LatLng[] {
  if (path.length - 2 <= count) return path.slice(1, -1).map(({ lat, lng }) => ({ lat, lng }));
  let total = 0;
  const measured = path.map((point, i) => {
    const previous = path[i - 1];
    if (previous) total += haversineKm(previous, point);
    return { point, km: total };
  });
  const inner = measured.slice(1, -1);
  const points: LatLng[] = [];
  let from = 0;
  for (let i = 1; i <= count; i += 1) {
    const target = (total * i) / (count + 1);
    const index = inner.findIndex((p, at) => at >= from && p.km >= target);
    const found = index < 0 ? undefined : inner[index];
    if (!found) break;
    points.push({ lat: found.point.lat, lng: found.point.lng });
    from = index + 1;
  }
  return points;
}

/**
 * Whether the route is there to follow: a corridor always is; a route without
 * one, once its road is drawn (X8). Until then the screens say it is not
 * available yet, and nothing is asked of the operator. Mirror:
 * trip_route_mandatory.
 */
export function isRouteAvailable(
  route: Partial<Pick<AssignedRoute, 'direct' | 'path'>> | null | undefined,
): boolean {
  if (!route) return false;
  return route.direct !== true || route.path?.source === 'road';
}

const samePoint = (a: LatLng, b: LatLng) =>
  Math.abs(a.lat - b.lat) < 1e-6 && Math.abs(a.lng - b.lng) < 1e-6;

/**
 * The points of the route in travel order: where the first segment starts and
 * where each one ends (the catalog keeps only the ends of its segments, no
 * geometry). Consecutive repeats are dropped. What the map joins.
 */
export function assignedRoutePoints(route: Pick<AssignedRoute, 'segments'>): LatLng[] {
  const points: LatLng[] = [];
  const push = (p: LatLng) => {
    const last = points.at(-1);
    if (!last || !samePoint(last, p)) points.push({ lat: p.lat, lng: p.lng });
  };
  for (const s of route.segments) {
    push(s.from);
    push(s.to);
  }
  return points;
}

/**
 * The road trace a map draws instead of joining the route's points: the
 * stored one when the server drew it by road (T5). Null otherwise, and the screen
 * joins the points as before (and says the trace is approximate).
 */
export function assignedRoadPath(
  route: Partial<Pick<AssignedRoute, 'path'>> | null | undefined,
): LatLng[] | null {
  return route?.path?.source === 'road' ? route.path.points : null;
}

/**
 * Whether the trace was drawn for the truck (Amazon Location or HERE; W5,
 * D31-E3; AWS2). Any other one
 * (Google's, the approximate, the catalog's before the trip) does not
 * consider the restrictions of a truck, and the screens say so. The screens
 * also ask the server for the trace while it is not a truck's.
 */
export function isTruckRoute(
  route: Partial<Pick<AssignedRoute, 'path'>> | null | undefined,
): boolean {
  return route?.path?.source === 'road' && isTruckPathProvider(route.path.provider);
}

/** Google Maps URLs take at most 9 waypoints (and the Directions API, 25). */
export const MAX_DIRECTIONS_WAYPOINTS = 9;

/**
 * The points between the ends of the route, to send to the navigation as
 * waypoints so it follows the assigned corridor and not its own way. When
 * there are more than `max`, they are thinned evenly (the first and the last
 * are kept): fewer points still pin the corridor. Without a corridor (X8)
 * they come from its road, spread evenly along it.
 */
export function assignedRouteWaypoints(
  route: Pick<AssignedRoute, 'segments'> & Partial<Pick<AssignedRoute, 'direct' | 'path'>>,
  max: number = MAX_DIRECTIONS_WAYPOINTS,
): LatLng[] {
  const limit = Math.max(0, Math.floor(max));
  if (route.direct) return pointsAlongPath(assignedRoadPath(route) ?? [], limit);
  const inner = assignedRoutePoints(route).slice(1, -1);
  if (inner.length <= limit) return inner;
  if (limit === 0) return [];
  // The indexes to keep: the middle one for a single point; else spread from
  // the first to the last.
  const indexes =
    limit === 1
      ? [Math.floor(inner.length / 2)]
      : Array.from({ length: limit }, (_, i) => Math.round((i * (inner.length - 1)) / (limit - 1)));
  return indexes.flatMap((index) => inner.slice(index, index + 1));
}

/** How many segments of the route charge tolls ("cuota") and how many are free ("libre"). */
export function assignedRouteTollSegments(route: Pick<AssignedRoute, 'segments'>): {
  toll: number;
  free: number;
} {
  const toll = route.segments.filter((s) => s.isToll).length;
  return { toll, free: route.segments.length - toll };
}

/**
 * Whether the operator still has to confirm the route before leaving: the
 * trip has a stored route, nobody confirmed it and the trip has not started.
 * Mirror of the check of record_trip_event('departed'). A catalog route (no
 * row), one without its road yet (X8) or a trip under way asks for nothing.
 */
export function routeAcknowledgementPending(
  route:
    | (Pick<AssignedRoute, 'source' | 'acknowledgedAt'> &
        Partial<Pick<AssignedRoute, 'direct' | 'path'>>)
    | null
    | undefined,
  status: TripStatus,
): boolean {
  return (
    route !== null &&
    route !== undefined &&
    route.source === 'trip' &&
    route.acknowledgedAt === null &&
    isRouteAvailable(route) &&
    status === 'assigned'
  );
}

/** What record_trip_event('departed') raises while the route is not confirmed. */
export const ROUTE_ACKNOWLEDGEMENT_REQUIRED_MESSAGE =
  'the assigned route must be acknowledged first';

/** Whether an error of record_trip_event is the missing confirmation of the route. */
export function isRouteAcknowledgementRequiredError(message: string | null | undefined): boolean {
  return (message ?? '').includes(ROUTE_ACKNOWLEDGEMENT_REQUIRED_MESSAGE);
}

/**
 * Errors of acknowledge_trip_route by a fragment of their fixed English
 * message: `none` (the trip has no route: nothing to confirm), `started`
 * (it already left), `changed` (another road replaced the one reviewed, X8),
 * `notFound` (not the trip's operator) or null (unknown).
 */
export function routeAcknowledgementError(
  message: string | null | undefined,
): 'none' | 'started' | 'changed' | 'notFound' | null {
  const text = message ?? '';
  if (text.includes('the trip has no assigned route')) return 'none';
  if (text.includes('cannot acknowledge the route of a trip in status')) return 'started';
  if (text.includes('the assigned route changed')) return 'changed';
  if (text.includes('trip not found')) return 'notFound';
  return null;
}
