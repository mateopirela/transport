import type { ComponentType } from 'react';

import type { MapShapes } from '../lib/maps';

export interface StreetMapProps {
  /** What to draw over the streets (lib/maps.ts, mapShapes). */
  shapes: MapShapes;
  /** Moves and zooms with the fingers; in a page it does not, so the page scrolls over it. */
  interactive: boolean;
  /** True once the streets are drawn, and false if the map cannot load. */
  onStreets: (shown: boolean) => void;
}

/**
 * The map with streets of Amazon Location, only on Android
 * (street-map.android.tsx, X11). Everywhere else there is none, so the iPhone
 * bundle never loads MapLibre, which its build does not link either
 * (react-native.config.js).
 */
export const StreetMap: ComponentType<StreetMapProps> | null = null;
