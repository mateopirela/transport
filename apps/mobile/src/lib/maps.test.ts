import type { AssignedRouteSegment } from '@transport/shared';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { ANDROID_APP } from '../../../../infra/src/android-app';
import {
  AMAZON_MAPS,
  amazonMapKey,
  amazonMapStyle,
  mapKeysFrom,
  mapProviderFor,
  mapShapes,
  regionFor,
  routeLine,
  sketchLine,
} from './maps';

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

  it('draws with Amazon Location on an Android with its key, before Google (X11)', () => {
    expect(mapProviderFor('android', { ios: false, android: false }, 'k')).toBe('amazon');
    expect(mapProviderFor('android', { ios: false, android: true }, 'k')).toBe('amazon');
    expect(mapProviderFor('ios', { ios: false, android: false }, 'k')).toBe('default');
  });

  it('has no map anywhere else', () => {
    expect(mapProviderFor('web', { ios: true, android: true }, 'k')).toBeNull();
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

describe('the Android map with streets (X11)', () => {
  afterEach(() => vi.unstubAllEnvs());

  it('has a key only with its own variable, whatever the backend', () => {
    vi.stubEnv('EXPO_PUBLIC_MAPS_PROVIDER', 'aws');
    vi.stubEnv('EXPO_PUBLIC_AWS_LOCATION_API_KEY_ANDROID', ' ');
    expect(amazonMapKey()).toBeNull();
    vi.stubEnv('EXPO_PUBLIC_MAPS_PROVIDER', 'google');
    vi.stubEnv('EXPO_PUBLIC_AWS_LOCATION_API_KEY_ANDROID', ' k ');
    expect(amazonMapKey()).toBe('k');
  });

  it('asks for the style of the theme, with the key', () => {
    vi.stubEnv('EXPO_PUBLIC_AWS_LOCATION_API_KEY_ANDROID', 'k');
    const style = new URL(amazonMapStyle('dark'));
    expect(style.searchParams.get('color-scheme')).toBe('Dark');
    expect(style.searchParams.get('key')).toBe('k');
  });

  it('names the app as the key expects it, to the maps host only', () => {
    expect(AMAZON_MAPS.headers).toEqual({
      'X-Android-Package': ANDROID_APP.package,
      'X-Android-Cert': ANDROID_APP.certificateFingerprint,
    });
    const match = new RegExp(AMAZON_MAPS.match, 'u');
    expect(amazonMapStyle('light')).toMatch(match);
    const host = 'maps.geo.us-east-1.amazonaws.com';
    for (const path of ['tiles/vector.basemap/5/6/13', 'glyphs/x/0-255.pbf']) {
      expect(`https://${host}/v2/${path}`).toMatch(match);
    }
    for (const other of [`http://${host}/`, `https://x.test/?u=https://${host}/`]) {
      expect(other).not.toMatch(match);
    }
  });

  const ink = { accent: 'accent', info: 'info', text: 'text', textDim: 'dim', bg: 'bg' };
  const trip = { key: 'a', origin: MTY, destination: GDL, position: null };
  const drawn = (shapes: ReturnType<typeof mapShapes>) =>
    shapes?.data.features.map((f) => [f.properties.shape, f.properties.color, f.properties.number]);

  it('draws the road first and then the positions, the ends and the numbered last position', () => {
    const shapes = mapShapes(
      [
        { ...trip, start: SALTILLO, route: [MTY, SLP, GDL], byRoad: true, trail: [MTY, SALTILLO] },
        { ...trip, key: 'b', position: SLP },
      ],
      ink,
      false,
    );
    expect(drawn(shapes)).toEqual([
      ['line', 'dim', undefined],
      ['trail', 'accent', undefined],
      ['trail', 'accent', undefined],
      ['dot', 'dim', undefined],
      ['dot', 'accent', undefined],
      ['dot', 'info', undefined],
      ['dot', 'accent', undefined],
      ['dot', 'info', undefined],
      ['dot', 'text', '2'],
    ]);
    // Longitude first, as GeoJSON takes it.
    expect(shapes?.data.features[0]?.geometry.coordinates).toEqual([
      [MTY.lng, MTY.lat],
      [SLP.lng, SLP.lat],
      [GDL.lng, GDL.lat],
    ]);
  });

  it('never joins points with a straight line: without a road there is no line (D31-E5)', () => {
    for (const route of [undefined, [MTY, GDL], [MTY, SLP, GDL]]) {
      const shapes = mapShapes(
        [{ ...trip, start: SALTILLO, route, trail: [MTY, SALTILLO, SLP] }],
        ink,
        true,
      );
      expect(shapes?.data.features.every((f) => f.geometry.type === 'Point')).toBe(true);
    }
  });

  it('makes the road the main line when it is the subject', () => {
    const shapes = mapShapes([{ ...trip, route: [MTY, SLP, GDL], byRoad: true }], ink, true);
    expect(drawn(shapes)?.[0]).toEqual(['line', 'accent', undefined]);
  });

  it('frames every point, and a single place with a least span', () => {
    const bounds = mapShapes([trip], ink, true)?.bounds ?? [];
    for (const [i, edge] of [GDL.lng, GDL.lat, MTY.lng, MTY.lat].entries()) {
      expect(bounds[i]).toBeCloseTo(edge, 6);
    }
    const [west, south, east, north] = mapShapes([{ ...trip, destination: MTY }], ink, true)
      ?.bounds ?? [0, 0, 0, 0];
    expect(east - west).toBeCloseTo(0.05, 6);
    expect(north - south).toBeCloseTo(0.05, 6);
  });

  it('leaves out impossible points, and draws nothing without any', () => {
    const nowhere = { lat: Number.NaN, lng: 0 };
    expect(drawn(mapShapes([{ ...trip, position: nowhere }], ink, true))).toHaveLength(2);
    expect(mapShapes([{ ...trip, origin: nowhere, destination: nowhere }], ink, true)).toBeNull();
    expect(mapShapes([], ink, true)).toBeNull();
  });
});
