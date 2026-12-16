import type { AssignedRouteSegment } from '@transport/shared';
import { describe, expect, it } from 'vitest';

import { mapKeysFrom, mapProviderFor, regionFor, routeLine, sketchLine } from './maps';

const MTY = { lat: 25.6866, lng: -100.3161 };
const SALTILLO = { lat: 25.4383, lng: -100.9737 };
const SLP = { lat: 22.1565, lng: -100.9855 };
const GDL = { lat: 20.6597, lng: -103.3496 };

function segment(
  id: string,
  from: { lat: number; lng: number },
  to: { lat: number; lng: number },
): AssignedRouteSegment {
  return {
    id,
    code: id,
    name: id,
    highway: null,
    from: { ...from, city: 'a', state: '' },
    to: { ...to, city: 'b', state: '' },
    distanceKm: 100,
    isToll: true,
    tollCents: 10_000,
    dataStatus: null,
  };
}

describe('the provider of the real map (T3, D31-E1)', () => {
  it('draws with Google where the build has its key', () => {
    expect(mapProviderFor('ios', { ios: true, android: false })).toBe('google');
    expect(mapProviderFor('android', { ios: false, android: true })).toBe('google');
  });

  it('falls back to the phone’s own maps on an iPhone without a key', () => {
    expect(mapProviderFor('ios', { ios: false, android: true })).toBe('default');
  });

  it('has no map on an Android without its key: the screen keeps its schematic view', () => {
    expect(mapProviderFor('android', { ios: true, android: false })).toBeNull();
  });

  it('has no map anywhere else', () => {
    expect(mapProviderFor('web', { ios: true, android: true })).toBeNull();
  });

  it('reads which keys the build has, and takes anything odd as none', () => {
    expect(mapKeysFrom({ googleMaps: { ios: true, android: false } })).toEqual({
      ios: true,
      android: false,
    });
    for (const extra of [undefined, null, 'x', {}, { googleMaps: null }, { googleMaps: 'yes' }]) {
      expect(mapKeysFrom(extra)).toEqual({ ios: false, android: false });
    }
    // Only `true` counts: a key that leaked into `extra` as text is not "has a key".
    expect(mapKeysFrom({ googleMaps: { ios: 'AIza', android: 1 } })).toEqual({
      ios: false,
      android: false,
    });
  });
});

describe('routeLine', () => {
  it('joins the pickup and the delivery when there is no assigned route', () => {
    expect(routeLine(MTY, GDL, null)).toEqual([MTY, GDL]);
  });

  it('goes through the points of the assigned route, in travel order', () => {
    const route = { segments: [segment('1', MTY, SALTILLO), segment('2', SALTILLO, SLP)] };
    expect(routeLine(MTY, GDL, route)).toEqual([MTY, SALTILLO, SLP, GDL]);
  });

  it('keeps the address of the load apart from the city point of the corridor', () => {
    const pickup = { lat: 25.7, lng: -100.3 };
    const route = { segments: [segment('1', MTY, SALTILLO)] };
    expect(routeLine(pickup, GDL, route)).toEqual([pickup, MTY, SALTILLO, GDL]);
  });

  it('drops a point that cannot be drawn', () => {
    expect(routeLine(MTY, { lat: Number.NaN, lng: 0 }, null)).toEqual([MTY]);
    expect(routeLine(MTY, { lat: 120, lng: 0 }, null)).toEqual([MTY]);
  });
});

describe('regionFor', () => {
  it('centres on the points and leaves room around them', () => {
    const region = regionFor([MTY, GDL]);
    expect(region?.latitude).toBeCloseTo((MTY.lat + GDL.lat) / 2, 6);
    expect(region?.longitude).toBeCloseTo((MTY.lng + GDL.lng) / 2, 6);
    expect(region?.latitudeDelta).toBeGreaterThan(MTY.lat - GDL.lat);
    expect(region?.longitudeDelta).toBeGreaterThan(MTY.lng - GDL.lng);
  });

  it('still shows streets around a single point', () => {
    const region = regionFor([MTY]);
    expect(region).toMatchObject({ latitude: MTY.lat, longitude: MTY.lng });
    expect(region?.latitudeDelta).toBeGreaterThan(0);
    expect(region?.longitudeDelta).toBeGreaterThan(0);
  });

  it('has no region without a valid point', () => {
    expect(regionFor([])).toBeNull();
    expect(regionFor([{ lat: Number.NaN, lng: 0 }])).toBeNull();
  });
});

describe('the detail of the schematic map (X9)', () => {
  it('keeps the shape of a road trace with a few dozen points', () => {
    const road = Array.from({ length: 5_000 }, (_, i) => ({
      lat: 20 + i / 1_000,
      lng: -100 + Math.sin(i / 400) + Math.sin(i) * 0.001,
    }));
    const line = sketchLine(road);
    expect(line.length).toBeGreaterThan(10);
    expect(line.length).toBeLessThan(120);
    expect(line[0]).toEqual(road[0]);
    expect(line.at(-1)).toEqual(road.at(-1));
  });

  it('keeps the points that bend the line and drops the ones that do not', () => {
    const middle = { lat: (MTY.lat + SALTILLO.lat) / 2, lng: (MTY.lng + SALTILLO.lng) / 2 };
    expect(sketchLine([MTY, middle, SALTILLO, GDL])).toEqual([MTY, SALTILLO, GDL]);
  });

  it('leaves out what is not a coordinate, and a short line as it is', () => {
    expect(sketchLine([MTY, { lat: Number.NaN, lng: 0 }, GDL])).toEqual([MTY, GDL]);
    expect(sketchLine([])).toEqual([]);
  });
});
