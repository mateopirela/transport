// The assigned route of a trip (T1, D31-E1): reading a `trip_routes` row,
// the same shape from the catalog, its points for the map and the navigation,
// and when the operator still has to confirm it.
import { describe, expect, it } from 'vitest';

import { directionsUrl } from '../carrier-loads';
import { roadsCopy, tollsAmount } from '../copy/roads';
import {
  assignedRouteFromSuggestion,
  assignedRoutePoints,
  assignedRouteTollSegments,
  assignedRouteWaypoints,
  isRouteAcknowledgementRequiredError,
  isRouteAvailable,
  isTruckRoute,
  MAX_DIRECTIONS_WAYPOINTS,
  parseAssignedRoute,
  pointsAlongPath,
  ROUTE_ACKNOWLEDGEMENT_REQUIRED_MESSAGE,
  routeAcknowledgementError,
  routeAcknowledgementPending,
  TRIP_ROUTE_SELECT,
  type AssignedRoute,
} from './assigned';
import type { RoadCorridor, RoadSegment } from './catalog';
import { encodePolyline } from './route-path';
import { suggestRoute, type SuggestedRoute } from './suggest';

const MTY = { city: 'Monterrey', state: 'Nuevo León', lat: 25.6866, lng: -100.3161 };
const SAL = { city: 'Saltillo', state: 'Coahuila', lat: 25.4383, lng: -100.9737 };
const SLP = { city: 'San Luis Potosí', state: 'San Luis Potosí', lat: 22.1565, lng: -100.9855 };
const GDL = { city: 'Guadalajara', state: 'Jalisco', lat: 20.6597, lng: -103.3496 };

/** A segment as assign_trip stores it (trip_route_plan). */
const stored = (
  code: string,
  from: typeof MTY,
  to: typeof MTY,
  distanceKm: number,
  isToll: boolean,
  tollCents: number | null,
) => ({
  id: `00000000-0000-4000-8000-${code.padStart(12, '0')}`,
  code,
  name: `${from.city} – ${to.city}`,
  highway: '57',
  from,
  to,
  distanceKm,
  isToll,
  tollCents,
  dataStatus: 'estimated',
});

/** A row of trip_routes as PostgREST answers it (numeric and bigint may be strings). */
const row = {
  trip_id: '11111111-1111-4111-8111-111111111111',
  corridor_id: '22222222-2222-4222-8222-222222222222',
  corridor_code: 'MTY-GDL-SLP',
  corridor_name: 'MTY–GDL por Saltillo y San Luis Potosí',
  reversed: false,
  distance_km: '971.0',
  toll_class: 'c5',
  tolls_cents: 74800,
  tolls_missing: true,
  segments: [
    stored('1', MTY, SAL, 93, true, null),
    stored('2', SAL, SLP, 482, true, 30600),
    stored('3', SLP, GDL, 396, false, 0),
  ],
  assigned_at: '2026-12-03T18:00:00+00:00',
  acknowledged_at: null,
};

