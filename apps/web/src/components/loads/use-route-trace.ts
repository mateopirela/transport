'use client';

import type { LatLng } from '@transport/shared';
import { useEffect, useMemo, useState } from 'react';

import { mapColors } from '@/lib/map-colors';
import type { MapSurface } from '@/lib/maps/surface';
import { routeTraceKey, type RouteTrace } from '@/lib/route-trace';

/**
 * Draws the assigned route (D31-E1) on the map: the road trace stored with
 * the trip when the server drew it (`road`, T5: Amazon Location, HERE or
 * Google Routes); else the road through its points when the provider traces
 * it in the browser (Google's Directions), or the points joined by straight
 * lines.
 * Returns how it was drawn (`null` until it is), so the screen can say when
 * the trace is only approximate. The line is redrawn only when the points
 * change, not on every render of the map's owner.
 */
export function useRouteTrace(
  surface: MapSurface | null,
  points: readonly LatLng[] | null | undefined,
  { fit = false, road = null }: { fit?: boolean; road?: readonly LatLng[] | null } = {},
): RouteTrace['kind'] | null {
  const stored = road && road.length > 1 ? road : null;
  const source = stored ?? points;
  const key = source && source.length > 1 ? `${stored ? 'road:' : ''}${routeTraceKey(source)}` : '';
  // The parsed points, stable while the route is the same.
  const stable = useMemo(
    () =>
      key
        ? key
            .replace(/^road:/u, '')
            .split('|')
            .map((pair) => {
              const [lat, lng] = pair.split(',').map(Number);
              return { lat: lat ?? 0, lng: lng ?? 0 };
            })
        : [],
    [key],
  );
  const [drawn, setDrawn] = useState<{ key: string; kind: RouteTrace['kind'] } | null>(null);

  useEffect(() => {
    if (!surface || stable.length < 2) return;
    let cancelled = false;
    let remove: (() => void) | null = null;
    const byRoad = key.startsWith('road:');
    const pending: Promise<RouteTrace> = byRoad
      ? Promise.resolve({ path: stable, kind: 'road' })
      : surface.traceRoute(stable);
    void pending.then((trace) => {
      if (cancelled) return;
      remove = surface.addLine(trace.path, { color: mapColors.route, opacity: 0.9 });
      if (fit) surface.fitBounds(trace.path);
      setDrawn({ key, kind: trace.kind });
    });
    return () => {
      cancelled = true;
      remove?.();
    };
  }, [surface, stable, key, fit]);

  return drawn && drawn.key === key ? drawn.kind : null;
}
