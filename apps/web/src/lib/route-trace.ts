// The trace of an assigned route on a Google map (T2, D31-E1). The road
// catalog keeps only the two ends of each segment, no geometry, so the road
// itself is asked to Google's Directions with those ends as points the route
// must pass through. When that API is not active for the key (or fails), the
// points are joined by straight lines and the screen says so. Browser-only.
import type { LatLng } from '@transport/shared';

/** The Directions service takes at most 25 waypoints between the two ends. */
export const MAX_TRACE_WAYPOINTS = 25;

export interface RouteTrace {
  path: LatLng[];
  /** `road`: follows the highway. `straight`: the points joined by straight lines. */
  kind: 'road' | 'straight';
}

/** A stable key of the points, to trace a route once however often the screen re-renders. */
export function routeTraceKey(points: readonly LatLng[]): string {
  return points.map((p) => `${p.lat.toFixed(5)},${p.lng.toFixed(5)}`).join('|');
}

/**
 * The points sent as waypoints: everything between the first and the last,
 * thinned evenly when there are more than the service takes (the corridor is
 * still pinned by the ones kept).
 */
export function traceWaypoints(
  points: readonly LatLng[],
  max: number = MAX_TRACE_WAYPOINTS,
): LatLng[] {
  const inner = points.slice(1, -1);
  const limit = Math.max(0, Math.floor(max));
  if (inner.length <= limit) return [...inner];
  if (limit === 0) return [];
  if (limit === 1)
    return inner.slice(Math.floor(inner.length / 2), Math.floor(inner.length / 2) + 1);
  return Array.from({ length: limit }, (_, i) =>
    Math.round((i * (inner.length - 1)) / (limit - 1)),
  ).flatMap((index) => inner.slice(index, index + 1));
}

/** The points joined as they are: what is drawn when the road cannot be traced. */
export function straightTrace(points: readonly LatLng[]): RouteTrace {
  return { path: points.map((p) => ({ lat: p.lat, lng: p.lng })), kind: 'straight' };
}

const traces = new Map<string, Promise<RouteTrace>>();

/**
 * The road through `points` in order (Google Maps must be loaded). One
 * request per route and page: the result is kept by the route's key. Never
 * rejects: without the Directions API the straight trace comes back.
 */
export function traceRoute(points: readonly LatLng[]): Promise<RouteTrace> {
  const [origin] = points;
  const destination = points.at(-1);
  if (!origin || !destination || points.length < 2) return Promise.resolve(straightTrace(points));
  const key = routeTraceKey(points);
  const cached = traces.get(key);
  if (cached) return cached;
  // Inside the chain, so a missing library is a fallback too, never a throw.
  const trace = Promise.resolve()
    .then(() => google.maps.importLibrary('routes'))
    .then(({ DirectionsService }) =>
      new DirectionsService().route({
        origin,
        destination,
        waypoints: traceWaypoints(points).map((location) => ({ location, stopover: false })),
        travelMode: google.maps.TravelMode.DRIVING,
        region: 'MX',
      }),
    )
    .then((result): RouteTrace => {
      const path = result.routes[0]?.overview_path ?? [];
      if (path.length < 2) return straightTrace(points);
      return { path: path.map((p) => ({ lat: p.lat(), lng: p.lng() })), kind: 'road' };
    })
    .catch(() => {
      // Not kept: a transient failure can be retried by the next screen.
      traces.delete(key);
      return straightTrace(points);
    });
  traces.set(key, trace);
  return trace;
}
