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
 * One map per screen (each map load is billed), created the first time
 * `enabled` is true and freed only when the screen unmounts: turning
 * `enabled` off again (an address being replaced) keeps the map, so picking
 * the new address does not load another one. `configured` is false without
 * the key of the chosen provider; `failed`, when the map could not load:
 * either way the screen shows its fallback. The options are read once, when
 * it is created. The container must stay mounted (hide it instead).
 */
export function useMapSurface(
  container: RefObject<HTMLDivElement | null>,
  { enabled = true, ...options }: MapSurfaceOptions & { enabled?: boolean } = {},
): { surface: MapSurface | null; failed: boolean; configured: boolean } {
  const configured = mapsConfig() !== null;
  const [surface, setSurface] = useState<MapSurface | null>(null);
  const [failed, setFailed] = useState(false);
  const initial = useRef(options);
  // The lifetime of the screen: at most one map is created in it.
  const life = useRef<Life | null>(null);

  useEffect(() => {
    const current: Life = { alive: true, started: false, surface: null };
    life.current = current;
    return () => {
      current.alive = false;
      current.surface?.destroy();
      current.surface = null;
      life.current = null;
      setSurface(null);
    };
  }, []);

  useEffect(() => {
    const current = life.current;
    if (!current || current.started || !configured || !enabled || !container.current) return;
    current.started = true;
    createMapSurface(container.current, initial.current)
      .then((value) => {
        if (!current.alive) {
          value.destroy();
          return;
        }
        current.surface = value;
        setSurface(value);
      })
      .catch(() => {
        if (current.alive) setFailed(true);
      });
  }, [configured, enabled, container]);

  return { surface, failed, configured };
}

interface Life {
  alive: boolean;
  started: boolean;
  surface: MapSurface | null;
}