describe('parseAssignedRoute', () => {
  it('reads the route stored with the trip', () => {
    const route = parseAssignedRoute(row);
    expect(route).toMatchObject({
      source: 'trip',
      corridor: { id: row.corridor_id, code: 'MTY-GDL-SLP', name: row.corridor_name },
      reversed: false,
      distanceKm: 971,
      tollClass: 'c5',
      tollsCents: 74800,
      tollsMissing: true,
      assignedAt: '2026-12-03T18:00:00+00:00',
      acknowledgedAt: null,
    });
    expect(route?.segments.map((s) => [s.code, s.isToll, s.tollCents, s.distanceKm])).toEqual([
      ['1', true, null, 93],
      ['2', true, 30600, 482],
      ['3', false, 0, 396],
    ]);
    expect(route?.segments[0]?.from).toEqual(MTY);
    expect(route?.segments[0]?.dataStatus).toBe('estimated');
  });

  it('keeps the confirmation and the direction', () => {
    const route = parseAssignedRoute({
      ...row,
      reversed: true,
      tolls_cents: '74800',
      distance_km: 971,
      acknowledged_at: '2026-12-03T19:00:00+00:00',
    });
    expect(route?.reversed).toBe(true);
    expect(route?.tollsCents).toBe(74800);
    expect(route?.acknowledgedAt).toBe('2026-12-03T19:00:00+00:00');
  });

  it('treats a segment that does not charge as free, whatever its toll says', () => {
    const route = parseAssignedRoute({
      ...row,
      segments: [{ ...stored('1', MTY, GDL, 900, false, null), highway: null, dataStatus: 'x' }],
    });
    expect(route?.segments[0]).toMatchObject({ tollCents: 0, highway: null, dataStatus: null });
  });

  it.each([
    ['nothing', null],
    ['not a row', 'ruta'],
    ['no segments', { ...row, segments: [] }],
    ['segments that are not a list', { ...row, segments: {} }],
    ['an unknown toll class', { ...row, toll_class: 'c12' }],
    ['no corridor', { ...row, corridor_code: '' }],
    ['no distance', { ...row, distance_km: 'mucho' }],
    ['no tolls', { ...row, tolls_cents: null }],
    ['a blank distance', { ...row, distance_km: ' ' }],
    ['an infinite distance', { ...row, distance_km: Number.POSITIVE_INFINITY }],
    [
      'a segment without a point',
      { ...row, segments: [{ ...row.segments[0], to: { city: 'X' } }] },
    ],
    [
      'a segment out of the map',
      { ...row, segments: [{ ...row.segments[0], from: { ...MTY, lat: 120 } }] },
    ],
    [
      'a segment without a place',
      { ...row, segments: [{ ...row.segments[0], from: 'Monterrey' }] },
    ],
    ['a segment without length', { ...row, segments: [{ ...row.segments[0], distanceKm: 0 }] }],
    ['a segment that is not an object', { ...row, segments: [row.segments[0], 7] }],
  ])('answers null for %s: a broken route is never shown as whole', (_label, value) => {
    expect(parseAssignedRoute(value)).toBeNull();
  });

  it('selects every column it reads', () => {
    for (const column of Object.keys(row)) expect(TRIP_ROUTE_SELECT).toContain(column);
    expect(TRIP_ROUTE_SELECT).not.toContain('acknowledged_by');
  });
});

describe('assignedRouteFromSuggestion (the load detail, before the trip exists)', () => {
  const segment = (id: string, from: typeof MTY, to: typeof MTY, km: number): RoadSegment => ({
    id,
    code: id.toUpperCase(),
    name: `${from.city} – ${to.city}`,
    highway: null,
    from,
    to,
    distanceKm: km,
    isToll: id === 'b',
    source: 'Estimado',
    sourceUrl: null,
    sourceDate: '2026-10-20',
    dataStatus: 'estimated',
    tolls:
      id === 'b'
        ? [
            {
              vehicleClass: 'c5',
              amountCents: 30600,
              source: 'CAPUFE',
              sourceUrl: null,
              validFrom: '2026-04-13',
              dataStatus: 'estimated',
            },
          ]
        : [],
    risks: [],
  });
  const corridor: RoadCorridor = {
    id: 'k1',
    code: 'MTY-GDL-SLP',
    name: 'MTY–GDL por Saltillo y San Luis Potosí',
    bidirectional: true,
    origin: { ...MTY, radiusKm: 60 },
    destination: { ...GDL, radiusKm: 60 },
    segments: [
      segment('a', MTY, SAL, 93),
      segment('b', SAL, SLP, 482),
      segment('c', SLP, GDL, 396),
    ],
  };
  const suggest = (origin: typeof MTY, destination: typeof MTY) =>
    suggestRoute({
      origin,
      destination,
      departAt: '2026-12-04T14:00:00Z',
      axleCount: 5,
      corridors: [corridor],
    }) as SuggestedRoute;

  it('gives the catalog route the shape of an assigned one, with its points', () => {
    const route = assignedRouteFromSuggestion(suggest(MTY, GDL), [corridor]);
    expect(route).toMatchObject({
      source: 'catalog',
      corridor: { id: 'k1', code: 'MTY-GDL-SLP' },
      reversed: false,
      distanceKm: 971,
      tollClass: 'c5',
      tollsCents: 30600,
      tollsMissing: false,
      assignedAt: null,
      acknowledgedAt: null,
    });
    expect(route?.segments.map((s) => `${s.from.city}>${s.to.city}`)).toEqual([
      'Monterrey>Saltillo',
      'Saltillo>San Luis Potosí',
      'San Luis Potosí>Guadalajara',
    ]);
  });

  it('runs the points backwards on the way back', () => {
    const route = assignedRouteFromSuggestion(suggest(GDL, MTY), [corridor]);
    expect(route?.reversed).toBe(true);
    expect(route?.segments.map((s) => `${s.from.city}>${s.to.city}`)).toEqual([
      'Guadalajara>San Luis Potosí',
      'San Luis Potosí>Saltillo',
      'Saltillo>Monterrey',
    ]);
    expect(assignedRoutePoints(route ?? { segments: [] })[0]).toEqual({
      lat: GDL.lat,
      lng: GDL.lng,
    });
  });

  it('answers null when the corridor or one of its segments left the catalog', () => {
    const suggestion = suggest(MTY, GDL);
    expect(assignedRouteFromSuggestion(suggestion, [])).toBeNull();
    expect(
      assignedRouteFromSuggestion(suggestion, [
        { ...corridor, segments: corridor.segments.slice(0, 2) },
      ]),
    ).toBeNull();
    expect(assignedRouteFromSuggestion({ ...suggestion, segments: [] }, [corridor])).toBeNull();
  });
});

