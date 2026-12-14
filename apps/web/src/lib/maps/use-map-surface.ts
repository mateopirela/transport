'use client';

import { useEffect, useRef, useState, type RefObject } from 'react';

import { amazonLocationRegion, mapsConfig } from './provider';
import type { MapSurface, MapSurfaceOptions } from './surface';

/** Creates the map of the configured provider in `container` (./surface.ts). */
export function createMapSurface(
  container: HTMLElement,
  options: MapSurfaceOptions = {},
): Promise<MapSurface> {
  const config = mapsConfig();
  if (!config) return Promise.reject(new Error('Maps is not configured'));
  return config.provider === 'aws'
    ? import('./maplibre-surface').then(({ createMapLibreSurface }) =>
        createMapLibreSurface(container, config.key, amazonLocationRegion(), options),
      )
    : import('./google-surface').then(({ createGoogleSurface }) =>
        createGoogleSurface(container, config.key, options),
      );
}

/**
 * One map per screen (each map load is billed), created once `enabled` is
 * true and freed with the screen. `configured` is false without the key of
 * the chosen provider; `failed`, when the map could not load: either way the
 * screen shows its fallback. The options are read once, when it is created.
 */
export function useMapSurface(
  container: RefObject<HTMLDivElement | null>,
  { enabled = true, ...options }: MapSurfaceOptions & { enabled?: boolean } = {},
): { surface: MapSurface | null; failed: boolean; configured: boolean } {
  const configured = mapsConfig() !== null;
  const [surface, setSurface] = useState<MapSurface | null>(null);
  const [failed, setFailed] = useState(false);
  const initial = useRef(options);

  useEffect(() => {
    if (!configured || !enabled || !container.current) return;
    let cancelled = false;
    let created: MapSurface | null = null;
    createMapSurface(container.current, initial.current)
      .then((value) => {
        if (cancelled) {
          value.destroy();
          return;
        }
        created = value;
        setSurface(value);
      })
      .catch(() => {
        if (!cancelled) setFailed(true);
      });
    return () => {
      cancelled = true;
      created?.destroy();
      setSurface(null);
    };
  }, [configured, enabled, container]);

  return { surface, failed, configured };
}
