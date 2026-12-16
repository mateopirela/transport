// The map surface (./surface.ts) on Google Maps: what the four maps of the
// web drew directly before AWS2, the same options and colours.
import type { LatLng } from '@transport/shared';

import { googleMapId, loadGoogleMaps } from '@/lib/google-maps';
import { mapColors } from '@/lib/map-colors';
import { traceRoute } from '@/lib/route-trace';

import type { MapSurface, MapSurfaceOptions } from './surface';

export async function createGoogleSurface(
  container: HTMLElement,
  key: string,
  options: MapSurfaceOptions,
): Promise<MapSurface> {
  await loadGoogleMaps(key);
  const [{ Map }, { AdvancedMarkerElement, PinElement }] = await Promise.all([
    google.maps.importLibrary('maps'),
    google.maps.importLibrary('marker'),
  ]);
  const map = new Map(container, {
    mapId: googleMapId(),
    disableDefaultUI: true,
    zoomControl: true,
    gestureHandling: 'cooperative',
    ...(options.center ? { center: options.center, zoom: options.zoom ?? 9 } : {}),
    ...(options.crosshair ? { draggableCursor: 'crosshair' } : {}),
  });

  return {
    addMarker(position, { title, highlight = false } = {}) {
      const content = highlight
        ? new PinElement({
            background: mapColors.pin,
            borderColor: mapColors.pinBorder,
            glyphColor: mapColors.pinGlyph,
          }).element
        : undefined;
      const marker = new AdvancedMarkerElement({ map, position, title, content });
      return () => {
        marker.map = null;
      };
    },
    addLine(path, { color, opacity }) {
      const line = new google.maps.Polyline({
        map,
        path: [...path],
        strokeColor: color,
        strokeWeight: 4,
        ...(opacity === undefined ? {} : { strokeOpacity: opacity }),
      });
      return () => line.setMap(null);
    },
    addDots(points, { color }) {
      const layer = new google.maps.Data({ map });
      layer.setStyle({
        clickable: false,
        icon: {
          path: google.maps.SymbolPath.CIRCLE,
          scale: 4,
          fillColor: color,
          fillOpacity: 1,
          strokeColor: mapColors.halo,
          strokeWeight: 1.5,
        },
      });
      for (const point of points) layer.add({ geometry: new google.maps.Data.Point(point) });
      return () => layer.setMap(null);
    },
    fitBounds(points) {
      const bounds = new google.maps.LatLngBounds();
      for (const point of points) bounds.extend(point);
      map.fitBounds(bounds, 48);
    },
    panTo(point: LatLng) {
      map.panTo(point);
    },
    onClick(handler) {
      const listener = map.addListener('click', (event: google.maps.MapMouseEvent) => {
        const at = event.latLng;
        if (at) handler({ lat: at.lat(), lng: at.lng() });
      });
      return () => listener.remove();
    },
    traceRoute,
    destroy() {
      // Google's map has nothing to free; the element goes with the screen.
    },
  };
}
