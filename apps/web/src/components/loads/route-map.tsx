'use client';

import {
  estimateRoadKm,
  formatDistance,
  loadsCopy,
  roadsCopy,
  type LatLng,
} from '@transport/shared';
import { useEffect, useRef, type ReactNode } from 'react';

import { NavigationLinks, UncheckedRouteNotice } from '@/components/carrier/truck-route';
import { useMapSurface } from '@/lib/maps/use-map-surface';

import { useRouteTrace } from './use-route-trace';

const c = loadsCopy.map;

export interface RoutePoint extends LatLng {
  label: string;
}

/** The assigned route of a load or trip, as the map draws it (D31-E1). */
export interface MapRoute {
  /** Its points in travel order (assignedRoutePoints): the ends of its segments. */
  points: readonly LatLng[];
  /** Kilometres by road, from the catalog. */
  distanceKm: number;
  /** Google Maps with the points of the corridor as waypoints (directionsUrl). */
  directionsHref: string;
  /** Waze to the delivery (wazeUrl). */
  wazeHref: string;
  /** Says here that the route does not consider the restrictions of a truck (W5). */
  unchecked?: boolean;
  /** The road trace stored with the trip (T5, assignedRoadPath); drawn as is when given. */
  road?: readonly LatLng[] | null;
}

/**
 * Route of a load: its two ends on the street map (Google's, or Amazon
 * Location's with NEXT_PUBLIC_MAPS_PROVIDER=aws) and the road between them.
 * The road is the server's (`route.road`), or Google's Directions through the
 * points of the route; without one the map marks the ends and says so, and
 * never joins them (X13). Under it, the kilometres and the links to Google
 * Maps and Waze of a route, or the estimated distance (haversine × factor).
 * Without a key, or if Maps fails, a simple diagram without streets replaces
 * the map.
 */
export function RouteMap({
  origin,
  destination,
  roadFactor,
  route = null,
  road = null,
  unchecked = route?.unchecked ?? false,
  routePending = false,
  note,
  children,
}: {
  origin: RoutePoint | null;
  destination: RoutePoint | null;
  roadFactor: number;
  route?: MapRoute | null;
  /** The road to draw when there is no route to give with it (LoadRouteMap). */
  road?: readonly LatLng[] | null;
  /** Whether what is drawn ignores the restrictions of a truck; the route's own by default. */
  unchecked?: boolean;
  /** The trip has a route still without its road (X8): the diagram does not join the ends. */
  routePending?: boolean;
  /**
   * What to say while there is no road on the map, instead of the usual line.
   * `loading` also keeps Google's Directions from
   * being asked for what the server is about to answer.
   */
  note?: { text: string; loading: boolean } | null;
  /** The figures of the road, in place of the distance (LoadRouteMap). */
  children?: ReactNode;
}) {
  const container = useRef<HTMLDivElement>(null);
  const ready = origin !== null && destination !== null;
  const hasRoute = route !== null && route.points.length > 1;
  // One map per screen (each map load is billed), created once the route exists.
  const { surface, failed, configured } = useMapSurface(container, { enabled: ready });
  const traced = useRouteTrace(surface, hasRoute && !note?.loading ? route.points : null, {
    fit: true,
    road: road ?? (hasRoute ? route.road : null),
  });

  const [oLat, oLng, oLabel] = [origin?.lat, origin?.lng, origin?.label];
  const [dLat, dLng, dLabel] = [destination?.lat, destination?.lng, destination?.label];
  useEffect(() => {
    if (!surface || oLat === undefined || oLng === undefined) return;
    if (dLat === undefined || dLng === undefined) return;
    const from = { lat: oLat, lng: oLng };
    const to = { lat: dLat, lng: dLng };
    const cleanup = [
      surface.addMarker(from, { title: oLabel }),
      surface.addMarker(to, { title: dLabel }),
    ];
    surface.fitBounds([from, to]);
    return () => {
      for (const fn of cleanup) fn();
    };
  }, [surface, oLat, oLng, oLabel, dLat, dLng, dLabel]);

  const showMap = configured && !failed && ready;
  // With something to draw, once it is known that it was not; else always.
  const noRoad = hasRoute || road ? traced === 'none' : true;
  const missing = note?.loading || noRoad ? (note?.text ?? roadsCopy.map.noRoad) : null;
  return (
    <div className="space-y-2">
      <div className="relative h-80 overflow-hidden border bg-surface-high">
        <div
          ref={container}
          className="absolute inset-0"
          hidden={!showMap}
          role={hasRoute ? 'region' : undefined}
          aria-label={hasRoute ? roadsCopy.map.label : undefined}
          data-testid={hasRoute ? 'assigned-route-map' : undefined}
          data-trace={traced ?? undefined}
        />
        {!showMap && (
          <RouteDiagram
            origin={origin}
            destination={destination}
            route={hasRoute ? route.points : undefined}
            routePending={routePending}
            caption={hasRoute ? roadsCopy.map.unavailable : undefined}
          />
        )}
      </div>
      {ready && missing && (showMap || note?.loading) && (
        <p className="px-1 text-footnote text-text-dim" role="status">
          {missing}
        </p>
      )}
      {children && <div className="space-y-1 px-1">{children}</div>}
      {ready && hasRoute && (
        <div className="space-y-1 px-1">
          {!children && (
            <p className="text-subhead text-text tabular-nums">
              {roadsCopy.distance(formatDistance(route.distanceKm))}
            </p>
          )}
          <NavigationLinks directionsHref={route.directionsHref} wazeHref={route.wazeHref} />
          {!showMap && (
            <p className="text-footnote text-text-dim">{roadsCopy.map.unavailableHint}</p>
          )}
        </div>
      )}
      {ready && unchecked && <UncheckedRouteNotice />}
      {ready && !hasRoute && !children && (
        <p className="px-1 text-subhead text-text">
          {c.estimate(formatDistance(estimateRoadKm(origin, destination, roadFactor)))}{' '}
          <span className="text-text-dim">{c.estimateHint}</span>
        </p>
      )}
    </div>
  );
}

