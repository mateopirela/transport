import {
  appAdjustmentsCopy,
  roadsCopy,
  wazeUrl,
  type AssignedRoute,
  type AssignedRouteSegment,
} from '@transport/shared';
import { act, createRef, type ReactElement } from 'react';
import { Linking, Platform } from 'react-native';
import { create, type ReactTestInstance, type ReactTestRenderer } from 'react-test-renderer';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

import { resetSheetCalls, sheetCalls } from '../../test/stubs/bottom-sheet';
import {
  acknowledgementLine,
  AssignedRouteSection,
  RouteAckSheet,
  routeDirectionsUrl,
  routeSummary,
  type RouteAckSheetHandle,
} from './assigned-route';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// react-test-renderer warns that it is deprecated on every render; nothing else is silenced.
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
  resetSheetCalls();
});

async function render(element: ReactElement): Promise<ReactTestInstance> {
  const made = await act(async () => create(element));
  renderer = made;
  return made.root;
}

const is = (node: ReactTestInstance, name: string) => node.type === name;
const texts = (root: ReactTestInstance) =>
  root
    .findAll((n) => is(n, 'Text'))
    .flatMap((n) => n.children.filter((c) => typeof c === 'string'));
const pressable = (root: ReactTestInstance, label: string) =>
  root.find(
    (n) =>
      is(n, 'Pressable') &&
      n.findAll((t) => is(t, 'Text') && t.children.includes(label)).length > 0,
  );

const MTY = { lat: 25.6866, lng: -100.3161 };
const SALTILLO = { lat: 25.4383, lng: -100.9737 };
const SLP = { lat: 22.1565, lng: -100.9855 };
const GDL = { lat: 20.6597, lng: -103.3496 };

function segment(
  id: string,
  name: string,
  from: { lat: number; lng: number; city: string },
  to: { lat: number; lng: number; city: string },
  isToll: boolean,
): AssignedRouteSegment {
  return {
    id,
    code: id,
    name,
    highway: isToll ? 'MEX-40D' : null,
    from: { ...from, state: '' },
    to: { ...to, state: '' },
    distanceKm: 85,
    isToll,
    tollCents: isToll ? 30_600 : 0,
    dataStatus: null,
  };
}

const route: AssignedRoute = {
  source: 'trip',
  corridor: { id: 'c1', code: 'MTY-GDL', name: 'MTY–GDL por Saltillo y San Luis Potosí' },
  reversed: false,
  segments: [
    segment(
      's1',
      'Monterrey – Saltillo',
      { ...MTY, city: 'Monterrey' },
      { ...SALTILLO, city: 'Saltillo' },
      true,
    ),
    segment(
      's2',
      'Saltillo – San Luis Potosí',
      { ...SALTILLO, city: 'Saltillo' },
      { ...SLP, city: 'San Luis Potosí' },
      false,
    ),
    segment(
      's3',
      'San Luis Potosí – Guadalajara',
      { ...SLP, city: 'San Luis Potosí' },
      { ...GDL, city: 'Guadalajara' },
      true,
    ),
  ],
  distanceKm: 920,
  tollClass: 'c5',
  tollsCents: 61_200,
  tollsMissing: false,
  assignedAt: '2026-12-03T15:00:00Z',
  acknowledgedAt: null,
  path: null,
};

