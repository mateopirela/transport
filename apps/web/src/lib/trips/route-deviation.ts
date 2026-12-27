import 'server-only';

import {
  deviationThresholdKm,
  parseRouteDeviations,
  ROUTE_DEVIATION_SELECT,
  ROUTE_DEVIATION_SETTING_KEYS,
  ROUTE_DEVIATIONS_SHOWN,
  type RouteDeviation,
  type RoutePathSource,
} from '@transport/shared';

import type { Supabase } from '../viewer';

export interface TripRouteDeviations {
  /** The latest episodes off the route, the latest first (RLS: the carrier side and the admin). */
  deviations: RouteDeviation[];
  /** The thresholds in km for each kind of trace (platform settings, read by any signed-in user). */
  thresholdKm: Record<RoutePathSource, number>;
}

/**
 * The deviations of a trip from its assigned route (T5, D31-E2) and the
 * thresholds that decide them. A client never reaches this: the table's RLS
 * leaves the client out, and its screens never ask.
 */
export async function loadTripRouteDeviations(
  supabase: Supabase,
  tripId: string,
): Promise<TripRouteDeviations> {
  const [deviations, thresholdKm] = await Promise.all([
    supabase
      .from('trip_route_deviations')
      .select(ROUTE_DEVIATION_SELECT)
      .eq('trip_id', tripId)
      .order('started_at', { ascending: false })
      .limit(ROUTE_DEVIATIONS_SHOWN),
    loadRouteDeviationThresholds(supabase),
  ]);
  if (deviations.error) {
    throw new Error(`Trip route deviations query failed: ${deviations.error.message}`);
  }
  return { deviations: parseRouteDeviations(deviations.data), thresholdKm };
}

/** The thresholds in km (platform settings; the defaults when missing). */
export async function loadRouteDeviationThresholds(
  supabase: Supabase,
): Promise<Record<RoutePathSource, number>> {
  const settings = await supabase
    .from('platform_settings')
    .select('key, value')
    .in('key', Object.values(ROUTE_DEVIATION_SETTING_KEYS));
  if (settings.error) throw new Error(`Route deviation settings failed: ${settings.error.message}`);
  const value = (key: string) => settings.data.find((s) => s.key === key)?.value;
  return {
    road: deviationThresholdKm('road', value(ROUTE_DEVIATION_SETTING_KEYS.road)),
    approximate: deviationThresholdKm(
      'approximate',
      value(ROUTE_DEVIATION_SETTING_KEYS.approximate),
    ),
  };
}

/**
 * The admin's view of a trip's deviations (T5): null when the trip has no
 * assigned route or it is still without its road (nothing to deviate from), else its episodes, the
 * thresholds and the kind of trace it is measured against.
 */
export async function tripRouteDeviations(
  supabase: Supabase,
  tripId: string,
): Promise<(TripRouteDeviations & { pathSource: RoutePathSource }) | null> {
  const route = await supabase
    .from('trip_routes')
    .select('catalog_corridor_id, path_source')
    .eq('trip_id', tripId)
    .maybeSingle();
  if (route.error) throw new Error(`Trip route query failed: ${route.error.message}`);
  if (!route.data) return null;
  const pathSource: RoutePathSource = route.data.path_source === 'road' ? 'road' : 'approximate';
  if (route.data.catalog_corridor_id === null && pathSource !== 'road') return null;
  return { ...(await loadTripRouteDeviations(supabase, tripId)), pathSource };
}
