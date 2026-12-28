import { beforeEach, describe, expect, it, vi } from 'vitest';

// A stand-in for MapLibre GL: no WebGL in the tests. It records what the
// surface asks of the map.
const state = vi.hoisted(() => ({
  maps: [] as FakeMap[],
  markers: [] as FakeMarker[],
  failLoad: false,
}));

interface FakeMarker {
  at?: [number, number];
  removed: boolean;
  element: {
    title: string;
    attributes: Record<string, string>;
    setAttribute: (k: string, v: string) => void;
  };
}

interface FakeMap {
  options: Record<string, unknown>;
  sources: Map<string, unknown>;
  layers: Map<string, unknown>;
  handlers: Map<string, ((event: unknown) => void)[]>;
  fitted: unknown[];
  controls: unknown[];
  panned: unknown[];
  removed: boolean;
  canvas: { style: { cursor: string } };
}

vi.mock('maplibre-gl/dist/maplibre-gl.css', () => ({}));
vi.mock('maplibre-gl', () => {
  class Map {
    state: FakeMap;
    constructor(options: Record<string, unknown>) {
      this.state = {
        options,
        sources: new globalThis.Map(),
        layers: new globalThis.Map(),
        handlers: new globalThis.Map(),
        fitted: [],
        controls: [],
        panned: [],
        removed: false,
        canvas: { style: { cursor: '' } },
      };
      state.maps.push(this.state);
      queueMicrotask(() =>
        this.emit(state.failLoad ? 'error' : 'load', { error: new Error('401') }),
      );
    }
    emit(name: string, event: unknown) {
      const list = this.state.handlers.get(name) ?? [];
      this.state.handlers.set(name, []);
      for (const fn of list) fn(event);
    }
    on(name: string, fn: (event: unknown) => void) {
      this.state.handlers.set(name, [...(this.state.handlers.get(name) ?? []), fn]);
    }
    once(name: string, fn: (event: unknown) => void) {
      this.on(name, fn);
    }
    off(name: string, fn: (event: unknown) => void) {
      this.state.handlers.set(
        name,
        (this.state.handlers.get(name) ?? []).filter((f) => f !== fn),
      );
    }
    addControl(control: unknown) {
      this.state.controls.push(control);
    }
    getCanvas() {
      return this.state.canvas;
    }
    addSource(id: string, source: unknown) {
      this.state.sources.set(id, source);
    }
    addLayer(layer: { id: string }) {
      this.state.layers.set(layer.id, layer);
    }
    getLayer(id: string) {
      return this.state.layers.get(id);
    }
    getSource(id: string) {
      return this.state.sources.get(id);
    }
    removeLayer(id: string) {
      this.state.layers.delete(id);
    }
    removeSource(id: string) {
      this.state.sources.delete(id);
    }
    fitBounds(bounds: unknown, options: unknown) {
      this.state.fitted.push({ bounds, options });
    }
    panTo(at: [number, number]) {
      this.state.panned.push(at);
    }
    remove() {
      this.state.removed = true;
    }
  }
  class Marker {
    state: FakeMarker;
    constructor({ element }: { element: FakeMarker['element'] }) {
      this.state = {
        removed: false,
        element,
      };
      state.markers.push(this.state);
    }
    setLngLat(at: [number, number]) {
      this.state.at = at;
      return this;
    }
    addTo() {
      return this;
    }
    getElement() {
      return this.state.element;
    }
    remove() {
      this.state.removed = true;
    }
  }
  class LngLatBounds {
    points: [number, number][];
    constructor(a: [number, number], b: [number, number]) {
      this.points = [a, b];
    }
    extend(p: [number, number]) {
      this.points.push(p);
      return this;
    }
  }
  class NavigationControl {
    options: unknown;
    constructor(options: unknown) {
      this.options = options;
    }
  }
  return { default: { Map, Marker, LngLatBounds, NavigationControl } };
});

const { createMapLibreSurface } = await import('./maplibre-surface');

// No DOM in these tests either: the one element the surface creates.
interface FakeElement {
  getContext: () => null;
  title: string;
  attributes: Record<string, string>;
  setAttribute: (k: string, v: string) => void;
  style: Record<string, string>;
  remove: () => void;
}
const inside: FakeElement[] = [];
const createElement = vi.fn((_tag: string): FakeElement => {
  const attributes: Record<string, string> = {};
  const element: FakeElement = {
    title: '',
    attributes,
    setAttribute: (k, v) => void (attributes[k] = v),
    style: {},
    getContext: () => null,
    remove: () => void inside.splice(inside.indexOf(element), 1),
  };
  return element;
});
vi.stubGlobal('document', { createElement });
vi.stubGlobal('window', { devicePixelRatio: 2 });
const container = {
  append: (element: FakeElement) => void inside.push(element),
} as unknown as HTMLElement;
const MTY = { lat: 25.6866, lng: -100.3161 };
const GDL = { lat: 20.6597, lng: -103.3496 };

beforeEach(() => {
  inside.length = 0;
  state.maps.length = 0;
  state.markers.length = 0;
  state.failLoad = false;
});

