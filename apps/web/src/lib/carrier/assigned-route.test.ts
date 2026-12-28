import {
  TRIP_STATUSES,
  type AssignedRoute,
  type RoadCorridor,
  type RoadRisk,
  type RoadSegment,
} from '@transport/shared';
import { describe, expect, it } from 'vitest';

import {
  assignedRouteWarnings,
  loadRouteSource,
  mapRouteOf,
  routeWarningsApply,
} from './assigned-route';

const place = (city: string, lat: number, lng: number) => ({ city, state: '', lat, lng });
const MTY = place('Monterrey', 25.6866, -100.3161);
const SAL = place('Saltillo', 25.4232, -101.0053);
const SLP = place('San Luis Potosí', 22.1565, -100.9855);
const GDL = place('Guadalajara', 20.6597, -103.3496);

function segment(id: string, from: typeof MTY, to: typeof MTY, isToll: boolean) {
  return {
    id,
    code: id,
    name: `${from.city} – ${to.city}`,
    highway: null,
    from,
    to,
    distanceKm: 100,
    isToll,
    tollCents: isToll ? 10_000 : 0,
    dataStatus: null,
  };
}

const ROUTE: AssignedRoute = {
  source: 'trip',
  corridor: { id: 'c1', code: 'MTY-GDL', name: 'MTY–GDL por Saltillo' },
  reversed: false,
  segments: [
    segment('s1', MTY, SAL, true),
    segment('s2', SAL, SLP, true),
    segment('s3', SLP, GDL, false),
  ],
  distanceKm: 300,
  tollClass: 'c5',
  tollsCents: 20_000,
  tollsMissing: false,
  assignedAt: '2026-12-03T12:00:00Z',
  acknowledgedAt: null,
  path: null,
};

describe('mapRouteOf', () => {
  const pickup = { lat: 25.7, lng: -100.3, label: 'Bodega' };
  const delivery = { lat: 20.6, lng: -103.4 };

  const mapOf = (...args: Parameters<typeof mapRouteOf>) => {
    const map = mapRouteOf(...args);
    if (!map) throw new Error('the route has no map');
    return map;
  };

  it('navigates with Waze to the delivery, and warns under the map only without a trip', () => {
    const map = mapOf(ROUTE, pickup, delivery);
    expect(new URL(map.wazeHref).searchParams.get('ll')).toBe('20.60000,-103.40000');
    expect(map.unchecked).toBe(false);
    expect(mapOf({ ...ROUTE, source: 'catalog' }, pickup, delivery).unchecked).toBe(true);
  });

  it('traces from the pickup to the delivery through the points between the segments', () => {
    const map = mapOf(ROUTE, pickup, delivery);
    expect(map.points).toEqual([
      { lat: 25.7, lng: -100.3 },
      { lat: SAL.lat, lng: SAL.lng },
      { lat: SLP.lat, lng: SLP.lng },
      { lat: 20.6, lng: -103.4 },
    ]);
    expect(map.distanceKm).toBe(300);
  });

  it('opens Google Maps with the same points as waypoints', () => {
    const url = new URL(mapOf(ROUTE, pickup, delivery).directionsHref);
    expect(url.origin + url.pathname).toBe('https://www.google.com/maps/dir/');
    expect(url.searchParams.get('origin')).toBe('25.70000,-100.30000');
    expect(url.searchParams.get('destination')).toBe('20.60000,-103.40000');
    expect(url.searchParams.get('waypoints')).toBe('25.42320,-101.00530|22.15650,-100.98550');
  });

  it('joins the two ends when the route is a single segment', () => {
    const single = { ...ROUTE, segments: [segment('s1', MTY, GDL, true)] };
    const map = mapOf(single, pickup, delivery);
    expect(map.points).toHaveLength(2);
    expect(new URL(map.directionsHref).searchParams.has('waypoints')).toBe(false);
  });

  it('follows the road of a route without a corridor, and has no map until it is drawn (X8)', () => {
    const direct: AssignedRoute = {
      ...ROUTE,
      direct: true,
      segments: [segment('t1', MTY, GDL, true)],
      path: { source: 'road', provider: 'aws', points: [MTY, SAL, SLP, GDL], tolls: null },
    };
    const map = mapOf(direct, pickup, delivery);
    expect(map.road).toEqual([MTY, SAL, SLP, GDL]);
    expect(new URL(map.directionsHref).searchParams.get('waypoints')).toBe(
      '25.42320,-101.00530|22.15650,-100.98550',
    );
    expect(mapRouteOf({ ...direct, segments: [], path: null }, pickup, delivery)).toBeNull();
  });
});

