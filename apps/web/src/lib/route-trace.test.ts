import { describe, expect, it } from 'vitest';

import { routeTraceKey, straightTrace, traceRoute, traceWaypoints } from './route-trace';

const point = (i: number) => ({ lat: 20 + i, lng: -100 - i });
const points = (n: number) => Array.from({ length: n }, (_, i) => point(i));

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
    expect(await traceRoute([point(0)])).toEqual(straightTrace([point(0)]));
    expect((await traceRoute([])).kind).toBe('straight');
  });
});
