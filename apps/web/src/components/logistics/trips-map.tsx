'use client';

import {
  formatDateTime,
  logisticsTripsCopy,
  tripStatusLabels,
  type LatLng,
} from '@transport/shared';
import Link from 'next/link';
import { useEffect, useRef } from 'react';

import { TripStatusBadge } from '@/components/trips/trip-status-badge';
import { Empty } from '@/components/ui/empty';
import { Group } from '@/components/ui/group';
import { Tag } from '@/components/ui/tag';
import { groupRow } from '@/components/ui/variants';
import type { LogisticsMapTrip } from '@/lib/logistics/trips';
import { useMapSurface } from '@/lib/maps/use-map-surface';
import { logisticsTripPath } from '@/lib/routing';

const c = logisticsTripsCopy;

type LocatedTrip = LogisticsMapTrip & { position: LatLng };

function locatedTrips(trips: readonly LogisticsMapTrip[]): LocatedTrip[] {
  return trips.filter((trip): trip is LocatedTrip => trip.position !== null);
}

/**
 * The general map of Logística (L7): the last known point of every trip on the
 * road, the ones with an incident or without signal highlighted. Under it the
 * same trips as a list with their last update, which is also what the screen
 * shows when the map provider has no key or fails. The page reloads its data
 * every 30 s (AutoRefresh), so this only redraws the markers and keeps the
 * zoom after the first fit.
 */
export function LogisticsTripsMap({ trips }: { trips: readonly LogisticsMapTrip[] }) {
  const container = useRef<HTMLDivElement>(null);
  const fitted = useRef(false);
  const { surface, failed, configured } = useMapSurface(container);
  const located = locatedTrips(trips);
  const withoutPosition = trips.length - located.length;

  useEffect(() => {
    if (!surface) return;
    const points = locatedTrips(trips);
    const cleanup = points.map((trip) =>
      surface.addMarker(trip.position, {
        title: c.map.positionLabel(trip.route, tripStatusLabels[trip.status]),
        highlight: trip.openIncidents > 0 || trip.delayed || trip.noSignal,
      }),
    );
    if (!fitted.current && points.length > 0) {
      surface.fitBounds(points.map((trip) => trip.position));
      fitted.current = true;
    }
    return () => {
      for (const fn of cleanup) fn();
    };
  }, [surface, trips]);

  // One tree for every state: the map surface attaches to the container once,
  // so a trip that starts during a refresh must find the same element there.
  const showMap = configured && !failed && located.length > 0;
  return (
    <div className="space-y-6">
      <div className="space-y-2">
        <div
          hidden={!showMap}
          className="relative h-96 overflow-hidden border bg-surface-high lg:h-128"
        >
          <div ref={container} className="absolute inset-0" />
        </div>
        {trips.length === 0 && <Empty title={c.map.empty} description={c.map.emptyHelp} />}
        {!showMap && located.length > 0 && (
          <p className="text-footnote text-text-dim">{c.map.unavailable}</p>
        )}
        {withoutPosition > 0 && (
          <p className="text-footnote text-text-dim" role="status">
            {c.map.withoutPosition(withoutPosition)}
          </p>
        )}
      </div>
      {trips.length > 0 && (
        <section aria-label={c.map.list} className="space-y-2">
          <Group>
            <ul>
              {trips.map((trip) => (
                <li key={trip.id} className={groupRow}>
                  <Link
                    href={logisticsTripPath(trip.id)}
                    className="flex min-h-table-row flex-wrap items-center justify-between gap-x-4 gap-y-1 px-4 py-2.5 transition-colors hover:bg-bg focus-visible:bg-bg focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-text"
                  >
                    <span className="min-w-0">
                      <span className="block text-subhead font-medium text-text">{trip.route}</span>
                      <span className="block text-meta text-text-dim">
                        {trip.carrierName}
                        {trip.plate ? ` · ${trip.plate}` : ''} ·{' '}
                        {trip.lastLocatedAt
                          ? c.lastSeen(formatDateTime(trip.lastLocatedAt))
                          : c.noPosition}
                      </span>
                    </span>
                    <span className="flex flex-wrap items-center gap-2">
                      <TripStatusBadge status={trip.status} />
                      {trip.openIncidents > 0 && (
                        <Tag tone="problem">{c.openIncidents(trip.openIncidents)}</Tag>
                      )}
                      {trip.delayed && <Tag tone="pending">{c.delayedTag}</Tag>}
                      {trip.noSignal && <Tag tone="problem">{c.noSignalTag}</Tag>}
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          </Group>
        </section>
      )}
    </div>
  );
}