describe('loadRouteSource', () => {
  it('shows the catalog route before the trip is assigned', () => {
    expect(loadRouteSource(null)).toBe('catalog');
    expect(loadRouteSource({ status: 'pending_assignment', route: null })).toBe('catalog');
    // Cancelled before it was assigned a route: nothing was ever mandatory.
    expect(loadRouteSource({ status: 'cancelled', route: null })).toBe('catalog');
    const pending: AssignedRoute = { ...ROUTE, direct: true, segments: [], path: null };
    expect(loadRouteSource({ status: 'cancelled', route: pending })).toBe('catalog');
    expect(loadRouteSource({ status: 'assigned', route: pending })).toBe('trip');
  });

  it('shows the route saved with the trip once it is assigned, in any later status', () => {
    for (const status of ['assigned', 'in_transit', 'delivered', 'cancelled'] as const) {
      expect(loadRouteSource({ status, route: ROUTE })).toBe('trip');
    }
  });

  it('shows no mandatory route for a trip assigned without one', () => {
    expect(loadRouteSource({ status: 'assigned', route: null })).toBe('none');
    expect(loadRouteSource({ status: 'delivered', route: null })).toBe('none');
  });
});

describe('assignedRouteWarnings', () => {
  const risk = (fromHour: number, toHour: number, level: RoadRisk['level'] = 'high'): RoadRisk => ({
    id: `risk-${fromHour}-${toHour}`,
    level,
    fromHour,
    toHour,
    description: 'Asaltos reportados',
    source: 'Reporte de prueba',
    sourceUrl: null,
    observedOn: '2026-11-01',
    dataStatus: 'estimated',
  });
  /** The catalog of today: only what the warnings read of it (ids and risks). */
  const catalog = (risks: Record<string, RoadRisk[]>): RoadCorridor[] => [
    {
      segments: Object.entries(risks).map(([id, list]) => ({ id, risks: list }) as RoadSegment),
    } as RoadCorridor,
  ];
  // 06:00 in Mexico City; at 60 km/h each 100 km segment takes 1 h 40 min:
  // s1 06:00–07:40, s2 07:40–09:20, s3 09:20–11:00.
  const DEPART = '2026-12-05T12:00:00Z';

  it('warns of the stored segments crossed inside their risk band, in travel order', () => {
    const warnings = assignedRouteWarnings(
      ROUTE,
      catalog({ s3: [risk(9, 12, 'medium')], s1: [risk(5, 7)] }),
      DEPART,
    );

    expect(warnings.map((w) => [w.segmentId, w.level])).toEqual([
      ['s1', 'high'],
      ['s3', 'medium'],
    ]);
    // The stored name of the segment and the hour the truck enters it.
    expect(warnings[0]?.segmentName).toBe('Monterrey – Saltillo');
    expect(warnings[0]?.passAt).toBe('2026-12-05T12:00:00.000Z');
    expect(warnings[1]?.passAt).toBe('2026-12-05T15:20:00.000Z');
  });

  it('stays silent outside the band and for segments the route does not use', () => {
    expect(
      assignedRouteWarnings(ROUTE, catalog({ s2: [risk(22, 5)], other: [risk(0, 24)] }), DEPART),
    ).toEqual([]);
  });

  it('gives no warning for a segment the catalog no longer has, or a broken date', () => {
    expect(assignedRouteWarnings(ROUTE, [], DEPART)).toEqual([]);
    expect(assignedRouteWarnings(ROUTE, catalog({ s1: [risk(0, 24)] }), 'no-date')).toEqual([]);
  });
});

describe('routeWarningsApply', () => {
  it('keeps the warnings until the trip ends', () => {
    const ended = ['delivered', 'closed', 'cancelled'];
    // Every status of the enum: a new one must be placed on purpose.
    expect(TRIP_STATUSES.filter((status) => !routeWarningsApply(status))).toEqual(ended);
    expect(TRIP_STATUSES.filter(routeWarningsApply)).toEqual([
      'pending_assignment',
      'assigned',
      'en_route_to_pickup',
      'at_pickup',
      'loading',
      'in_transit',
      'at_delivery',
      'unloading',
    ]);
  });
});
