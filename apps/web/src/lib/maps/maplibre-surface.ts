// The map surface (./surface.ts) on MapLibre GL with the Amazon Location
// style (AWS2): the Standard style, light, with the truck layer (heights,
// weights and restrictions). Loaded only when NEXT_PUBLIC_MAPS_PROVIDER=aws
// (a dynamic import of this module), so the bundle of Google's users does not
// grow.
import { amazonStyleUrl, type LatLng } from '@transport/shared';
import maplibregl from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';

import { mapColors } from '@/lib/map-colors';
import { straightTrace } from '@/lib/route-trace';

import { amazonRequest } from './referrer';
import type { MapSurface, MapSurfaceOptions } from './surface';

/** Mexico, before anything is fitted. */
const MEXICO: LatLng = { lat: 23.6, lng: -102.5 };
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
  let lines = 0;
  return {
    addMarker(point, { title, highlight = false } = {}) {
      const marker = new maplibregl.Marker({ color: highlight ? mapColors.pin : mapColors.trail })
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
      const id = `transport-line-${(lines += 1)}`;
      map.addSource(id, {
        type: 'geojson',
        data: {
          type: 'Feature',
          properties: {},
          geometry: { type: 'LineString', coordinates: path.map(lngLat) },
        },
      });
      map.addLayer({
        id,
        type: 'line',
        source: id,
        layout: { 'line-join': 'round', 'line-cap': 'round' },
        paint: { 'line-color': color, 'line-width': 4, 'line-opacity': opacity },
      });
      return () => {
        if (removed) return;
        if (map.getLayer(id)) map.removeLayer(id);
        if (map.getSource(id)) map.removeSource(id);
      };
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
    // has no routes (least privilege), so here the points are joined.
    traceRoute: (points) => Promise.resolve(straightTrace(points)),
    destroy() {
      removed = true;
      map.remove();
      element.remove();
    },
  };
}
