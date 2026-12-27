// A map on the screen, whatever draws it (AWS2): Google Maps or MapLibre GL
// with the Amazon Location style. The four maps of the web (route-map,
// trip-map, release-map and position-map) only place markers and lines,
// fit them and take clicks, so they talk to this and not to a provider.
// Browser-only.
import type { LatLng } from '@transport/shared';

export interface MapSurfaceOptions {
  /** Where the map opens before anything is fitted. */
  center?: LatLng;
  zoom?: number;
  /** The release form picks a point with a click: a crosshair says so. */
  crosshair?: boolean;
}

export interface MarkerOptions {
  title?: string;
  /** The unit's last point: a pin in the accent instead of the default marker. */
  highlight?: boolean;
}

export interface LineOptions {
  color: string;
  opacity?: number;
}

/** Every `add…` returns the function that takes it off the map. */
export interface MapSurface {
  addMarker(point: LatLng, options?: MarkerOptions): () => void;
  /**
   * A road. Only ever a road: on a street map, points joined by straight lines
   * read as one that does not exist (X13).
   */
  addLine(path: readonly LatLng[], options: LineOptions): () => void;
  /** Positions, one dot each: where the unit was, without joining them. */
  addDots(points: readonly LatLng[], options: Pick<LineOptions, 'color'>): () => void;
  /** Shows every point with a margin of 48 px. */
  fitBounds(points: readonly LatLng[]): void;
  panTo(point: LatLng): void;
  onClick(handler: (point: LatLng) => void): () => void;
  /**
   * The road through the points in order, traced in the browser (Google's
   * Directions), or null when there is none or the provider has no such
   * service (Amazon Location: the server traces it, trip-route-path).
   * Never rejects.
   */
  traceRoute(points: readonly LatLng[]): Promise<LatLng[] | null>;
  /** Frees the map (MapLibre keeps a WebGL context until then). */
  destroy(): void;
}