describe('the points of the route', () => {
  const route = parseAssignedRoute(row) as AssignedRoute;

  it('joins where the first segment starts and where each one ends', () => {
    expect(assignedRoutePoints(route)).toEqual(
      [MTY, SAL, SLP, GDL].map(({ lat, lng }) => ({ lat, lng })),
    );
  });

  it('keeps a gap between two segments that do not touch', () => {
    const gap = parseAssignedRoute({
      ...row,
      segments: [stored('1', MTY, SAL, 93, false, 0), stored('3', SLP, GDL, 396, false, 0)],
    }) as AssignedRoute;
    expect(assignedRoutePoints(gap)).toHaveLength(4);
  });

  it('gives the navigation the points between the ends', () => {
    expect(assignedRouteWaypoints(route)).toEqual([SAL, SLP].map(({ lat, lng }) => ({ lat, lng })));
    const url = new URL(directionsUrl(MTY, GDL, null, assignedRouteWaypoints(route)));
    expect(url.searchParams.get('origin')).toBe('25.68660,-100.31610');
    expect(url.searchParams.get('waypoints')).toBe('25.43830,-100.97370|22.15650,-100.98550');
    expect(url.searchParams.get('destination')).toBe('20.65970,-103.34960');
  });

  it('thins a long route evenly to what the navigation accepts', () => {
    // 21 points, 0.2° of latitude apart: P0 … P20.
    const point = (i: number) => ({ city: `P${i}`, state: 'X', lat: 20 + i * 0.2, lng: -100 });
    const long = parseAssignedRoute({
      ...row,
      segments: Array.from({ length: 20 }, (_, i) =>
        stored(String(i + 1), point(i), point(i + 1), 20, false, 0),
      ),
    }) as AssignedRoute;
    const waypoints = assignedRouteWaypoints(long);
    expect(waypoints).toHaveLength(MAX_DIRECTIONS_WAYPOINTS);
    expect(waypoints[0]).toEqual({ lat: point(1).lat, lng: -100 });
    expect(waypoints.at(-1)).toEqual({ lat: point(19).lat, lng: -100 });
    expect(waypoints.map((p) => p.lat)).toEqual(
      [...waypoints.map((p) => p.lat)].sort((a, b) => a - b),
    );
    expect(assignedRouteWaypoints(long, 1)).toEqual([{ lat: point(10).lat, lng: -100 }]);
    expect(assignedRouteWaypoints(long, 0)).toEqual([]);
  });

  it('counts the segments that charge and the free ones', () => {
    expect(assignedRouteTollSegments(route)).toEqual({ toll: 2, free: 1 });
    expect(roadsCopy.segmentsSummary(2, 1)).toBe('3 tramos: 2 de cuota y 1 libre');
    expect(roadsCopy.segmentsSummary(1, 0)).toBe('1 tramo de cuota');
    expect(roadsCopy.segmentsSummary(0, 2)).toBe('2 tramos libres');
    expect(roadsCopy.segmentKind(true)).toBe('Cuota');
    expect(roadsCopy.segmentKind(false)).toBe('Libre');
    expect(tollsAmount(route)).toMatch(/^desde \$748/u);
  });
});

