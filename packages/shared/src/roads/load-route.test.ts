import { describe, expect, it, vi } from 'vitest';

import { UNIT_TYPES } from '../enums';
import { MAX_DIRECTIONS_WAYPOINTS } from './assigned';
import {
  loadAxleCount,
  loadRoadWaypoints,
  parseLoadRoad,
  requestLoadRoad,
  type LoadRoadCaller,
} from './load-route';
import { encodePolyline } from './route-path';

const ROAD = [
  { lat: 25.6866, lng: -100.3161 },
  { lat: 25.4383, lng: -100.9737 },
  { lat: 20.6597, lng: -103.3496 },
];
const answer = {
  source: 'road',
  provider: 'aws',
  polyline: encodePolyline(ROAD),
  distanceM: 905_400,
  tollsCents: 112_000,
  at: '2026-12-16T18:00:00Z',
};

describe('the road of a load without a trip (X13)', () => {
  it('reads the road with its kilometres and the tolls of the truck', () => {
    expect(parseLoadRoad(answer)).toEqual({
      provider: 'aws',
      points: ROAD,
      distanceKm: 905.4,
      tolls: { cents: 112_000, at: answer.at },
    });
  });

  it('measures the line when the provider gave no distance, and shows no tolls of a car', () => {
    const road = parseLoadRoad({ ...answer, provider: 'google', distanceM: null });
    expect(road?.distanceKm).toBeGreaterThan(600);
    expect(road?.tolls).toBeNull();
    expect(parseLoadRoad({ ...answer, tollsCents: null })?.tolls).toBeNull();
    expect(parseLoadRoad({ ...answer, tollsCents: 0 })?.tolls?.cents).toBe(0);
  });

  it.each([
    ['nothing', null],
    ['no road', { source: 'unavailable' }],
    ['an unknown provider', { ...answer, provider: 'otro' }],
    ['a broken line', { ...answer, polyline: '~' }],
    ['a single point', { ...answer, polyline: encodePolyline(ROAD.slice(0, 1)) }],
    ['no line', { ...answer, polyline: undefined }],
  ])('has none for %s', (_label, value) => {
    expect(parseLoadRoad(value)).toBeNull();
  });

  it('asks the function by the load, and never throws', async () => {
    const invoke = vi.fn<LoadRoadCaller['functions']['invoke']>();
    const client = { functions: { invoke } };
    invoke.mockResolvedValueOnce({ data: answer, error: null });
    expect((await requestLoadRoad(client, 'l1'))?.points).toEqual(ROAD);
    expect(invoke).toHaveBeenCalledWith('trip-route-path', { body: { loadId: 'l1' } });
    invoke.mockResolvedValueOnce({ data: null, error: new Error('404') });
    expect(await requestLoadRoad(client, 'l1')).toBeNull();
    invoke.mockRejectedValueOnce(new TypeError('offline'));
    expect(await requestLoadRoad(client, 'l1')).toBeNull();
  });

  it('counts the axles of the unit the load asks for', () => {
    expect(UNIT_TYPES.map((type) => [type, loadAxleCount(type)])).toEqual(
      UNIT_TYPES.map((type) => [
        type,
        type === 'torton' ? 3 : type === 'rabon' || type === 'pickup_3_5t' ? 2 : 5,
      ]),
    );
  });

  it('navigates through its points, within the limit of the URL', () => {
    expect(loadRoadWaypoints({ points: ROAD })).toEqual([ROAD[1]]);
    const long = Array.from({ length: 100 }, (_, i) => ({ lat: 25 - i / 25, lng: -100 }));
    expect(loadRoadWaypoints({ points: long })).toHaveLength(MAX_DIRECTIONS_WAYPOINTS);
  });
});
