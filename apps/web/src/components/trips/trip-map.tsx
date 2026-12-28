'use client';

import { clientTripsCopy, roadsCopy, type LatLng } from '@transport/shared';
import { useEffect, useRef } from 'react';

import { RouteDiagram, type RoutePoint } from '@/components/loads/route-map';
import { useRouteTrace } from '@/components/loads/use-route-trace';
import { mapColors } from '@/lib/map-colors';
import { useMapSurface } from '@/lib/maps/use-map-surface';

const c = clientTripsCopy.map;

/**
 * Trip map: origin, destination, the positions of the unit and its last point. The
 * page re-renders with new points while the trip is active (polling), so this
 * only redraws the overlays and keeps the user's zoom after the first fit.
 * With the trip's assigned route (T2, D31-E1; the carrier's screen) its trace
 * by road is drawn under them: where the truck must go, next to where it
 * went. Neither the positions nor the ends are joined by straight lines over
 * the streets (X13); without a road the screen says so. Without a key of the maps provider, or if the map fails, the
 * diagram placeholder is shown.
 */
export function TripMap({
  origin,
  destination,
  trail,
  route,
  road = null,
  routePending = false,
}: {
  origin: RoutePoint;
  destination: RoutePoint;
  trail: readonly LatLng[];
  /** The points of the assigned route, in travel order (assignedRoutePoints). */
  route?: readonly LatLng[];
  /** The road trace stored with the trip (T5): drawn as is instead of tracing `route`. */
  road?: readonly LatLng[] | null;
  /** The route is still without its road (X8): nothing joins the two ends. */
  routePending?: boolean;
}) {
  const container = useRef<HTMLDivElement>(null);
  const fitted = useRef(false);
  const { surface, failed, configured } = useMapSurface(container);
  const traced = useRouteTrace(surface, route, { road });

  useEffect(() => {
    if (!surface) return;
    const cleanup = [origin, destination].map((point) =>
      surface.addMarker(point, { title: point.label }),
    );
    if (trail.length > 1) {
      cleanup.push(surface.addDots(trail, { color: mapColors.trail }));
    }
    const last = trail.at(-1);
    if (last) cleanup.push(surface.addMarker(last, { title: c.lastPoint, highlight: true }));
    if (!fitted.current) {
      // The whole recorded path is visible on the first fit, and so is the
      // assigned route, which may bend outside the two ends.
      surface.fitBounds([origin, destination, ...trail, ...(route ?? [])]);
      fitted.current = true;
    }
    return () => {
      for (const fn of cleanup) fn();
    };
  }, [surface, origin, destination, trail, route]);

  const showMap = configured && !failed;
  return (
    <div className="space-y-2">
      <div className="relative h-72 overflow-hidden border bg-surface-high lg:h-96">
        <div
          ref={container}
          className="absolute inset-0"
          hidden={!showMap}
          data-trace={traced ?? undefined}
        />
        {!showMap && (
          <RouteDiagram
            origin={origin}
            destination={destination}
            trail={trail}
            route={route}
            routePending={routePending}
            caption={c.unavailable}
          />
        )}
      </div>
      {showMap && (route ? traced === 'none' : true) && (
        <p className="px-1 text-footnote text-text-dim">{roadsCopy.map.noRoad}</p>
      )}
    </div>
  );
}