describe('the assigned route of a trip (T3, D31-E1)', () => {
  it('sums the route up: its kilometres and how many segments charge tolls', () => {
    expect(routeSummary(route)).toBe('920 km · 3 tramos: 2 de cuota y 1 libre');
  });

  it('opens Google Maps through the intermediate points of the corridor', () => {
    const url = new URL(routeDirectionsUrl(MTY, GDL, route));
    expect(`${url.origin}${url.pathname}`).toBe('https://www.google.com/maps/dir/');
    expect(url.searchParams.get('api')).toBe('1');
    expect(url.searchParams.get('origin')).toBe('25.68660,-100.31610');
    expect(url.searchParams.get('destination')).toBe('20.65970,-103.34960');
    // The ends of the corridor are the load's own ends: only what lies between is a waypoint.
    expect(url.searchParams.get('waypoints')).toBe('25.43830,-100.97370|22.15650,-100.98550');
  });

  it('starts where the unit is free and still passes through the pickup', () => {
    const start = { lat: 25.78, lng: -100.19 };
    const url = new URL(routeDirectionsUrl(MTY, GDL, route, start));
    expect(url.searchParams.get('origin')).toBe('25.78000,-100.19000');
    expect(url.searchParams.get('waypoints')?.split('|')[0]).toBe('25.68660,-100.31610');
  });

  it('goes from end to end without a corridor', () => {
    const url = new URL(routeDirectionsUrl(MTY, GDL, null));
    expect(url.searchParams.get('waypoints')).toBeNull();
  });

  it('says who still has to confirm the route, in the words of who reads it', () => {
    expect(acknowledgementLine(route, 'operator')).toBe(roadsCopy.mandatoryHint);
    expect(acknowledgementLine(route, 'staff')).toBe(roadsCopy.acknowledge.pendingStaff);
    const confirmed = { ...route, acknowledgedAt: '2026-12-03T18:30:00Z' };
    expect(acknowledgementLine(confirmed, 'operator')).toMatch(/^Confirmaste la ruta el /u);
    expect(acknowledgementLine(confirmed, 'staff')).toMatch(/^El operador confirmó la ruta el /u);
    // A route of the catalog (no trip yet) has nothing to confirm.
    expect(acknowledgementLine({ ...route, source: 'catalog' }, 'staff')).toBeNull();
  });
});

describe('AssignedRouteSection', () => {
  it('labels the route as mandatory and each segment as "Cuota" or "Libre"', async () => {
    const root = await render(
      <AssignedRouteSection route={route} pickup={MTY} delivery={GDL} viewer="operator" />,
    );
    const shown = texts(root);
    expect(shown).toContain(roadsCopy.section);
    expect(shown).toContain(roadsCopy.mandatory);
    expect(shown).toContain(route.corridor.name);
    expect(shown.filter((t) => t === 'Cuota')).toHaveLength(2);
    expect(shown.filter((t) => t === 'Libre')).toHaveLength(1);
    expect(shown).toContain('Monterrey → Saltillo · 85 km');
    expect(shown).toContain(roadsCopy.map.openGoogleMaps);
  });

  it('draws the road on the map of the phone, with its ends named', async () => {
    const points = [MTY, SALTILLO, SLP, GDL];
    const root = await render(
      <AssignedRouteSection
        route={{ ...route, path: { source: 'road', provider: 'here', points, tolls: null } }}
        pickup={MTY}
        delivery={GDL}
        viewer="staff"
      />,
    );
    const map = root.find((n) => is(n, 'MapView'));
    expect(map.props.accessibilityLabel).toBe(roadsCopy.map.label);
    expect(root.find((n) => is(n, 'Polyline')).props.coordinates).toEqual(
      points.map((p) => ({ latitude: p.lat, longitude: p.lng })),
    );
    // The ends are named, not only coloured.
    expect(texts(root)).toEqual(
      expect.arrayContaining([roadsCopy.map.origin, roadsCopy.map.destination]),
    );
    expect(texts(root)).not.toContain(roadsCopy.map.noRoad);
  });

  it('marks only the ends while there is no road, and says so (D31-E5)', async () => {
    const root = await render(
      <AssignedRouteSection route={route} pickup={MTY} delivery={GDL} viewer="staff" />,
    );
    expect(root.findAll((n) => is(n, 'Polyline'))).toHaveLength(0);
    expect(root.findAll((n) => is(n, 'Marker'))).toHaveLength(2);
    expect(texts(root)).toContain(roadsCopy.map.noRoad);
  });

  it.each(['operator', 'staff'] as const)(
    'labels the route as "Ruta sugerida por Logística" for the %s viewer',
    async (viewer) => {
      const root = await render(
        <AssignedRouteSection route={route} pickup={MTY} delivery={GDL} viewer={viewer} />,
      );
      expect(texts(root)).toContain('Ruta sugerida por Logística');
    },
  );
});

