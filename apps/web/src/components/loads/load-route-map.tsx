'use client';

import {
  directionsUrl,
  formatDistance,
  isTruckPathProvider,
  loadRoadWaypoints,
  requestLoadRoad,
  roadsCopy,
  unitTypeLabels,
  wazeUrl,
  type LoadRoad,
  type UnitType,
} from '@transport/shared';
import { useEffect, useState } from 'react';

import { browserFunctionsCaller } from '@/lib/functions/browser';

import { RouteMap, type MapRoute, type RoutePoint } from './route-map';

const c = roadsCopy.preview;

/**
 * The map of a load that has no trip yet (X13, D31-E5): its road for the kind
 * of unit and the weight it asks for, asked to the server once per screen
 * (`trip-route-path`, which answers from its cache when it can), with the
 * kilometres and tolls of that estimate. Until it answers, and when it has
 * none, the map marks the ends and says so.
 */
export function LoadRouteMap({
  loadId,
  unitType,
  origin,
  destination,
  roadFactor,
  route = null,
  navigation = false,
}: {
  loadId: string;
  unitType: UnitType;
  origin: RoutePoint;
  destination: RoutePoint;
  roadFactor: number;
  /** The corridor the catalog gives the load, when there is one. */
  route?: MapRoute | null;
  /** The links to Google Maps and Waze also without a corridor (the carrier's screen). */
  navigation?: boolean;
}) {
  // undefined while it is asked for; null when there is none.
  const [answer, setAnswer] = useState<{ loadId: string; road: LoadRoad | null }>();
  useEffect(() => {
    let cancelled = false;
    void browserFunctionsCaller()
      .then((caller) => (caller ? requestLoadRoad(caller, loadId) : null))
      .catch(() => null)
      .then((road) => {
        if (!cancelled) setAnswer({ loadId, road });
      });
    return () => {
      cancelled = true;
    };
  }, [loadId]);

  const road = answer?.loadId === loadId ? answer.road : undefined;
  const shown = road ? withRoad(road, { route, origin, destination, navigation }) : route;
  return (
    <RouteMap
      origin={origin}
      destination={destination}
      roadFactor={roadFactor}
      route={shown}
      road={road?.points}
      note={
        road === undefined
          ? { text: c.loading, loading: true }
          : road === null
            ? { text: c.unavailable, loading: false }
            : null
      }
    >
      {road && (
        <div data-testid="load-road">
          <p className="text-subhead text-text tabular-nums">
            {c.summary(formatDistance(road.distanceKm), road.tolls?.cents ?? null)}
          </p>
          <p className="text-footnote text-text-dim">{c.estimatedFor(unitTypeLabels[unitType])}</p>
        </div>
      )}
    </RouteMap>
  );
}

/** The route of the screen with its road; without a corridor, one through points of the road. */
function withRoad(
  road: LoadRoad,
  {
    route,
    origin,
    destination,
    navigation,
  }: Pick<Parameters<typeof LoadRouteMap>[0], 'route' | 'origin' | 'destination' | 'navigation'>,
): MapRoute | null {
  const drawn = {
    road: road.points,
    distanceKm: road.distanceKm,
    unchecked: !isTruckPathProvider(road.provider),
  };
  if (route) return { ...route, ...drawn };
  if (!navigation) return null;
  return {
    ...drawn,
    points: [origin, destination],
    directionsHref: directionsUrl(origin, destination, null, loadRoadWaypoints(road)),
    wazeHref: wazeUrl(destination),
  };
}
