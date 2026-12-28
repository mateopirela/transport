// The road of a load before it has a trip (X13, D31-E5). The Edge Function
// `trip-route-path` draws it for the kind of unit and the weight the load
// asks for, or answers it from its cache; nothing is stored with the load.
// The web and the app ask with `requestLoadRoad` and draw `points` on the map.
// Without a road they show the two ends and say so: never a line that no
// truck can follow.
import type { UnitType } from '../enums';
import { haversineKm, type LatLng } from '../geo';
import { pointsAlongPath, MAX_DIRECTIONS_WAYPOINTS } from './assigned';
import {
  decodePolyline,
  isTruckPathProvider,
  parseDistanceM,
  type RoutePathProvider,
} from './route-path';
import { defaultAxleCount } from './suggest';

/** The Edge Function (and Lambda) that answers it, with `{ loadId }`. */
export const LOAD_ROUTE_FUNCTION = 'trip-route-path';

export interface LoadRoad {
  /** Amazon Location or HERE, as a truck; Google only knows cars (isTruckPathProvider). */
  provider: RoutePathProvider;
  /** The road, pickup first. */
  points: LatLng[];
  distanceKm: number;
  /** What a truck's provider counted for the axles; null when it gave none. */
  tolls: { cents: number; at: string } | null;
}

/**
 * Axles of the unit a load asks for: its tolls before the assignment are
 * estimated with them. Mirror: load_route_truck (SQL).
 */
export function loadAxleCount(unitType: UnitType): number {
  return defaultAxleCount('tractor', unitType);
}

const pathKm = (points: readonly LatLng[]) =>
  points.reduce((km, point, i) => {
    const previous = points[i - 1];
    return previous ? km + haversineKm(previous, point) : km;
  }, 0);

/** The answer of the function, or null when it has no road (or is not one). */
export function parseLoadRoad(answer: unknown): LoadRoad | null {
  if (typeof answer !== 'object' || answer === null) return null;
  const { source, provider, polyline, distanceM, tollsCents, at } = answer as Record<
    string,
    unknown
  >;
  if (source !== 'road' || typeof polyline !== 'string') return null;
  if (!isTruckPathProvider(provider) && provider !== 'google') return null;
  const points = decodePolyline(polyline);
  if (!points || points.length < 2) return null;
  const metres = parseDistanceM(distanceM);
  const tolls =
    isTruckPathProvider(provider) &&
    typeof tollsCents === 'number' &&
    tollsCents >= 0 &&
    typeof at === 'string'
      ? { cents: tollsCents, at }
      : null;
  return {
    provider,
    points,
    distanceKm: metres === null ? pathKm(points) : metres / 1000,
    tolls,
  };
}

/** What `requestLoadRoad` needs of a Supabase client. */
export interface LoadRoadCaller {
  functions: {
    invoke: (
      name: string,
      options: { body: { loadId: string } },
    ) => Promise<{ data: unknown; error: unknown }>;
  };
}

/** The road of a load the user can read, or null when there is none. Never throws. */
export async function requestLoadRoad(
  client: LoadRoadCaller,
  loadId: string,
): Promise<LoadRoad | null> {
  try {
    const { data, error } = await client.functions.invoke(LOAD_ROUTE_FUNCTION, {
      body: { loadId },
    });
    return error ? null : parseLoadRoad(data);
  } catch {
    return null;
  }
}

/** Points of the road for "Abrir en Google Maps" (directionsUrl), within what its URL takes. */
export function loadRoadWaypoints(road: Pick<LoadRoad, 'points'>): LatLng[] {
  return pointsAlongPath(road.points, MAX_DIRECTIONS_WAYPOINTS);
}
