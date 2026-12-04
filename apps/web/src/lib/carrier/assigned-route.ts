// The assigned route of a load or trip as the web map draws it (T2, D31-E1).
// Pure: the route itself comes from packages/shared (the row of `trip_routes`
// or the catalog's suggestion in the same shape).
import {
  assignedRoutePoints,
  assignedRouteWaypoints,
  directionsUrl,
  type AssignedRoute,
  type LatLng,
  type TripStatus,
} from '@transport/shared';

import type { MapRoute } from '@/components/loads/route-map';

/**
 * What the map needs of an assigned route: its trace from the pickup to the
 * delivery through the points between its segments (the two ends of the
 * corridor are the load's own cities, so the load's exact points stand in for
 * them), its kilometres and the Google Maps link that navigates through the
 * same points.
 */
export function mapRouteOf(route: AssignedRoute, pickup: LatLng, delivery: LatLng): MapRoute {
  const inner = assignedRoutePoints(route).slice(1, -1);
  const point = ({ lat, lng }: LatLng) => ({ lat, lng });
  return {
    points: [point(pickup), ...inner, point(delivery)],
    distanceKm: route.distanceKm,
    directionsHref: directionsUrl(pickup, delivery, null, assignedRouteWaypoints(route)),
  };
}

/**
 * Which route the load detail shows as mandatory:
 *   - `catalog`: no trip of the company yet, one still waiting for its truck
 *     and operator, or one cancelled before it was assigned a route: what
 *     the catalog would assign today (the live suggestion, with its warnings
 *     and preferences);
 *   - `trip`: the trip was assigned and stored its route: that one, whatever
 *     the catalog or the carrier's preferences say now (the operator confirms
 *     the stored route, so the screens must not disagree with it);
 *   - `none`: the trip was assigned without a route (no corridor for its
 *     pair then, or before routes were stored): nothing is mandatory, and the
 *     catalog's route of today is not shown as if it were.
 */
export function loadRouteSource(
  trip: { status: TripStatus; route: AssignedRoute | null } | null,
): 'catalog' | 'trip' | 'none' {
  if (!trip) return 'catalog';
  if (trip.route) return 'trip';
  return trip.status === 'pending_assignment' || trip.status === 'cancelled' ? 'catalog' : 'none';
}