describe('the confirmation of the operator', () => {
  const route = parseAssignedRoute(row) as AssignedRoute;

  it('is pending for a stored route nobody confirmed, before leaving', () => {
    expect(routeAcknowledgementPending(route, 'assigned')).toBe(true);
  });

  it('asks for nothing once confirmed, under way, without a route or for a catalog route', () => {
    expect(
      routeAcknowledgementPending({ ...route, acknowledgedAt: '2026-12-03T19:00:00Z' }, 'assigned'),
    ).toBe(false);
    expect(routeAcknowledgementPending(route, 'en_route_to_pickup')).toBe(false);
    expect(routeAcknowledgementPending(route, 'pending_assignment')).toBe(false);
    expect(routeAcknowledgementPending(null, 'assigned')).toBe(false);
    expect(routeAcknowledgementPending(undefined, 'assigned')).toBe(false);
    expect(routeAcknowledgementPending({ ...route, source: 'catalog' }, 'assigned')).toBe(false);
  });

  it('recognizes the refusal of the departure', () => {
    expect(isRouteAcknowledgementRequiredError(ROUTE_ACKNOWLEDGEMENT_REQUIRED_MESSAGE)).toBe(true);
    expect(isRouteAcknowledgementRequiredError('trip documents are missing: carta_porte')).toBe(
      false,
    );
    expect(isRouteAcknowledgementRequiredError(null)).toBe(false);
  });

  it('maps the errors of acknowledge_trip_route', () => {
    expect(routeAcknowledgementError('the trip has no assigned route')).toBe('none');
    expect(
      routeAcknowledgementError('cannot acknowledge the route of a trip in status at_pickup'),
    ).toBe('started');
    expect(routeAcknowledgementError('trip not found')).toBe('notFound');
    expect(routeAcknowledgementError('boom')).toBeNull();
    expect(routeAcknowledgementError(undefined)).toBeNull();
    expect(Object.keys(roadsCopy.acknowledge.errors)).toEqual(
      expect.arrayContaining(['none', 'started', 'notFound', 'generic']),
    );
  });
});

describe('who drew the trace (W5, D31-E3)', () => {
  const at = '2026-12-10T18:00:00+00:00';
  const traced = (over: Record<string, unknown>) =>
    parseAssignedRoute({
      ...row,
      path_source: 'road',
      path_polyline: encodePolyline([MTY, SLP, GDL]),
      ...over,
    });

  it("only HERE's is a truck's, with its tolls and their date", () => {
    const here = traced({ path_provider: 'here', path_tolls_cents: '74800', path_tolls_at: at });
    expect(here?.path).toMatchObject({ provider: 'here', tolls: { cents: 74800, at } });
    expect(isTruckRoute(here)).toBe(true);
    expect(traced({ path_provider: 'here', path_tolls_cents: null })?.path?.tolls).toBeNull();
  });

  it('says whether the unit had real dimensions (X6)', () => {
    const typical = { axles: 5, kind: 'rigid' };
    const measured = { ...typical, heightCm: 398 };
    expect(traced({ path_provider: 'here', path_truck: typical })?.path?.measured).toBe(false);
    expect(traced({ path_provider: 'here', path_truck: measured })?.path?.measured).toBe(true);
    expect(traced({ path_provider: 'aws', path_truck: measured })?.path?.measured).toBe(true);
    expect(traced({ path_provider: 'google', path_truck: measured })?.path?.measured).toBe(false);
  });

  it("Amazon Location's is a truck's too, with its tolls (AWS2)", () => {
    const aws = traced({ path_provider: 'aws', path_tolls_cents: 74800, path_tolls_at: at });
    expect(aws?.path).toMatchObject({ provider: 'aws', tolls: { cents: 74800, at } });
    expect(isTruckRoute(aws)).toBe(true);
  });

  it.each([
    ["Google's", { path_provider: 'google' }],
    ['one that does not say', {}],
    ['one of an unknown provider', { path_provider: 'otro' }],
  ])('%s is not, nor keeps tolls', (_, over) => {
    const route = traced({ ...over, path_tolls_cents: 1, path_tolls_at: at });
    expect(route?.path).toMatchObject({ source: 'road', provider: 'google', tolls: null });
    expect(isTruckRoute(route)).toBe(false);
  });

  it('nor the approximate one, the one of the catalog or none', () => {
    const route = traced({ path_source: 'approximate', path_provider: 'here' });
    expect(route?.path?.provider).toBeNull();
    for (const other of [route, parseAssignedRoute(row), null, undefined]) {
      expect(isTruckRoute(other)).toBe(false);
    }
  });

  it('says the tolls of HERE with their source and date', () => {
    expect(roadsCopy.truck.tolls(74_800, at)).toMatch(/^Casetas según HERE: \$748 · 10/u);
    expect(roadsCopy.truck.tolls(74_800, at, 'aws')).toMatch(
      /^Casetas según Amazon Location: \$748 · 10/u,
    );
  });
});

