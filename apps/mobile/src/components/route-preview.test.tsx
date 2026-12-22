import { encodePolyline, formatDistance, roadsCopy, unitTypeLabels } from '@transport/shared';
import { act } from 'react';
import { create, type ReactTestInstance, type ReactTestRenderer } from 'react-test-renderer';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

import { RoutePreview, type LoadEstimate } from './route-preview';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const consoleError = console.error;
beforeAll(() => {
  vi.spyOn(console, 'error').mockImplementation((...args: unknown[]) => {
    if (String(args[0]).includes('react-test-renderer is deprecated')) return;
    consoleError(...args);
  });
});
afterAll(() => vi.restoreAllMocks());

let renderer: ReactTestRenderer | undefined;
afterEach(() => {
  act(() => renderer?.unmount());
  renderer = undefined;
});

const MTY = { lat: 25.6866, lng: -100.3161, city: 'Monterrey', state: 'Nuevo León' };
const GDL = { lat: 20.6597, lng: -103.3496, city: 'Guadalajara', state: 'Jalisco' };
const ROAD = [MTY, { lat: 25.4383, lng: -100.9737 }, GDL].map(({ lat, lng }) => ({ lat, lng }));
const answer = {
  source: 'road',
  provider: 'aws',
  polyline: encodePolyline(ROAD),
  distanceM: 905_000,
  tollsCents: 112_000,
  at: '2026-12-16T18:00:00Z',
};
const { preview, map } = roadsCopy;

const is = (n: ReactTestInstance, name: string) => (n.type as unknown) === name;
const texts = (root: ReactTestInstance) =>
  root.findAll((n) => is(n, 'Text')).flatMap((n) => n.children);

// One client per function, as the screen keeps its own.
const clients = new Map<unknown, LoadEstimate['client']>();
function clientOf(invoke: unknown) {
  const client =
    clients.get(invoke) ?? ({ functions: { invoke } } as unknown as LoadEstimate['client']);
  clients.set(invoke, client);
  return client;
}

function element(invoke: (...args: unknown[]) => Promise<unknown>, asks = true, weightKg = 12_000) {
  const estimate = {
    client: clientOf(invoke),
    loadId: 'l1',
    unitType: 'dry_van' as const,
    weightKg,
    hazmat: false,
  };
  return (
    <RoutePreview pickup={MTY} delivery={GDL} emptyLeg={null} estimate={asks ? estimate : null} />
  );
}

async function render(...args: Parameters<typeof element>) {
  const made = await act(async () => create(element(...args)));
  renderer = made;
  return made.root;
}

describe('the route of a load without a trip (D31-E5)', () => {
  it('draws its road, with the kilometres and tolls of the unit it asks for', async () => {
    const invoke = vi.fn(async () => ({ data: answer, error: null }));
    const root = await render(invoke);
    expect(invoke).toHaveBeenCalledExactlyOnceWith('trip-route-path', { body: { loadId: 'l1' } });
    expect(root.find((n) => is(n, 'Polyline')).props.coordinates).toHaveLength(3);
    const shown = texts(root);
    expect(shown).toContain(preview.summary(formatDistance(905), 112_000));
    expect(shown).toContain(preview.estimatedFor(unitTypeLabels.dry_van));
    expect(shown).toContain(map.openGoogleMaps);
    expect(shown).not.toContain(preview.loading);
    expect(shown).toContain(`${roadsCopy.legend.title}. ${roadsCopy.legend.hint}`);
  });

  it('marks only the ends while it is asked for, and when there is none', async () => {
    const asking = await render(() => new Promise(() => undefined));
    expect(asking.findAll((n) => is(n, 'Polyline'))).toHaveLength(0);
    expect(texts(asking)).toContain(preview.loading);
    act(() => renderer?.unmount());

    const none = await render(async () => ({ data: { source: 'unavailable' }, error: null }));
    expect(none.findAll((n) => is(n, 'Polyline'))).toHaveLength(0);
    expect(none.findAll((n) => is(n, 'Marker'))).toHaveLength(2);
    expect(texts(none)).toContain(preview.unavailable);
    expect(texts(none).join(' ')).not.toContain(roadsCopy.legend.title);
  });

  it('asks again when the load changes, and not on any other render', async () => {
    const invoke = vi.fn(async () => ({ data: answer, error: null }));
    await render(invoke);
    await act(async () => renderer?.update(element(invoke)));
    expect(invoke).toHaveBeenCalledTimes(1);
    await act(async () => renderer?.update(element(invoke, true, 20_000)));
    expect(invoke).toHaveBeenCalledTimes(2);
  });

  it('warns that the road of Google is not for a truck', async () => {
    const google = { ...answer, provider: 'google' };
    const shown = texts(await render(async () => ({ data: google, error: null }))).join(' ');
    expect(shown).toContain(roadsCopy.truck.unchecked);
    expect(shown).toContain(preview.estimatedWithoutTruck);
    const truck = texts(await render(async () => ({ data: answer, error: null }))).join(' ');
    expect(truck).not.toContain(roadsCopy.truck.unchecked);
  });

  it('asks for nothing when the load is not waiting for a trip', async () => {
    const invoke = vi.fn(async () => ({ data: answer, error: null }));
    expect(texts(await render(invoke, false))).toContain(map.noRoad);
    expect(invoke).not.toHaveBeenCalled();
  });
});
