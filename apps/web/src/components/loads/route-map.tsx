'use client';

import {
  estimateRoadKm,
  formatDistance,
  loadsCopy,
  roadsCopy,
  type LatLng,
} from '@transport/shared';
import { ExternalLink } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';

import { googleMapId, googleMapsKey, loadGoogleMaps } from '@/lib/google-maps';
import { textLink } from '@/components/page-section';
import { mapColors } from '@/lib/map-colors';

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
  /** The road trace stored with the trip (T5, assignedRoadPath); drawn as is when given. */
  road?: readonly LatLng[] | null;
}

/**
 * Route preview: origin and destination on a Google map. With an assigned
 * route (T2, D31-E1) the map draws its trace by road (Directions through the
 * ends of its segments; those points joined by straight lines when that API
 * is not active), its kilometres from the catalog and "Abrir en Google
 * Maps". Without one, a geodesic line and the estimated road distance
 * (haversine × factor). Without a key, or if Maps fails, a simple diagram
 * replaces the map.
 */
export function RouteMap({
  origin,
  destination,
  roadFactor,
  route = null,
}: {
  origin: RoutePoint | null;
  destination: RoutePoint | null;
  roadFactor: number;
  route?: MapRoute | null;
}) {
  const key = googleMapsKey();
  const container = useRef<HTMLDivElement>(null);
  const [map, setMap] = useState<google.maps.Map | null>(null);
  const [failed, setFailed] = useState(false);
  const ready = origin !== null && destination !== null;
  const hasRoute = route !== null && route.points.length > 1;
  const traced = useRouteTrace(map, hasRoute ? route.points : null, {
    fit: true,
    road: hasRoute ? route.road : null,
  });

  // One map per screen (each map load is billed), created once the route exists.
  useEffect(() => {
    if (!key || !ready || map) return;
    let cancelled = false;
    loadGoogleMaps(key)
      .then(() => google.maps.importLibrary('maps'))
      .then(({ Map }) => {
        if (cancelled || !container.current) return;
        setMap(
          new Map(container.current, {
            mapId: googleMapId(),
            disableDefaultUI: true,
            zoomControl: true,
            gestureHandling: 'cooperative',
          }),
        );
      })
      .catch(() => {
        if (!cancelled) setFailed(true);
      });
    return () => {
      cancelled = true;
    };
  }, [key, ready, map]);

  const [oLat, oLng, oLabel] = [origin?.lat, origin?.lng, origin?.label];
  const [dLat, dLng, dLabel] = [destination?.lat, destination?.lng, destination?.label];
  useEffect(() => {
    if (!map || oLat === undefined || oLng === undefined) return;
    if (dLat === undefined || dLng === undefined) return;
    let cancelled = false;
    const cleanup: (() => void)[] = [];
    google.maps
      .importLibrary('marker')
      .then(({ AdvancedMarkerElement }) => {
        if (cancelled) return;
        const from = { lat: oLat, lng: oLng };
        const to = { lat: dLat, lng: dLng };
        for (const [position, title] of [
          [from, oLabel],
          [to, dLabel],
        ] as const) {
          const marker = new AdvancedMarkerElement({ map, position, title });
          cleanup.push(() => (marker.map = null));
        }
        // The assigned route draws its own trace (useRouteTrace).
        if (!hasRoute) {
          const line = new google.maps.Polyline({
            map,
            path: [from, to],
            geodesic: true,
            strokeColor: mapColors.route,
            strokeWeight: 4,
          });
          cleanup.push(() => line.setMap(null));
        }
        map.fitBounds(new google.maps.LatLngBounds(from).extend(to), 48);
      })
      .catch(() => {
        if (!cancelled) setFailed(true);
      });
    return () => {
      cancelled = true;
      for (const fn of cleanup) fn();
    };
  }, [map, oLat, oLng, oLabel, dLat, dLng, dLabel, hasRoute]);

  const showMap = Boolean(key) && !failed && ready;
  return (
    <div className="space-y-2">
      <div
        className={`relative overflow-hidden border bg-surface-high ${hasRoute ? 'h-80' : 'h-64'}`}
      >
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
            caption={hasRoute ? roadsCopy.map.unavailable : undefined}
          />
        )}
      </div>
      {ready && hasRoute && (
        <div className="space-y-1 px-1">
          <p className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 text-subhead text-text">
            <span className="tabular-nums">
              {roadsCopy.distance(formatDistance(route.distanceKm))}
            </span>
            <a
              href={route.directionsHref}
              target="_blank"
              rel="noreferrer"
              className={`inline-flex items-center gap-1 ${textLink}`}
            >
              {roadsCopy.map.openGoogleMaps}
              <ExternalLink aria-hidden className="size-3.5" />
            </a>
          </p>
          {!showMap && (
            <p className="text-footnote text-text-dim">{roadsCopy.map.unavailableHint}</p>
          )}
          {showMap && traced === 'straight' && (
            <p className="text-footnote text-text-dim">{roadsCopy.map.straightLines}</p>
          )}
        </div>
      )}
      {ready && !hasRoute && (
        <p className="px-1 text-subhead text-text">
          {c.estimate(formatDistance(estimateRoadKm(origin, destination, roadFactor)))}{' '}
          <span className="text-text-dim">{c.estimateHint}</span>
        </p>
      )}
    </div>
  );
}

/**
 * Map placeholder: both points placed by their coordinates, joined by a
 * dashed line (through the points of the assigned route when given, D31-E1),
 * plus the unit's trail and last point when given (B15).
 */
export function RouteDiagram({
  origin,
  destination,
  trail = [],
  route = [],
  caption = c.unavailable,
}: {
  origin: RoutePoint | null;
  destination: RoutePoint | null;
  trail?: readonly LatLng[];
  /** The points of the assigned route, in travel order. */
  route?: readonly LatLng[];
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
        ) : (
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
