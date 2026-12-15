// The assigned route of a load or trip as the web map draws it (T2, D31-E1).
// Pure: the route itself comes from packages/shared (the row of `trip_routes`
// or the catalog's suggestion in the same shape).
import {
  assignedRoadPath,
  assignedRoutePoints,
  assignedRouteWaypoints,
  crossesBand,
  directionsUrl,
  ESTIMATED_TRUCK_SPEED_KMH,
  isRouteAvailable,
  wazeUrl,
  type AssignedRoute,
  type LatLng,
  type RiskWarning,
  type RoadCorridor,
  type TripStatus,
} from '@transport/shared';

import type { MapRoute } from '@/components/loads/route-map';

/**
 * What the map needs of an assigned route: its trace from the pickup to the
 * delivery through the points between its segments (the two ends of the
 * corridor are the load's own cities, so the load's exact points stand in for
 * them), its kilometres, the Google Maps link that navigates through the same
 * points and the Waze one to the delivery. The route of the catalog (no trip
 * yet) says under its map that it does not consider a truck's restrictions;
 * the trip's says it in its own section (AssignedRouteSection). Null for a
 * route still without its road (X8): the map shows none rather than a
 * straight line.
 */
export function mapRouteOf(
  route: AssignedRoute,
  pickup: LatLng,
  delivery: LatLng,
): MapRoute | null {
  if (!isRouteAvailable(route)) return null;
  const inner = assignedRoutePoints(route).slice(1, -1);
  const point = ({ lat, lng }: LatLng) => ({ lat, lng });
  return {
    points: [point(pickup), ...inner, point(delivery)],
    distanceKm: route.distanceKm,
    directionsHref: directionsUrl(pickup, delivery, null, assignedRouteWaypoints(route)),
    wazeHref: wazeUrl(delivery),
    unchecked: route.source === 'catalog',
    road: assignedRoadPath(route),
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
 *   - `none`: the trip was assigned without a route (before routes were
 *     stored, or without a corridor before X8): nothing is mandatory, and the
 *     catalog's route of today is not shown as if it were.
 */
export function loadRouteSource(
  trip: { status: TripStatus; route: AssignedRoute | null } | null,
): 'catalog' | 'trip' | 'none' {
  if (!trip) return 'catalog';
  // Cancelled before its road was drawn: it never had one to follow.
  if (trip.route && (trip.status !== 'cancelled' || isRouteAvailable(trip.route))) return 'trip';
  return trip.status === 'pending_assignment' || trip.status === 'cancelled' ? 'catalog' : 'none';
}

const HOUR_MS = 3_600_000;

/**
 * The unsafe stretches of a stored route at the hour the truck passes (H4):
 * the segments are the ones kept with the trip, in their order; the risk
 * reports are the catalog's of today (a report is news about the road, not
 * part of what was assigned), and the hours are estimated like the
 * suggestion's, leaving when the pickup window opens. A segment the catalog
 * no longer has gives no warning.
 */
export function assignedRouteWarnings(
  route: Pick<AssignedRoute, 'segments'>,
  corridors: readonly RoadCorridor[],
  departAt: string | Date,
): RiskWarning[] {
  const start = new Date(departAt).getTime();
  if (Number.isNaN(start)) return [];
  const risks = new Map(corridors.flatMap((c) => c.segments).map((s) => [s.id, s.risks]));
  const warnings: RiskWarning[] = [];
  let km = 0;
  for (const s of route.segments) {
    const enter = new Date(start + (km / ESTIMATED_TRUCK_SPEED_KMH) * HOUR_MS);
    km += s.distanceKm;
    const exit = new Date(start + (km / ESTIMATED_TRUCK_SPEED_KMH) * HOUR_MS);
    for (const r of risks.get(s.id) ?? []) {
      if (!crossesBand(enter, exit, r.fromHour, r.toHour)) continue;
      warnings.push({
        segmentId: s.id,
        segmentName: s.name,
        level: r.level,
        fromHour: r.fromHour,
        toHour: r.toHour,
        description: r.description,
        source: r.source,
        observedOn: r.observedOn,
        passAt: enter.toISOString(),
      });
    }
  }
  return warnings;
}

/**
 * A trip still ahead or on the road: the warnings of its route still matter.
 * Once it is delivered, closed (the shipper confirmed the delivery) or
 * cancelled, they no longer do.
 */
export function routeWarningsApply(status: TripStatus): boolean {
  return status !== 'delivered' && status !== 'closed' && status !== 'cancelled';
}