/**
 * Map placeholder, without streets: both points placed by their coordinates, joined by a
 * dashed line (through the points of the assigned route when given, D31-E1),
 * plus the unit's trail and last point when given (B15).
 */
export function RouteDiagram({
  origin,
  destination,
  trail = [],
  route = [],
  routePending = false,
  caption = c.unavailable,
}: {
  origin: RoutePoint | null;
  destination: RoutePoint | null;
  trail?: readonly LatLng[];
  /** The points of the assigned route, in travel order. */
  route?: readonly LatLng[];
  /** Its road is not drawn yet (X8): the two ends are not joined. */
  routePending?: boolean;
  caption?: string;
}) {
  if (!origin || !destination) {
    return (
      <p className="flex h-full items-center justify-center px-6 text-center text-subhead text-text-dim">
        {c.pickPlaces}
      </p>
    );
  }
  // Project every point (route and trail) into a 100×60 box with a margin,
  // keeping north up and the aspect.
  const points = [origin, destination, ...trail, ...route];
  const lngs = points.map((p) => p.lng);
  const lats = points.map((p) => p.lat);
  const [minLng, maxLng] = [Math.min(...lngs), Math.max(...lngs)];
  const [minLat, maxLat] = [Math.min(...lats), Math.max(...lats)];
  const span = Math.max(maxLng - minLng, maxLat - minLat, 0.01);
  const midLng = (minLng + maxLng) / 2;
  const midLat = (minLat + maxLat) / 2;
  const project = (p: LatLng) => ({
    x: 50 + ((p.lng - midLng) / span) * 70,
    y: 30 - ((p.lat - midLat) / span) * 42,
  });
  const a = project(origin);
  const b = project(destination);
  const path = trail.map(project);
  const corridor = route.map(project);
  const last = path.at(-1);
  return (
    <figure className="flex h-full flex-col">
      <svg viewBox="0 0 100 60" className="flex-1" role="img" aria-label={caption}>
        {corridor.length > 1 ? (
          <>
            <polyline
              points={corridor.map((p) => `${p.x},${p.y}`).join(' ')}
              fill="none"
              className="stroke-accent"
              strokeWidth="0.8"
              strokeDasharray="2 1.5"
            />
            {corridor.slice(1, -1).map((p, index) => (
              <circle key={index} cx={p.x} cy={p.y} r="0.9" className="fill-accent" />
            ))}
          </>
        ) : routePending ? null : (
          <line
            x1={a.x}
            y1={a.y}
            x2={b.x}
            y2={b.y}
            className="stroke-accent"
            strokeWidth="0.8"
            strokeDasharray="2 1.5"
          />
        )}
        {path.length > 1 && (
          <polyline
            points={path.map((p) => `${p.x},${p.y}`).join(' ')}
            fill="none"
            className="stroke-text"
            strokeWidth="0.9"
          />
        )}
        {[
          { point: a, label: origin.label },
          { point: b, label: destination.label },
        ].map(({ point, label }, index) => (
          <g key={index}>
            <circle cx={point.x} cy={point.y} r="1.8" className="fill-text" />
            <text
              x={point.x}
              y={point.y - 3}
              textAnchor="middle"
              fontSize="3.2"
              className="fill-text"
            >
              {label}
            </text>
          </g>
        ))}
        {last && <circle cx={last.x} cy={last.y} r="2" className="fill-accent" />}
      </svg>
      <figcaption className="pb-2 text-center text-caption text-text-dim">{caption}</figcaption>
    </figure>
  );
}