const hereRoute: AssignedRoute = {
  ...route,
  path: {
    source: 'road',
    provider: 'here',
    points: [MTY, SALTILLO, SLP, GDL],
    tolls: { cents: 74_800, at: '2026-12-10T18:00:00Z' },
  },
};
const googleRoute: AssignedRoute = {
  ...route,
  path: { source: 'road', provider: 'google', points: [MTY, SLP, GDL], tolls: null },
};

describe('what the trace considers of a truck (W5, D31-E3)', () => {
  const section = (shown: AssignedRoute) =>
    render(<AssignedRouteSection route={shown} pickup={MTY} delivery={GDL} viewer="operator" />);

  it("says HERE's is for a truck, with its tolls and what it took into account", async () => {
    const shown = texts(await section(hereRoute));
    expect(shown).toContain(roadsCopy.truck.label);
    expect(shown).toContain(roadsCopy.truck.profile);
    expect(shown).toContain(roadsCopy.truck.tolls(74_800, '2026-12-10T18:00:00Z'));
    expect(shown).not.toContain(roadsCopy.truck.unchecked);
  });

  it('says when the trace uses the dimensions recorded in Flota (X6)', async () => {
    const path = hereRoute.path && { ...hereRoute.path, measured: true };
    const shown = texts(await section({ ...hereRoute, path }));
    expect(shown).toContain(roadsCopy.truck.profileMeasured);
    expect(shown).not.toContain(roadsCopy.truck.profile);
  });

  it.each([
    ["Google's", googleRoute],
    ['the approximate one', route],
  ])('warns that %s does not consider the restrictions of a truck', async (_, other) => {
    const shown = texts(await section(other));
    expect(shown).toContain(roadsCopy.truck.unchecked);
    expect(shown).not.toContain(roadsCopy.truck.label);
  });

  it('opens Waze at the delivery, and says neither app is for trucks', async () => {
    const root = await section(hereRoute);
    const open = vi.spyOn(Linking, 'openURL').mockResolvedValue(true);
    act(() => pressable(root, roadsCopy.map.openWaze).props.onPress());
    expect(open).toHaveBeenCalledWith(wazeUrl(GDL));
    expect(texts(root)).toContain(roadsCopy.map.navigationNotForTrucks);
    open.mockRestore();
  });

  it.each([
    ["Google's", googleRoute, roadsCopy.truck.unchecked],
    ["HERE's", hereRoute, roadsCopy.truck.profile],
  ])('says it before the operator confirms %s', async (_, other, text) => {
    const ref = createRef<RouteAckSheetHandle>();
    const root = await render(
      <RouteAckSheet ref={ref} route={other} confirm={vi.fn()} onConfirmed={vi.fn()} />,
    );
    act(() => ref.current?.open());
    expect(texts(root)).toContain(text);
  });
});

