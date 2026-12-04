import { afterEach, describe, expect, it, vi } from 'vitest';

import { routeTraceKey, straightTrace, traceRoute, traceWaypoints } from './route-trace';

const point = (i: number) => ({ lat: 20 + i, lng: -100 - i });
const points = (n: number, offset = 0) => Array.from({ length: n }, (_, i) => point(i + offset));

/** A point as the Directions result gives it (google.maps.LatLng). */
const latLng = (p: { lat: number; lng: number }) => ({ lat: () => p.lat, lng: () => p.lng });

interface RouteRequest {
  origin: unknown;
  destination: unknown;
  waypoints: { location: unknown; stopover: boolean }[];
  travelMode: string;
}

/** A stand-in for the Maps JS API: `route` decides what Directions answers. */
function stubGoogle(route: (request: RouteRequest) => Promise<unknown>) {
  const calls = vi.fn(route);
  class DirectionsService {
    route(request: RouteRequest) {
      return calls(request);
    }
  }
  const importLibrary = vi.fn((name: string) =>
    name === 'routes' ? Promise.resolve({ DirectionsService }) : Promise.reject(new Error(name)),
  );
  vi.stubGlobal('google', { maps: { importLibrary, TravelMode: { DRIVING: 'DRIVING' } } });
  return { calls, importLibrary };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('traceWaypoints', () => {
  it('sends everything between the two ends', () => {
    expect(traceWaypoints(points(4))).toEqual([point(1), point(2)]);
    expect(traceWaypoints(points(2))).toEqual([]);
    expect(traceWaypoints([])).toEqual([]);
  });

  it('thins the points evenly past the limit, keeping the first and the last', () => {
    const thinned = traceWaypoints(points(12), 4);
    expect(thinned).toHaveLength(4);
    expect(thinned[0]).toEqual(point(1));
    expect(thinned.at(-1)).toEqual(point(10));
    expect(traceWaypoints(points(12), 1)).toEqual([point(6)]);
    expect(traceWaypoints(points(12), 0)).toEqual([]);
  });
});

describe('routeTraceKey', () => {
  it('is the same for the same points and changes with their order', () => {
    expect(routeTraceKey(points(3))).toBe(routeTraceKey(points(3)));
    expect(routeTraceKey(points(3))).not.toBe(routeTraceKey(points(3).reverse()));
  });
});

describe('traceRoute', () => {
  it('joins the points by straight lines when there is nothing to ask', async () => {
    const { importLibrary } = stubGoogle(() => Promise.reject(new Error('unused')));
    expect(await traceRoute([point(0)])).toEqual(straightTrace([point(0)]));
    expect((await traceRoute([])).kind).toBe('straight');
    expect(importLibrary).not.toHaveBeenCalled();
  });

  it('asks Directions for the road through the points, as pass-through waypoints', async () => {
    const road = [point(100), point(101), point(102), point(103)];
    const { calls } = stubGoogle(() =>
      Promise.resolve({ routes: [{ overview_path: road.map(latLng) }] }),
    );
    const route = points(4, 100);

    const trace = await traceRoute(route);

    expect(trace).toEqual({ kind: 'road', path: road });
    expect(calls).toHaveBeenCalledTimes(1);
    const [request] = calls.mock.calls[0] ?? [];
    expect(request?.origin).toEqual(route[0]);
    expect(request?.destination).toEqual(route[3]);
    expect(request?.waypoints).toEqual([
      { location: route[1], stopover: false },
      { location: route[2], stopover: false },
    ]);
    expect(request?.travelMode).toBe('DRIVING');
  });

  it('asks once per route: a repeated call reuses the answer (each request is billed)', async () => {
    const { calls } = stubGoogle(() =>
      Promise.resolve({ routes: [{ overview_path: points(3, 200).map(latLng) }] }),
    );
    const route = points(3, 200);

    const [first, second] = await Promise.all([traceRoute(route), traceRoute([...route])]);
    const third = await traceRoute(route);

    expect(first.kind).toBe('road');
    expect(second).toBe(first);
    expect(third).toBe(first);
    expect(calls).toHaveBeenCalledTimes(1);
    // Another route is another request.
    await traceRoute(points(3, 210));
    expect(calls).toHaveBeenCalledTimes(2);
  });

  it('falls back to straight lines when Directions refuses, and asks again the next time', async () => {
    const route = points(3, 300);
    const denied = stubGoogle(() => Promise.reject(new Error('REQUEST_DENIED')));

    expect(await traceRoute(route)).toEqual(straightTrace(route));
    expect(denied.calls).toHaveBeenCalledTimes(1);

    // A failure is not kept: once the API answers, the road is drawn.
    const allowed = stubGoogle(() =>
      Promise.resolve({ routes: [{ overview_path: route.map(latLng) }] }),
    );
    expect((await traceRoute(route)).kind).toBe('road');
    expect(allowed.calls).toHaveBeenCalledTimes(1);
  });

  it('falls back when the library does not load or the answer has no path', async () => {
    const empty = points(3, 400);
    stubGoogle(() => Promise.resolve({ routes: [] }));
    expect(await traceRoute(empty)).toEqual(straightTrace(empty));

    const missing = points(3, 410);
    vi.stubGlobal('google', {
      maps: {
        importLibrary: () => Promise.reject(new Error('routes library unavailable')),
        TravelMode: { DRIVING: 'DRIVING' },
      },
    });
    expect(await traceRoute(missing)).toEqual(straightTrace(missing));
  });
});
