/**
 * The alert on leaving the assigned route (T5, D31-E2) in the app: the
 * episodes of a trip off its route and the thresholds that decide them (RLS:
 * the Gerente, a Coordinador of the trip's unit, its operator), and the
 * request for the road trace of a route still drawn approximately (Edge
 * Function `trip-route-path`, which asks Google Routes from the server).
 */
import {
  deviationThresholdKm,
  parseRouteDeviations,
  ROUTE_DEVIATION_SELECT,
  ROUTE_DEVIATION_SETTING_KEYS,
  ROUTE_DEVIATIONS_SHOWN,
  type RouteDeviation,
  type RoutePathSource,
} from '@transport/shared';

import type { Supabase } from './supabase';

export interface TripRouteDeviations {
  deviations: RouteDeviation[];
  thresholdKm: Record<RoutePathSource, number>;
}

/**
 * The latest episodes of a trip, the latest first, and the thresholds.
 * Null when they cannot be read: the screen then shows no section rather
 * than an empty list that would read as "no deviations".
 */
export async function loadTripRouteDeviations(
  client: Supabase,
  tripId: string,
): Promise<TripRouteDeviations | null> {
  try {
    const [deviations, settings] = await Promise.all([
      client
        .from('trip_route_deviations')
        .select(ROUTE_DEVIATION_SELECT)
        .eq('trip_id', tripId)
        .order('started_at', { ascending: false })
        .limit(ROUTE_DEVIATIONS_SHOWN),
      client
        .from('platform_settings')
        .select('key, value')
        .in('key', Object.values(ROUTE_DEVIATION_SETTING_KEYS)),
    ]);
    if (deviations.error) return null;
    const value = (key: string) => settings.data?.find((s) => s.key === key)?.value;
    return {
      deviations: parseRouteDeviations(deviations.data),
      thresholdKm: {
        road: deviationThresholdKm('road', value(ROUTE_DEVIATION_SETTING_KEYS.road)),
        approximate: deviationThresholdKm(
          'approximate',
          value(ROUTE_DEVIATION_SETTING_KEYS.approximate),
        ),
      },
    };
  } catch {
    return null;
  }
}

/**
 * Asks the server to draw the route by road. True when it did (the screen
 * reloads to draw it); false when it could not, or there was nothing to do.
 * Never throws: the approximate trace stays.
 */
export async function requestRoadPath(client: Supabase, tripId: string): Promise<boolean> {
  try {
    const { data, error } = await client.functions.invoke<{ source?: string }>('trip-route-path', {
      body: { tripId },
    });
    return !error && data?.source === 'road';
  } catch {
    return false;
  }
}
