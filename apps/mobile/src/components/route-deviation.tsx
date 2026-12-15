import {
  isRouteAvailable,
  isTruckRoute,
  routeDeviationCopy,
  type AssignedRoute,
  type RouteDeviation,
  type RoutePathSource,
} from '@transport/shared';
import { useEffect, useRef, useState } from 'react';
import { Text } from 'react-native';

import { loadTripRouteDeviations, requestRoadPath } from '../lib/route-deviation-api';
import type { Supabase } from '../lib/supabase';
import { useTheme } from '../theme';
import { StatusRow } from './status-row';
import { Footnote, Group, Notice, SectionHeader, TextCell } from './ui';

const c = routeDeviationCopy;

/**
 * "Fuera de ruta" (T5, D31-E2) over a trip while its truck is off the
 * assigned route: for the staff, how far and since when; for the operator,
 * that they are off it and should go back (their company was told).
 */
export function RouteDeviationNotice({
  deviation,
  viewer,
}: {
  deviation: RouteDeviation;
  viewer: 'operator' | 'staff';
}) {
  const { type } = useTheme();
  return (
    <Notice tone="attention" title={viewer === 'operator' ? c.operatorOffRoute : c.offRoute}>
      <Text style={type.subhead} testID="route-deviation-notice">
        {viewer === 'operator'
          ? c.operatorOffRouteBody(deviation.lastDistanceKm)
          : c.offRouteBody(deviation.lastDistanceKm, deviation.startedAt)}
      </Text>
    </Notice>
  );
}

/** The pill of an episode: with words, never only a colour. */
function pillOf(d: RouteDeviation) {
  if (d.endedAt === null) return { label: c.status.ongoing, tone: 'attention' as const };
  return d.endReason === 'trip_ended'
    ? { label: c.status.tripEnded, tone: 'inactive' as const }
    : { label: c.status.resumed, tone: 'done' as const };
}

/**
 * "Desvíos de la ruta" of a trip (T5): its episodes off the assigned route,
 * the latest first, and under them what counts as a deviation for its trace.
 */
export function RouteDeviationsSection({
  deviations,
  thresholdKm,
  pathSource,
}: {
  deviations: readonly RouteDeviation[];
  thresholdKm: number;
  pathSource: RoutePathSource;
}) {
  return (
    <>
      <SectionHeader title={c.section} />
      <Group>
        {deviations.length === 0 ? (
          <TextCell tone="dim">{`${c.empty} ${c.emptyHint}`}</TextCell>
        ) : (
          deviations.map((d) => (
            <StatusRow
              key={d.id}
              title={c.title(d)}
              lines={[d.endedAt === null ? null : c.ended(d), c.farthest(d.maxDistanceKm)]}
              pill={pillOf(d)}
            />
          ))
        )}
      </Group>
      <Footnote>{c.description(thresholdKm, pathSource)}</Footnote>
    </>
  );
}

/** How often, and how many times, a screen looks again for a road someone else asked for. */
export const ROAD_RETRY_MS = 10_000;
export const ROAD_RETRIES = 3;

/**
 * Asks once per assignment for the road trace of its route while it is not
 * drawn for its truck (T5, W5): the server draws it and stores it; `onRoad`
 * reloads the screen to draw it. Silent when it cannot. A route without a
 * corridor is nothing until it has its road (X8): when the answer is not the
 * road, another screen may be getting it, so it reloads a few times more.
 */
export function useRoadPathRequest(
  client: Supabase | null,
  tripId: string,
  route: Pick<AssignedRoute, 'path' | 'direct' | 'assignedAt'> | null | undefined,
  onRoad: () => void,
): void {
  const asked = useRef<string | null>(null);
  // The latest callback, so a parent render does not cancel a pending request.
  const onRoadRef = useRef(onRoad);
  useEffect(() => {
    onRoadRef.current = onRoad;
  }, [onRoad]);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const needed = route !== null && route !== undefined && !isTruckRoute(route);
  const missing = needed && !isRouteAvailable(route);
  const assignment = `${tripId} ${route?.assignedAt ?? ''}`;
  useEffect(() => {
    // A truck's road that goes away (the unit was edited) is asked for again.
    if (!needed) asked.current = null;
    if (!client || !needed || asked.current === assignment) return;
    asked.current = assignment;
    void requestRoadPath(client, tripId).then((road) => {
      if (road && mounted.current && asked.current === assignment) onRoadRef.current();
    });
  }, [client, tripId, assignment, needed]);
  useEffect(() => {
    if (!client || !missing) return undefined;
    let left = ROAD_RETRIES;
    const timer = setInterval(() => {
      onRoadRef.current();
      left -= 1;
      if (left === 0) clearInterval(timer);
    }, ROAD_RETRY_MS);
    return () => clearInterval(timer);
  }, [client, assignment, missing]);
}

/**
 * The open episode of a trip, for the operator's screen (T5): read when the
 * trip is (re)loaded; null while there is none or it cannot be read.
 */
export function useOpenRouteDeviation(
  client: Supabase | null,
  tripId: string,
  refreshKey: unknown,
): RouteDeviation | null {
  const [open, setOpen] = useState<RouteDeviation | null>(null);
  useEffect(() => {
    if (!client) return;
    let cancelled = false;
    void loadTripRouteDeviations(client, tripId).then((result) => {
      if (!cancelled) setOpen(result?.deviations.find((d) => d.endedAt === null) ?? null);
    });
    return () => {
      cancelled = true;
    };
  }, [client, tripId, refreshKey]);
  return open;
}
