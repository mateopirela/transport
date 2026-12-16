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
  weightKg,
  hazmat,
  origin,
  destination,
  roadFactor,
  route = null,
  navigation = false,
}: {
  loadId: string;
  unitType: UnitType;
  weightKg: number;
  hazmat: boolean;
  origin: RoutePoint;
  destination: RoutePoint;
  roadFactor: number;
  /** The corridor the catalog gives the load, when there is one. */
  route?: MapRoute | null;
  /** The links to Google Maps and Waze also without a corridor (the carrier's screen). */
  navigation?: boolean;
}) {
  // undefined while it is asked for; null when there is none.
  const [answer, setAnswer] = useState<{ key: string; road: LoadRoad | null }>();
  // Everything the road depends on: a load edited while the screen is open asks again.
  const key = [
    loadId,
    origin.lat,
    origin.lng,
    destination.lat,
    destination.lng,
    unitType,
    weightKg,
    hazmat,
  ].join('|');
  useEffect(() => {
    let cancelled = false;
    void browserFunctionsCaller()
      .then((caller) => (caller ? requestLoadRoad(caller, loadId) : null))
      .catch(() => null)
      .then((road) => {
        if (!cancelled) setAnswer({ key, road });
      });
    return () => {
      cancelled = true;
    };
  }, [loadId, key]);

  const road = answer?.key === key ? answer.road : undefined;
  const shown = road ? withRoad(road, { route, origin, destination, navigation }) : route;
  return (
    <RouteMap
      origin={origin}
      destination={destination}
      roadFactor={roadFactor}
      route={shown}
      road={road?.points}
      unchecked={road ? !isTruckPathProvider(road.provider) : undefined}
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
          <p className="text-footnote text-text-dim">
            {isTruckPathProvider(road.provider)
              ? c.estimatedFor(unitTypeLabels[unitType])
              : c.estimatedWithoutTruck}
          </p>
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