describe('createMapLibreSurface (AWS2)', () => {
  it('opens the Amazon Location style with the key, over Mexico', async () => {
    await createMapLibreSurface(container, 'web-key', 'us-east-1', {});
    const map = state.maps[0];
    const style = new URL(String(map?.options.style));
    expect(style.origin).toBe('https://maps.geo.us-east-1.amazonaws.com');
    expect(style.searchParams.get('key')).toBe('web-key');
    expect(style.searchParams.get('travel-modes')).toBe('Truck');
    expect(map?.options.center).toEqual([-102.5, 23.6]);
    expect(map?.options.cooperativeGestures).toBe(true);
    // Token pages send no referrer; the key needs the origin (referrer.ts).
    const transform = map?.options.transformRequest as (url: string) => unknown;
    expect(transform(String(map?.options.style))).toMatchObject({
      referrerPolicy: 'strict-origin',
    });
  });

  // MapLibre's CSS sets `position: relative` on the element it gets: on the
  // screens' `absolute inset-0` container that left a map with no height.
  it('fills the container from an element of its own, and takes it away (X12)', async () => {
    const surface = await createMapLibreSurface(container, 'k', 'us-east-1', {});
    expect(inside).toHaveLength(1);
    expect(state.maps[0]?.options.container).toBe(inside[0]);
    expect(inside[0]?.style).toEqual({ width: '100%', height: '100%' });
    surface.destroy();
    expect(inside).toEqual([]);
  });

  it('centres on the given point and shows a crosshair when asked', async () => {
    await createMapLibreSurface(container, 'k', 'us-east-1', {
      center: MTY,
      zoom: 9,
      crosshair: true,
    });
    const map = state.maps[0];
    expect(map?.options.center).toEqual([MTY.lng, MTY.lat]);
    expect(map?.options.zoom).toBe(9);
    expect(map?.canvas.style.cursor).toBe('crosshair');
  });

  it('fails and frees the map when the style does not load (a wrong key)', async () => {
    state.failLoad = true;
    await expect(createMapLibreSurface(container, 'k', 'us-east-1', {})).rejects.toThrow('401');
    expect(state.maps[0]?.removed).toBe(true);
    expect(inside).toEqual([]);
  });

  it('adds and removes lines, markers and clicks', async () => {
    const surface = await createMapLibreSurface(container, 'k', 'us-east-1', {});
    const map = state.maps[0];
    const removeLine = surface.addLine([MTY, GDL], { color: '#123456' });
    expect([...(map?.sources.values() ?? [])]).toEqual([
      expect.objectContaining({
        data: expect.objectContaining({
          geometry: {
            type: 'LineString',
            coordinates: [
              [MTY.lng, MTY.lat],
              [GDL.lng, GDL.lat],
            ],
          },
        }),
      }),
    ]);
    expect([...(map?.layers.values() ?? [])]).toEqual([
      // A light edge under the road.
      expect.objectContaining({ paint: { 'line-color': '#F0E8DA', 'line-width': 8 } }),
      expect.objectContaining({ paint: expect.objectContaining({ 'line-color': '#123456' }) }),
    ]);
    removeLine();
    expect(map?.sources.size).toBe(0);
    expect(map?.layers.size).toBe(0);

    const removeDots = surface.addDots([MTY, GDL], { color: '#123456' });
    expect([...(map?.layers.values() ?? [])]).toEqual([
      expect.objectContaining({ type: 'circle' }),
    ]);
    expect([...(map?.sources.values() ?? [])]).toEqual([
      expect.objectContaining({
        data: expect.objectContaining({
          geometry: expect.objectContaining({ type: 'MultiPoint' }),
        }),
      }),
    ]);
    removeDots();
    expect(map?.layers.size).toBe(0);

    const removeMarker = surface.addMarker(GDL, { title: 'Guadalajara', highlight: true });
    const marker = state.markers[0];
    expect(marker?.at).toEqual([GDL.lng, GDL.lat]);
    expect(marker?.element.title).toBe('Guadalajara');
    // A canvas: the browser's automatic dark mode does not repaint it (X13).
    expect(createElement).toHaveBeenLastCalledWith('canvas');
    expect(marker?.element.attributes['aria-label']).toBe('Guadalajara');
    removeMarker();
    expect(marker?.removed).toBe(true);

    const picked: unknown[] = [];
    const off = surface.onClick((point) => picked.push(point));
    for (const fn of map?.handlers.get('click') ?? []) fn({ lngLat: { lat: 1, lng: 2 } });
    expect(picked).toEqual([{ lat: 1, lng: 2 }]);
    off();
    expect(map?.handlers.get('click')).toEqual([]);
  });

  it('fits every point with a margin, and has no road of its own to join them with (X13)', async () => {
    const surface = await createMapLibreSurface(container, 'k', 'us-east-1', {});
    surface.fitBounds([MTY, GDL]);
    expect(state.maps[0]?.fitted).toEqual([
      {
        bounds: expect.objectContaining({
          points: [
            [MTY.lng, MTY.lat],
            [MTY.lng, MTY.lat],
            [GDL.lng, GDL.lat],
          ],
        }),
        options: { padding: 48, maxZoom: 14, duration: 0 },
      },
    ]);
    expect(await surface.traceRoute([MTY, GDL])).toBeNull();
    surface.panTo(GDL);
    expect(state.maps[0]?.panned).toEqual([[GDL.lng, GDL.lat]]);
    expect(state.maps[0]?.controls).toEqual([{ options: { showCompass: false } }]);
  });

  it('removes nothing more after the map is destroyed', async () => {
    const surface = await createMapLibreSurface(container, 'k', 'us-east-1', {});
    const removeLine = surface.addLine([MTY, GDL], { color: '#000' });
    surface.destroy();
    expect(state.maps[0]?.removed).toBe(true);
    expect(() => removeLine()).not.toThrow();
  });
});