describe('RouteAckSheet', () => {
  async function open(confirm: () => Promise<void>, onConfirmed = vi.fn()) {
    const ref = createRef<RouteAckSheetHandle>();
    const root = await render(
      <RouteAckSheet ref={ref} route={route} confirm={confirm} onConfirmed={onConfirmed} />,
    );
    act(() => ref.current?.open());
    return { root, onConfirmed };
  }
  const submit = (root: ReactTestInstance) => pressable(root, roadsCopy.acknowledge.submit);
  const box = (root: ReactTestInstance) =>
    root.find((n) => is(n, 'Pressable') && n.props.accessibilityRole === 'checkbox');

  it('asks for the box "Seguiré la ruta asignada" before it confirms', async () => {
    const confirm = vi.fn().mockResolvedValue(undefined);
    const { root, onConfirmed } = await open(confirm);
    expect(sheetCalls.present).toBe(1);
    expect(texts(root)).toContain(roadsCopy.acknowledge.checkbox);
    expect(submit(root).props.disabled).toBe(true);
    // Disabled is not enough: pressing it anyway confirms nothing.
    await act(async () => submit(root).props.onPress());
    expect(confirm).not.toHaveBeenCalled();

    act(() => box(root).props.onPress());
    expect(box(root).props.accessibilityState).toEqual({ checked: true });
    expect(submit(root).props.disabled).toBe(false);
    await act(async () => submit(root).props.onPress());
    expect(confirm).toHaveBeenCalledOnce();
    expect(onConfirmed).toHaveBeenCalledOnce();
    expect(sheetCalls.dismiss).toBe(1);
  });

  it('stays open and says there is no connection when the confirmation cannot be sent', async () => {
    const confirm = vi.fn().mockRejectedValue(new TypeError('Network request failed'));
    const { root, onConfirmed } = await open(confirm);
    act(() => box(root).props.onPress());
    await act(async () => submit(root).props.onPress());
    expect(texts(root)).toContain(appAdjustmentsCopy.route.offline);
    expect(onConfirmed).not.toHaveBeenCalled();
    expect(sheetCalls.dismiss).toBe(0);
    expect(submit(root).props.disabled).toBe(false);
  });

  it('says why the server refused it', async () => {
    const confirm = vi.fn().mockRejectedValue({
      code: 'P0001',
      message: 'cannot acknowledge the route of a trip in status en_route_to_pickup',
    });
    const { root } = await open(confirm);
    act(() => box(root).props.onPress());
    await act(async () => submit(root).props.onPress());
    expect(texts(root)).toContain(roadsCopy.acknowledge.errors.started);
    expect(sheetCalls.dismiss).toBe(0);
  });

  it('closes when the trip has no route left to confirm', async () => {
    const confirm = vi
      .fn()
      .mockRejectedValue({ code: 'P0001', message: 'the trip has no assigned route' });
    const { root, onConfirmed } = await open(confirm);
    act(() => box(root).props.onPress());
    await act(async () => submit(root).props.onPress());
    expect(onConfirmed).toHaveBeenCalledOnce();
    expect(sheetCalls.dismiss).toBe(1);
  });

  it('starts unticked every time it opens', async () => {
    const ref = createRef<RouteAckSheetHandle>();
    const root = await render(
      <RouteAckSheet ref={ref} route={route} confirm={vi.fn()} onConfirmed={vi.fn()} />,
    );
    act(() => ref.current?.open());
    act(() => box(root).props.onPress());
    act(() => ref.current?.open());
    expect(box(root).props.accessibilityState).toEqual({ checked: false });
  });
});

