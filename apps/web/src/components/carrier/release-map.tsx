'use client';

import { clientTripsCopy, type LatLng } from '@transport/shared';
import { useEffect, useRef } from 'react';

import { RouteDiagram, type RoutePoint } from '@/components/loads/route-map';
import { useMapSurface } from '@/lib/maps/use-map-surface';

const m = clientTripsCopy.map;

/**
 * Map of the release form (G5): the route of the cancelled trip, the unit's
 * last known point and, once the carrier clicks the map, the point they
 * picked. Without a key of the maps provider, or if the map fails, the route
 * diagram is shown
 * and `onReady(false)` tells the form to hide "a point on the map".
 */
export function ReleaseMap({
  origin,
  destination,
  last,
  picked,
  onPick,
  onReady,
}: {
  origin: RoutePoint;
  destination: RoutePoint;
  last: LatLng | null;
  picked: LatLng | null;
  onPick: (point: LatLng) => void;
  onReady: (ready: boolean) => void;
}) {
  const container = useRef<HTMLDivElement>(null);
  const { surface, failed, configured } = useMapSurface(container, { crosshair: true });

  // The form offers "a point on the map" only while there is one to click.
  useEffect(() => {
    if (!configured || failed) onReady(false);
    else if (surface) onReady(true);
  }, [configured, failed, surface, onReady]);

  // The route, the last point and the click handler, once.
  useEffect(() => {
    if (!surface) return;
    const cleanup = [origin, destination].map((point) =>
      surface.addMarker(point, { title: point.label }),
    );
    if (last) cleanup.push(surface.addMarker(last, { title: m.lastPoint, highlight: true }));
    surface.fitBounds([origin, destination, ...(last ? [last] : [])]);
    cleanup.push(surface.onClick(onPick));
    return () => {
      for (const fn of cleanup) fn();
    };
  }, [surface, origin, destination, last, onPick]);

  // The picked point follows the clicks.
  useEffect(() => {
    if (!surface || !picked) return;
    return surface.addMarker(picked);
  }, [surface, picked]);

  const showMap = configured && !failed;
  return (
    <div className="relative h-72 overflow-hidden border bg-surface-high">
      <div ref={container} className="absolute inset-0" hidden={!showMap} />
      {!showMap && (
        <RouteDiagram
          origin={origin}
          destination={destination}
          trail={last ? [last] : []}
          caption={m.unavailable}
        />
      )}
    </div>
  );
}
