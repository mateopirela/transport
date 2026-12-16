// The map surface (./surface.ts) on MapLibre GL with the Amazon Location
// style (AWS2): the Standard style, light, with the truck layer (heights,
// weights and restrictions). Loaded only when NEXT_PUBLIC_MAPS_PROVIDER=aws
// (a dynamic import of this module), so the bundle of Google's users does not
// grow.
import { amazonStyleUrl, loadsCopy, type LatLng } from '@transport/shared';
import maplibregl from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';

import { mapColors } from '@/lib/map-colors';

import { pinCanvas } from './pin';
import { amazonRequest } from './referrer';
import type { MapSurface, MapSurfaceOptions } from './surface';

/** Mexico, before anything is fitted. */
const MEXICO: LatLng = { lat: 23.6, lng: -102.5 };
const controls = loadsCopy.map.controls;
const lngLat = (p: LatLng): [number, number] => [p.lng, p.lat];

/** Resolves when the style has loaded; rejects when it fails first (a wrong key, no network). */
function loaded(map: maplibregl.Map): Promise<void> {
  return new Promise((resolve, reject) => {
    const onError = (event: { error?: Error }) => {
      map.off('load', onLoad);
      reject(event.error ?? new Error('Amazon Location style failed to load'));
    };
    const onLoad = () => {
      map.off('error', onError);
      resolve();
    };
    map.once('load', onLoad);
    map.once('error', onError);
  });
}

export async function createMapLibreSurface(
  container: HTMLElement,
  key: string,
  region: string,
  options: MapSurfaceOptions,
): Promise<MapSurface> {
  // Its own element: maplibre-gl.css makes the map's `position: relative`, and
  // wins over the screens' `absolute inset-0` (Tailwind's utilities are in a
  // layer), which left the map with no height (X12).
  const element = document.createElement('div');
  element.style.width = '100%';
  element.style.height = '100%';
  container.append(element);
  const map = new maplibregl.Map({
    container: element,
    style: amazonStyleUrl(region, key),
    center: lngLat(options.center ?? MEXICO),
    zoom: options.center ? (options.zoom ?? 9) : 4,
    cooperativeGestures: true,
    attributionControl: { compact: true },
    locale: {
      'AttributionControl.ToggleAttribution': controls.attribution,
      'CooperativeGesturesHandler.MacHelpText': controls.zoomMac,
      'CooperativeGesturesHandler.MobileHelpText': controls.moveTouch,
      'CooperativeGesturesHandler.WindowsHelpText': controls.zoomWindows,
      'NavigationControl.ZoomIn': controls.zoomIn,
      'NavigationControl.ZoomOut': controls.zoomOut,
    },
    transformRequest: amazonRequest,
  });
  try {
    await loaded(map);
  } catch (error) {
    map.remove();
    element.remove();
    throw error;
  }
  map.addControl(new maplibregl.NavigationControl({ showCompass: false }), 'top-right');
  if (options.crosshair) map.getCanvas().style.cursor = 'crosshair';

  let removed = false;
  let layers = 0;
  const addSource = (
    geometry:
      | { type: 'LineString'; coordinates: [number, number][] }
      | { type: 'MultiPoint'; coordinates: [number, number][] },
  ) => {
    const id = `transport-${(layers += 1)}`;
    map.addSource(id, { type: 'geojson', data: { type: 'Feature', properties: {}, geometry } });
    return id;
  };
  const remove = (source: string, ...ids: string[]) => {
    if (removed) return;
    for (const id of ids) if (map.getLayer(id)) map.removeLayer(id);
    if (map.getSource(source)) map.removeSource(source);
  };
  return {
    addMarker(point, { title, highlight = false } = {}) {
      const marker = new maplibregl.Marker({ element: pinCanvas(highlight), anchor: 'bottom' })
        .setLngLat(lngLat(point))
        .addTo(map);
      if (title) {
        marker.getElement().title = title;
        marker.getElement().setAttribute('aria-label', title);
      }
      return () => {
        marker.remove();
      };
    },
    addLine(path, { color, opacity = 1 }) {
      const id = addSource({ type: 'LineString', coordinates: path.map(lngLat) });
      const layout = { 'line-join': 'round', 'line-cap': 'round' } as const;
      // A light edge, so the road stands out from the truck layer's own lines.
      map.addLayer({
        id: `${id}-halo`,
        type: 'line',
        source: id,
        layout,
        paint: { 'line-color': mapColors.halo, 'line-width': 8 },
      });
      map.addLayer({
        id,
        type: 'line',
        source: id,
        layout,
        paint: { 'line-color': color, 'line-width': 5, 'line-opacity': opacity },
      });
      return () => remove(id, id, `${id}-halo`);
    },
    addDots(points, { color }) {
      const id = addSource({ type: 'MultiPoint', coordinates: points.map(lngLat) });
      map.addLayer({
        id,
        type: 'circle',
        source: id,
        paint: {
          'circle-color': color,
          'circle-radius': 4,
          'circle-stroke-color': mapColors.halo,
          'circle-stroke-width': 1.5,
        },
      });
      return () => remove(id, id);
    },
    fitBounds(points) {
      const [first, ...rest] = points;
      if (!first) return;
      const bounds = new maplibregl.LngLatBounds(lngLat(first), lngLat(first));
      for (const point of rest) bounds.extend(lngLat(point));
      map.fitBounds(bounds, { padding: 48, maxZoom: 14, duration: 0 });
    },
    panTo(point) {
      map.panTo(lngLat(point));
    },
    onClick(handler) {
      const listener = (event: maplibregl.MapMouseEvent) =>
        handler({ lat: event.lngLat.lat, lng: event.lngLat.lng });
      map.on('click', listener);
      return () => {
        map.off('click', listener);
      };
    },
    // The road is traced on the server (trip-route-path); the browser key
    // has no routes (least privilege).
    traceRoute: () => Promise.resolve(null),
    destroy() {
      removed = true;
      map.remove();
      element.remove();
    },
  };
}