describe('a route without a corridor (X8, D31-E4)', () => {
  const pending: AssignedRoute = {
    ...route,
    direct: true,
    corridor: { id: 't1', code: 'DIRECT', name: 'Monterrey → Guadalajara' },
    segments: [],
    distanceKm: 0,
  };
  const drawn: AssignedRoute = {
    ...pending,
    segments: [
      segment('t1', 'M – G', { ...MTY, city: 'Monterrey' }, { ...GDL, city: 'Guadalajara' }, true),
    ],
    distanceKm: 812,
    path: {
      source: 'road',
      provider: 'aws',
      points: [MTY, SALTILLO, SLP, GDL],
      tolls: { cents: 123_400, at: '2026-12-15T18:00:00Z' },
    },
  };
  const section = (shown: AssignedRoute, started = false) =>
    render(
      <AssignedRouteSection
        route={shown}
        pickup={MTY}
        delivery={GDL}
        viewer="operator"
        started={started}
      />,
    );

  it('says it is not available yet, and draws no straight line as mandatory', async () => {
    const root = await section(pending);
    const shown = texts(root);
    expect(shown).toContain(roadsCopy.pending.title);
    expect(shown).toContain(roadsCopy.pending.operator);
    expect(shown).not.toContain(roadsCopy.mandatory);
    expect(root.findAll((n) => is(n, 'Polyline'))).toHaveLength(0);
  });

  it('says the trip left without it', async () => {
    expect(texts(await section(pending, true))).toContain(roadsCopy.pending.started);
  });

  it('with its road it is mandatory, without a list of segments', async () => {
    const root = await section(drawn);
    const shown = texts(root);
    expect(shown).toContain(roadsCopy.mandatory);
    expect(shown).toContain('Monterrey → Guadalajara');
    expect(shown).toContain(roadsCopy.distance('812 km'));
    expect(shown).toContain(roadsCopy.truck.label);
    expect(shown).not.toContain('Cuota');
    expect(root.find((n) => is(n, 'Polyline')).props.coordinates).toHaveLength(4);
  });

  it('opens Google Maps through points of its road', () => {
    const url = new URL(routeDirectionsUrl(MTY, GDL, drawn));
    expect(url.searchParams.get('waypoints')).toBe('25.43830,-100.97370|22.15650,-100.98550');
  });

  it('another road while the sheet is open has to be reviewed again', async () => {
    const version = (drawnAt: string): AssignedRoute => ({
      ...drawn,
      path: drawn.path && { ...drawn.path, drawnAt },
    });
    const ref = createRef<RouteAckSheetHandle>();
    const confirm = vi
      .fn()
      .mockRejectedValue({ message: 'the assigned route changed since it was read' });
    const onChanged = vi.fn();
    const onConfirmed = vi.fn();
    const sheet = (shown: AssignedRoute) => (
      <RouteAckSheet
        ref={ref}
        route={shown}
        confirm={confirm}
        onConfirmed={onConfirmed}
        onChanged={onChanged}
      />
    );
    const root = await render(sheet(version('a')));
    const box = () =>
      root.find((n) => is(n, 'Pressable') && n.props.accessibilityRole === 'checkbox');
    act(() => ref.current?.open());
    act(() => box().props.onPress());
    await act(async () => pressable(root, roadsCopy.acknowledge.submit).props.onPress());
    expect(texts(root)).toContain(roadsCopy.acknowledge.errors.changed);
    expect(onChanged).toHaveBeenCalledOnce();
    expect(onConfirmed).not.toHaveBeenCalled();
    expect(box().props.accessibilityState).toEqual({ checked: false });

    act(() => box().props.onPress());
    await act(async () => renderer?.update(sheet(version('b'))));
    expect(box().props.accessibilityState).toEqual({ checked: false });
  });
});

describe('on an Android without a Google Maps key (X9)', () => {
  const stubbed = Platform as { OS: string };
  beforeAll(() => {
    stubbed.OS = 'android';
  });
  afterAll(() => {
    stubbed.OS = 'ios';
  });

  /** The schematic map once the phone laid it out. */
  async function sketch(shown: AssignedRoute) {
    const root = await render(
      <AssignedRouteSection route={shown} pickup={MTY} delivery={GDL} viewer="operator" />,
    );
    const box = root.find((n) => is(n, 'View') && n.props.accessibilityLabel === map.label);
    act(() => box.props.onLayout({ nativeEvent: { layout: { width: 360, height: 220 } } }));
    const strokes = box.findAll(
      (n) =>
        is(n, 'View') &&
        [n.props.style].flat().some((s: { transform?: unknown } | null) => s?.transform),
    );
    return { root, strokes };
  }
  const map = roadsCopy.map;

  it('draws the road trace without streets, and says so', async () => {
    const { root, strokes } = await sketch(hereRoute);
    expect(root.findAll((n) => is(n, 'MapView'))).toHaveLength(0);
    // Four points: three strokes, not one straight line from end to end.
    expect(strokes).toHaveLength(3);
    const shown = texts(root);
    expect(shown).toEqual(expect.arrayContaining([map.origin, map.destination]));
    expect(shown).toContain(map.withoutStreets);
    expect(shown).not.toContain(map.straightLines);
    expect(shown.some((text) => text.includes(map.unavailable))).toBe(false);
  });

  it('joins the points of the corridor while there is no road trace, and says it is approximate', async () => {
    const { root, strokes } = await sketch(route);
    expect(strokes).toHaveLength(3);
    expect(texts(root)).toContain(map.straightLines);
  });
});
