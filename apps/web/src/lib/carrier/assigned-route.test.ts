import type { AssignedRoute } from '@transport/shared';
import { describe, expect, it } from 'vitest';

import { loadRouteSource, mapRouteOf } from './assigned-route';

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
};

describe('mapRouteOf', () => {
  const pickup = { lat: 25.7, lng: -100.3, label: 'Bodega' };
  const delivery = { lat: 20.6, lng: -103.4 };

  it('traces from the pickup to the delivery through the points between the segments', () => {
    const map = mapRouteOf(ROUTE, pickup, delivery);
    expect(map.points).toEqual([
      { lat: 25.7, lng: -100.3 },
      { lat: SAL.lat, lng: SAL.lng },
      { lat: SLP.lat, lng: SLP.lng },
      { lat: 20.6, lng: -103.4 },
    ]);
    expect(map.distanceKm).toBe(300);
  });

  it('opens Google Maps with the same points as waypoints', () => {
    const url = new URL(mapRouteOf(ROUTE, pickup, delivery).directionsHref);
    expect(url.origin + url.pathname).toBe('https://www.google.com/maps/dir/');
    expect(url.searchParams.get('origin')).toBe('25.70000,-100.30000');
    expect(url.searchParams.get('destination')).toBe('20.60000,-103.40000');
    expect(url.searchParams.get('waypoints')).toBe('25.42320,-101.00530|22.15650,-100.98550');
  });

  it('joins the two ends when the route is a single segment', () => {
    const single = { ...ROUTE, segments: [segment('s1', MTY, GDL, true)] };
    const map = mapRouteOf(single, pickup, delivery);
    expect(map.points).toHaveLength(2);
    expect(new URL(map.directionsHref).searchParams.has('waypoints')).toBe(false);
  });
});

describe('loadRouteSource', () => {
  it('shows the catalog route before the trip is assigned', () => {
    expect(loadRouteSource(null)).toBe('catalog');
    expect(loadRouteSource({ status: 'pending_assignment', route: null })).toBe('catalog');
    // Cancelled before it was assigned a route: nothing was ever mandatory.
    expect(loadRouteSource({ status: 'cancelled', route: null })).toBe('catalog');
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
