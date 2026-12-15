import type { AssignedRoute } from '@transport/shared';
import { act } from 'react';
import { create, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { Supabase } from '../lib/supabase';
import { ROAD_RETRIES, ROAD_RETRY_MS, useRoadPathRequest } from './route-deviation';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

type Shown = Pick<AssignedRoute, 'path' | 'direct' | 'assignedAt'>;

const missing: Shown = { direct: true, assignedAt: '2026-12-15T10:00:00Z', path: null };
const road: Shown = {
  ...missing,
  path: { source: 'road', provider: 'aws', points: [], tolls: null },
};

let renderer: ReactTestRenderer | undefined;
beforeEach(() => {
  vi.useFakeTimers();
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});
afterEach(() => {
  act(() => renderer?.unmount());
  renderer = undefined;
  vi.useRealTimers();
  vi.restoreAllMocks();
});

function setup(source: string) {
  const invoke = vi.fn().mockResolvedValue({ data: { source }, error: null });
  const client = { functions: { invoke } } as unknown as Supabase;
  const onRoad = vi.fn();
  function Probe({ route }: { route: Shown | null }) {
    useRoadPathRequest(client, 't1', route, onRoad);
    return null;
  }
  const show = (route: Shown | null) =>
    act(async () => {
      if (renderer) renderer.update(<Probe route={route} />);
      else renderer = create(<Probe route={route} />);
    });
  return { invoke, onRoad, show };
}

describe('useRoadPathRequest', () => {
  it('asks for the road of a route without a corridor and reloads when it is there (X8)', async () => {
    const { invoke, onRoad, show } = setup('road');
    await show(missing);
    expect(invoke).toHaveBeenCalledExactlyOnceWith('trip-route-path', { body: { tripId: 't1' } });
    expect(onRoad).toHaveBeenCalledOnce();
  });

  it('looks again a few times while someone else is getting it', async () => {
    const { invoke, onRoad, show } = setup('unchanged');
    await show(missing);
    expect(onRoad).not.toHaveBeenCalled();
    await act(async () => vi.advanceTimersByTime(ROAD_RETRY_MS * (ROAD_RETRIES + 3)));
    expect(onRoad).toHaveBeenCalledTimes(ROAD_RETRIES);
    expect(invoke).toHaveBeenCalledOnce();
  });

  it('asks again for another assignment, and when the road goes away', async () => {
    const { invoke, show } = setup('unchanged');
    await show(missing);
    await show({ ...missing, assignedAt: '2026-12-15T11:00:00Z' });
    expect(invoke).toHaveBeenCalledTimes(2);
    await show(road);
    expect(invoke).toHaveBeenCalledTimes(2);
    await show(missing);
    expect(invoke).toHaveBeenCalledTimes(3);
  });

  it('asks for nothing without a route', async () => {
    const { invoke, show } = setup('road');
    await show(null);
    expect(invoke).not.toHaveBeenCalled();
  });
});
