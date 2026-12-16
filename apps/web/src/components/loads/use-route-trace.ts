'use client';

import type { LatLng } from '@transport/shared';
import { useEffect, useMemo, useState } from 'react';

import { mapColors } from '@/lib/map-colors';
import type { MapSurface } from '@/lib/maps/surface';
import { routeTraceKey } from '@/lib/route-trace';

/** `road`: drawn. `none`: there is no road to draw, so nothing is (X13). */
export type DrawnRoute = 'road' | 'none';

/**
 * Draws a route on the map, only ever by road: the trace of the server
 * (`road`, T5: Amazon Location, HERE or Google Routes), else the one through
 * its points when the provider traces it in the browser (Google's
 * Directions). Without either nothing is drawn: straight lines over the
 * streets look like roads that do not exist.
 * Returns whether it was drawn (`null` until it is known), so the screen can
 * say it. The line is redrawn only when the points change, not on every
 * render of the map's owner.
 */
export function useRouteTrace(
  surface: MapSurface | null,
  points: readonly LatLng[] | null | undefined,
  { fit = false, road = null }: { fit?: boolean; road?: readonly LatLng[] | null } = {},
): DrawnRoute | null {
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
  const [drawn, setDrawn] = useState<{ key: string; kind: DrawnRoute } | null>(null);

  useEffect(() => {
    if (!surface || stable.length < 2) return;
    let cancelled = false;
    let remove: (() => void) | null = null;
    const byRoad = key.startsWith('road:');
    const pending = byRoad ? Promise.resolve(stable) : surface.traceRoute(stable);
    void pending.then((path) => {
      if (cancelled) return;
      if (path) {
        remove = surface.addLine(path, { color: mapColors.route });
        if (fit) surface.fitBounds(path);
      }
      setDrawn({ key, kind: path ? 'road' : 'none' });
    });
    return () => {
      cancelled = true;
      remove?.();
    };
  }, [surface, stable, key, fit]);

  return drawn && drawn.key === key ? drawn.kind : null;
}
