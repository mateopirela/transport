import { describe, expect, it } from 'vitest';

import {
  decodePolyline,
  deviationThresholdKm,
  distanceToPathM,
  encodePolyline,
  isValidDeviationKm,
  openRouteDeviation,
  parseDeviationKm,
  parseRouteDeviation,
  parseRouteDeviations,
  ROUTE_DEVIATION_IDLE,
  routeDeviationStep,
  type RouteDeviation,
} from './route-path';

describe('encoded polylines', () => {
  it("decodes Google's documented example", () => {
    expect(decodePolyline('_p~iF~ps|U_ulLnnqC_mqNvxq`@')).toEqual([
      { lat: 38.5, lng: -120.2 },
      { lat: 40.7, lng: -120.95 },
      { lat: 43.252, lng: -126.453 },
    ]);
  });

  it('round-trips points at 5 decimals', () => {
    const points = [
      { lat: 25.6866, lng: -100.3161 },
      { lat: 23.1, lng: -102 },
      { lat: 20.6597, lng: -103.3496 },
    ];
    expect(decodePolyline(encodePolyline(points))).toEqual(points);
  });

  it('refuses malformed input', () => {
    expect(decodePolyline('~')).toBeNull();
    expect(decodePolyline('_p~iF~ps|U_ulL')).toBeNull();
    expect(decodePolyline('ab c')).toBeNull();
  });

  it('an empty line encodes to an empty string', () => {
    expect(encodePolyline([])).toBe('');
  });
});

describe('distanceToPathM', () => {
  const path = [
    { lat: 25, lng: -100 },
    { lat: 25, lng: -101 },
  ];

  it('is zero on the line and Infinity without one', () => {
    expect(distanceToPathM({ lat: 25, lng: -100.5 }, path)).toBeLessThan(1);
    expect(distanceToPathM({ lat: 25, lng: -100.5 }, [])).toBe(Infinity);
  });

  it('measures across the line (0.1° of latitude ≈ 11.1 km)', () => {
    expect(distanceToPathM({ lat: 25.1, lng: -100.5 }, path)).toBeCloseTo(11_120, -2);
  });

  it('measures to the nearest end beyond the line', () => {
    expect(distanceToPathM({ lat: 25, lng: -99.9 }, path)).toBeCloseTo(10_080, -2);
  });

  it('with one point, it is the distance to that point', () => {
    expect(distanceToPathM({ lat: 25.1, lng: -100 }, [{ lat: 25, lng: -100 }])).toBeCloseTo(
      11_120,
      -2,
    );
  });
});

describe('thresholds', () => {
  it('accepts 1 to 100 km with one decimal at most', () => {
    expect(isValidDeviationKm(1)).toBe(true);
    expect(isValidDeviationKm(5.5)).toBe(true);
    expect(isValidDeviationKm(100)).toBe(true);
    expect(isValidDeviationKm(0.5)).toBe(false);
    expect(isValidDeviationKm(100.1)).toBe(false);
    expect(isValidDeviationKm(5.55)).toBe(false);
    expect(isValidDeviationKm(Number.NaN)).toBe(false);
  });

  it('parses what the admin types, with a comma or a dot', () => {
    expect(parseDeviationKm(' 5,5 ')).toBe(5.5);
    expect(parseDeviationKm('12')).toBe(12);
    expect(parseDeviationKm('5.55')).toBeNull();
    expect(parseDeviationKm('0')).toBeNull();
    expect(parseDeviationKm('cinco')).toBeNull();
  });

  it('falls back to the defaults (5 km by road, 15 km approximate)', () => {
    expect(deviationThresholdKm('road', 8)).toBe(8);
    expect(deviationThresholdKm('road', null)).toBe(5);
    expect(deviationThresholdKm('approximate', '20')).toBe(15);
    expect(deviationThresholdKm('approximate', 500)).toBe(15);
  });
});

describe('routeDeviationStep (mirror of trip_route_watch_points)', () => {
  const run = (distances: number[], threshold = 5000) => {
    let state = ROUTE_DEVIATION_IDLE;
    return distances.map((d) => {
      const step = routeDeviationStep(state, d, threshold);
      state = step.state;
      return step.alert;
    });
  };

  it('one position off is not a deviation; two in a row are', () => {
    expect(run([6000])).toEqual([null]);
    expect(run([6000, 7000])).toEqual([null, 'left']);
  });

  it('a position back on the route breaks the streak', () => {
    expect(run([6000, 1000, 6000])).toEqual([null, null, null]);
  });

  it('exactly at the threshold is on the route', () => {
    expect(run([5000, 5000])).toEqual([null, null]);
  });

  it('no repeated alert while the episode lasts; two back close it', () => {
    expect(run([6000, 7000, 8000, 1000, 1000])).toEqual([null, 'left', null, null, 'resumed']);
  });

  it('one position back is not enough to close it', () => {
    expect(run([6000, 7000, 1000, 9000, 1000])).toEqual([null, 'left', null, null, null]);
  });
});

describe('episodes', () => {
  const row = {
    id: 'd1',
    started_at: '2026-12-04T10:00:00Z',
    ended_at: null,
    end_reason: null,
    max_distance_m: 8200,
    last_distance_m: 7100,
    last_lat: 24.2,
    last_lng: -100.92,
    last_recorded_at: '2026-12-04T10:05:00Z',
    threshold_m: 5000,
    path_source: 'road',
  };

  it('parses a row into km', () => {
    expect(parseRouteDeviation(row)).toEqual({
      id: 'd1',
      startedAt: '2026-12-04T10:00:00Z',
      endedAt: null,
      endReason: null,
      maxDistanceKm: 8.2,
      lastDistanceKm: 7.1,
      last: { lat: 24.2, lng: -100.92 },
      lastRecordedAt: '2026-12-04T10:05:00Z',
      thresholdKm: 5,
      pathSource: 'road',
    });
  });

  it('keeps the end reason only with an end', () => {
    expect(parseRouteDeviation({ ...row, end_reason: 'resumed' })?.endReason).toBeNull();
    expect(
      parseRouteDeviation({ ...row, ended_at: '2026-12-04T11:00:00Z', end_reason: 'resumed' })
        ?.endReason,
    ).toBe('resumed');
  });

  it('refuses malformed rows', () => {
    expect(parseRouteDeviation(null)).toBeNull();
    expect(parseRouteDeviation({ ...row, path_source: 'other' })).toBeNull();
    expect(parseRouteDeviation({ ...row, last_lat: '24.2' })).toBeNull();
  });

  it('lists the latest first and leaves out bad rows', () => {
    const list = parseRouteDeviations([
      row,
      { ...row, id: 'd2', started_at: '2026-12-04T12:00:00Z' },
      { id: 'bad' },
    ]);
    expect(list.map((d) => d.id)).toEqual(['d2', 'd1']);
    expect(parseRouteDeviations('nope')).toEqual([]);
  });

  it('warns about the open episode only on the road after the pickup', () => {
    const episodes = parseRouteDeviations([row]) as RouteDeviation[];
    expect(openRouteDeviation(episodes, 'in_transit')?.id).toBe('d1');
    expect(openRouteDeviation(episodes, 'assigned')).toBeNull();
    expect(openRouteDeviation(episodes, 'delivered')).toBeNull();
  });
});