describe('a route without a corridor (X8, D31-E4)', () => {
  /** As assign_trip stores it: the trip's own id, and nothing to follow yet. */
  const pendingRow = {
    ...row,
    corridor_id: row.trip_id,
    corridor_code: 'DIRECT',
    corridor_name: 'Monterrey → Guadalajara',
    distance_km: null,
    tolls_cents: 0,
    segments: [],
    path_source: 'approximate',
    path_polyline: encodePolyline([MTY, GDL]),
  };
  const road = [MTY, SAL, SLP, GDL];
  /** Once trip-route-path stored its road. */
  const roadRow = {
    ...pendingRow,
    distance_km: '812.4',
    tolls_cents: 123_400,
    tolls_missing: false,
    segments: [{ ...stored('1', MTY, GDL, 812.4, true, 123_400), highway: null }],
    path_source: 'road',
    path_provider: 'aws',
    path_polyline: encodePolyline(road),
    path_tolls_cents: 123_400,
    path_tolls_at: '2026-12-15T18:00:00+00:00',
  };

  it('has nothing to draw, navigate nor confirm until its road is there', () => {
    const route = parseAssignedRoute(pendingRow);
    expect(route).toMatchObject({ direct: true, segments: [], distanceKm: 0, path: null });
    expect(isRouteAvailable(route)).toBe(false);
    expect(routeAcknowledgementPending(route, 'assigned')).toBe(false);
    expect(route && assignedRouteWaypoints(route)).toEqual([]);
  });

  it('is mandatory like any other once it is', () => {
    const route = parseAssignedRoute(roadRow);
    expect(route).toMatchObject({ direct: true, distanceKm: 812.4, tollsCents: 123_400 });
    expect(isRouteAvailable(route)).toBe(true);
    expect(isTruckRoute(route)).toBe(true);
    expect(routeAcknowledgementPending(route, 'assigned')).toBe(true);
  });

  it('a corridor is available with or without a road', () => {
    const route = parseAssignedRoute(row);
    expect(route?.direct).toBeUndefined();
    expect(isRouteAvailable(route)).toBe(true);
    expect(isRouteAvailable(null)).toBe(false);
  });

  it('a road that does not decode is not there', () => {
    const route = parseAssignedRoute({ ...roadRow, path_polyline: '~' });
    expect(isRouteAvailable(route)).toBe(false);
  });

  it('navigates through points of its road, within what the URL takes', () => {
    const line = Array.from({ length: 200 }, (_, i) => ({ lat: 25 - i / 50, lng: -100 }));
    const route = parseAssignedRoute({ ...roadRow, path_polyline: encodePolyline(line) });
    if (!route) throw new Error('no route');
    const via = assignedRouteWaypoints(route);
    expect(via).toHaveLength(MAX_DIRECTIONS_WAYPOINTS);
    expect(via[4]?.lat).toBeCloseTo(23, 1);
    const url = new URL(directionsUrl(MTY, GDL, null, via));
    expect(url.searchParams.get('waypoints')?.split('|')).toHaveLength(MAX_DIRECTIONS_WAYPOINTS);
  });

  it('takes the points at even distances, whatever the detail of each stretch', () => {
    const detailed = Array.from({ length: 50 }, (_, i) => ({ lat: 20 + i / 1000, lng: -100 }));
    const line = [...detailed, ...[21, 22, 23, 24].map((lat) => ({ lat, lng: -100 }))];
    expect(pointsAlongPath(line, 3).map((p) => p.lat)).toEqual([21, 22, 23]);
    expect(pointsAlongPath(line, 0)).toEqual([]);
    expect(pointsAlongPath([MTY, GDL], 9)).toEqual([]);
    expect(pointsAlongPath([], 9)).toEqual([]);
  });

  it('carries the version of the road the operator confirms', () => {
    const drawnAt = '2026-12-15T18:00:05.123456+00:00';
    expect(parseAssignedRoute({ ...roadRow, path_drawn_at: drawnAt })?.path?.drawnAt).toBe(drawnAt);
    expect(parseAssignedRoute(roadRow)?.path).not.toHaveProperty('drawnAt');
    expect(routeAcknowledgementError('the assigned route changed since it was read')).toBe(
      'changed',
    );
  });
});
