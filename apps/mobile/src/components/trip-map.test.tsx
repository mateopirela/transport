import { carrierTripsCopy } from '@transport/shared';
import { act } from 'react';
import { create, type ReactTestInstance, type ReactTestRenderer } from 'react-test-renderer';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import type { MapTrip } from '../lib/maps';
import type { StreetMapProps } from './street-map';
import { TripMap } from './trip-map';

// The native map (street-map.android.tsx) stands in as a host element.
vi.mock('./street-map', () => ({ StreetMap: 'StreetMap' }));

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
beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  act(() => renderer?.unmount());
  renderer = undefined;
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

const trips: MapTrip[] = [
  {
    key: 'a',
    origin: { lat: 25.6866, lng: -100.3161 },
    destination: { lat: 20.6597, lng: -103.3496 },
    position: { lat: 22.1565, lng: -100.9855 },
  },
];

function render(onStreets?: (shown: boolean) => void): ReactTestInstance {
  act(() => {
    renderer = create(<TripMap trips={trips} onStreets={onStreets} />);
  });
  const root = renderer?.root;
  if (!root) throw new Error('not rendered');
  const box = root.find((n) => (n.type as unknown) === 'View' && n.props.accessible === true);
  act(() => box.props.onLayout({ nativeEvent: { layout: { width: 360, height: 220 } } }));
  return root;
}

const all = (root: ReactTestInstance, name: string) =>
  root.findAll((n) => (n.type as unknown) === name);
const streetMap = (root: ReactTestInstance) =>
  all(root, 'StreetMap')[0]?.props as StreetMapProps | undefined;
const strokes = (root: ReactTestInstance) =>
  all(root, 'View').filter((n) =>
    [n.props.style].flat().some((s: { transform?: unknown } | null) => s?.transform),
  );
const shown = (root: ReactTestInstance) => all(root, 'Text').flatMap((n) => n.children);
const label = (root: ReactTestInstance) =>
  all(root, 'View').find((n) => n.props.accessible)?.props.accessibilityLabel;

describe('the map of the trips (X11)', () => {
  it('stays schematic, with no map behind, without a key', () => {
    vi.stubEnv('EXPO_PUBLIC_AWS_LOCATION_API_KEY_ANDROID', '');
    const root = render();
    expect(streetMap(root)).toBeUndefined();
    expect(strokes(root).length).toBeGreaterThan(0);
    expect(label(root)).toBe(carrierTripsCopy.monitor.placeholder);
  });

  it('keeps the drawing on top until the streets are there, then credits them', () => {
    vi.stubEnv('EXPO_PUBLIC_AWS_LOCATION_API_KEY_ANDROID', 'k');
    const onStreets = vi.fn();
    const root = render(onStreets);
    expect(strokes(root).length).toBeGreaterThan(0);
    expect(shown(root)).not.toContain(carrierTripsCopy.monitor.attribution);

    act(() => streetMap(root)?.onStreets(true));
    expect(strokes(root)).toHaveLength(0);
    expect(shown(root)).toEqual(
      expect.arrayContaining([
        carrierTripsCopy.monitor.attribution,
        carrierTripsCopy.monitor.lastPosition,
      ]),
    );
    expect(label(root)).toBe(carrierTripsCopy.monitor.withStreets);
    expect(onStreets.mock.calls).toEqual([[true]]);
  });

  it('brings the drawing back when the streets are gone', () => {
    vi.stubEnv('EXPO_PUBLIC_AWS_LOCATION_API_KEY_ANDROID', 'k');
    const root = render();
    act(() => streetMap(root)?.onStreets(true));
    act(() => streetMap(root)?.onStreets(false));
    expect(strokes(root).length).toBeGreaterThan(0);
    expect(shown(root)).not.toContain(carrierTripsCopy.monitor.attribution);
  });

  it('opens over the whole screen, where the map moves, only with streets', () => {
    vi.stubEnv('EXPO_PUBLIC_AWS_LOCATION_API_KEY_ANDROID', 'k');
    const root = render();
    const button = (name: string) =>
      all(root, 'Pressable').find(
        (n) =>
          n.props.accessibilityLabel === name ||
          all(n, 'Text').some((t) => t.children.includes(name)),
      );
    expect(button(carrierTripsCopy.monitor.expand)).toBeUndefined();
    act(() => streetMap(root)?.onStreets(true));
    expect(streetMap(root)?.interactive).toBe(false);

    act(() => button(carrierTripsCopy.monitor.expand)?.props.onPress());
    const full = all(root, 'Modal')[0];
    expect(full && streetMap(full)?.interactive).toBe(true);

    act(() => button(carrierTripsCopy.monitor.collapse)?.props.onPress());
    expect(all(root, 'Modal')).toHaveLength(0);
  });

  it('says there are no streets only after waiting for them', () => {
    vi.stubEnv('EXPO_PUBLIC_AWS_LOCATION_API_KEY_ANDROID', 'k');
    const onStreets = vi.fn();
    render(onStreets);
    act(() => vi.advanceTimersByTime(9_000));
    expect(onStreets).not.toHaveBeenCalled();
    act(() => vi.advanceTimersByTime(1_000));
    expect(onStreets.mock.calls).toEqual([[false]]);
  });
});
