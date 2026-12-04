// The assigned route of a load or trip as the web map draws it (T2, D31-E1).
// Pure: the route itself comes from packages/shared (the row of `trip_routes`
// or the catalog's suggestion in the same shape).
import {
  assignedRoutePoints,
  assignedRouteWaypoints,
  directionsUrl,
  type AssignedRoute,
  type LatLng,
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
