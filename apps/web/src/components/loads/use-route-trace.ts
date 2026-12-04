'use client';

import type { LatLng } from '@transport/shared';
import { useEffect, useMemo, useState } from 'react';

import { mapColors } from '@/lib/map-colors';
import { routeTraceKey, traceRoute, type RouteTrace } from '@/lib/route-trace';

/**
 * Draws the assigned route (D31-E1) on a Google map: the road through its
 * points when Directions answers, or the points joined by straight lines.
 * Returns how it was drawn (`null` until it is), so the screen can say when
 * the trace is only approximate. The line is redrawn only when the points
 * change, not on every render of the map's owner.
 */
export function useRouteTrace(
  map: google.maps.Map | null,
  points: readonly LatLng[] | null | undefined,
  { fit = false }: { fit?: boolean } = {},
): RouteTrace['kind'] | null {
  const key = points && points.length > 1 ? routeTraceKey(points) : '';
  // The parsed points, stable while the route is the same.
  const stable = useMemo(
    () =>
      key
        ? key.split('|').map((pair) => {
            const [lat, lng] = pair.split(',').map(Number);
            return { lat: lat ?? 0, lng: lng ?? 0 };
          })
        : [],
    [key],
  );
  const [drawn, setDrawn] = useState<{ key: string; kind: RouteTrace['kind'] } | null>(null);

  useEffect(() => {
    if (!map || stable.length < 2) return;
    let cancelled = false;
    let line: google.maps.Polyline | null = null;
    void traceRoute(stable).then((trace) => {
      if (cancelled) return;
      line = new google.maps.Polyline({
        map,
        path: trace.path,
        strokeColor: mapColors.route,
        strokeWeight: 4,
        strokeOpacity: 0.9,
      });
      if (fit) {
        const bounds = new google.maps.LatLngBounds();
        for (const p of trace.path) bounds.extend(p);
        map.fitBounds(bounds, 48);
      }
      setDrawn({ key, kind: trace.kind });
    });
    return () => {
      cancelled = true;
      line?.setMap(null);
    };
  }, [map, stable, key, fit]);

  return drawn && drawn.key === key ? drawn.kind : null;
}
