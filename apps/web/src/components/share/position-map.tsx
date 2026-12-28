'use client';

import { shareLinksCopy, type LatLng } from '@transport/shared';
import { useEffect, useRef } from 'react';

import { useMapSurface } from '@/lib/maps/use-map-surface';

const c = shareLinksCopy.public;

/**
 * The last position of a shared trip (G7): a map (Google's or Amazon
 * Location's) centred on the point when its key is set, or a plain link to
 * open it in a maps app. Only the
 * point is drawn: the public view never knows the pickup or delivery
 * addresses, so there is no route to show.
 */
export function PositionMap({ position }: { position: LatLng }) {
  const container = useRef<HTMLDivElement>(null);
  // The map is created once, centred on the first position; the marker follows it.
  const { surface, failed, configured } = useMapSurface(container, { center: position, zoom: 9 });

  useEffect(() => {
    if (!surface) return;
    const remove = surface.addMarker(position, { title: c.position, highlight: true });
    surface.panTo(position);
    return remove;
  }, [surface, position]);

  const showMap = configured && !failed;
  const mapsHref = `https://www.google.com/maps?q=${position.lat},${position.lng}`;
  return (
    <div className="space-y-2">
      <div className="relative h-72 overflow-hidden border bg-surface-high">
        <div ref={container} className="absolute inset-0" hidden={!showMap} />
        {!showMap && (
          <p className="flex h-full items-center justify-center px-6 text-center text-subhead text-text-dim">
            {c.mapUnavailable}
          </p>
        )}
      </div>
      <a
        href={mapsHref}
        target="_blank"
        rel="noreferrer noopener"
        className="px-1 text-subhead text-accent-text underline-offset-4 hover:underline"
      >
        {c.openInMaps}
      </a>
    </div>
  );
}
