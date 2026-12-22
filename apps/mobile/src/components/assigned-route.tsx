import {
  appAdjustmentsCopy,
  assignedRouteTollSegments,
  assignedRouteWaypoints,
  directionsUrl,
  formatDateTime,
  formatDistance,
  isRouteAvailable,
  isTruckRoute,
  roadsCopy,
  routeAcknowledgementError,
  wazeUrl,
  type AssignedRoute,
  type LatLng,
} from '@transport/shared';
import { useImperativeHandle, useRef, useState, type Ref } from 'react';
import { Linking, Text } from 'react-native';

import { routeIsByRoad, routeLine } from '../lib/maps';
import { isRetryableError } from '../lib/trip-queue';
import { useTheme } from '../theme';
import { MapNote, RouteMap, useWithoutStreets } from './route-map';
import { Sheet, type SheetHandle } from './sheet';
import { StatusRow } from './status-row';
import { Button, Cell, Checkbox, ErrorText, Footnote, Group, Notice, SectionHeader } from './ui';

const copy = roadsCopy;
const local = appAdjustmentsCopy.route;

/**
 * "920 km · 6 tramos: 5 de cuota y 1 libre"; without a corridor (X8) only its
 * kilometres: its one segment is the whole road.
 */
export function routeSummary(
  route: Pick<AssignedRoute, 'segments' | 'distanceKm' | 'direct'>,
): string {
  if (route.direct) return copy.distance(formatDistance(route.distanceKm));
  const { toll, free } = assignedRouteTollSegments(route);
  return local.summary(formatDistance(route.distanceKm), copy.segmentsSummary(toll, free));
}

/**
 * Where "Abrir en Google Maps" goes (directionsUrl, the universal link of
 * Google Maps: no key needed): from the pickup to the delivery through the
 * intermediate points of the assigned route (the corridor's, or some of its
 * road without one, X8), so the navigation follows it and not its own way. `start` is where the unit is free before the pickup.
 */
export function routeDirectionsUrl(
  pickup: LatLng,
  delivery: LatLng,
  route:
    | (Pick<AssignedRoute, 'segments'> & Partial<Pick<AssignedRoute, 'direct' | 'path'>>)
    | null
    | undefined,
  start?: LatLng | null,
): string {
  return directionsUrl(pickup, delivery, start, route ? assignedRouteWaypoints(route) : []);
}

/**
 * Whose eyes read the confirmation: the operator's own ("Confirmaste la
 * ruta…") or the staff's ("El operador confirmó…").
 */
export type RouteViewer = 'operator' | 'staff';

/** What the section says about the confirmation, or null for a route of the catalog. */
export function acknowledgementLine(
  route: Pick<AssignedRoute, 'source' | 'acknowledgedAt'>,
  viewer: RouteViewer,
): string | null {
  if (route.source !== 'trip') return null;
  if (route.acknowledgedAt) {
    const when = formatDateTime(route.acknowledgedAt);
    return viewer === 'operator' ? copy.acknowledge.doneAt(when) : copy.acknowledge.doneStaff(when);
  }
  return viewer === 'operator' ? copy.mandatoryHint : copy.acknowledge.pendingStaff;
}

/**
 * What the trace of a route considers (W5, D31-E3): a truck's, the size
 * and weight recorded for the unit (X6) or those of its kind; any other one, nothing of a truck.
 */
export function truckRouteText(route: Partial<Pick<AssignedRoute, 'path'>>): string {
  if (!isTruckRoute(route)) return copy.truck.unchecked;
  return route.path?.measured ? copy.truck.profileMeasured : copy.truck.profile;
}

/**
 * "Abrir en Waze", next to "Abrir en Google Maps": straight to the delivery,
 * because Waze takes no intermediate points.
 */
export function WazeCell({ delivery }: { delivery: LatLng }) {
  return (
    <Cell
      icon="navigate"
      role="link"
      title={copy.map.openWaze}
      subtitle={copy.map.openWazeHint}
      onPress={() => void Linking.openURL(wazeUrl(delivery))}
    />
  );
}

/** "Ruta sugerida por Logística" (N5), under every map that draws the platform's route. */
export function RouteLegend() {
  return <Footnote>{`${copy.legend.title}. ${copy.legend.hint}`}</Footnote>;
}

/**
 * "Ruta asignada" of a trip (T3, D31-E1): the real map with the trace of the
 * route (drawn without streets when there is no map, X9), the corridor
 * with its kilometres and how many segments charge tolls, each segment with
 * "Cuota" or "Libre", "Abrir en Google Maps" with the points of the corridor
 * and "Abrir en Waze". It says whether the trace is for the truck (W5). It is
 * labelled "Ruta obligatoria"; the line under it says whether the operator
 * confirmed it. A route still without its road (X8) says only that it is not
 * available: no straight line stands in for it.
 */
export function AssignedRouteSection({
  route,
  pickup,
  delivery,
  viewer,
  started = false,
}: {
  route: AssignedRoute;
  pickup: LatLng;
  delivery: LatLng;
  viewer: RouteViewer;
  /** The trip already left: a road that was not drawn by then never will be. */
  started?: boolean;
}) {
  const [withoutStreets, onStreets] = useWithoutStreets();
  if (!isRouteAvailable(route)) {
    return (
      <>
        <SectionHeader title={copy.section} />
        <Group>
          <StatusRow
            title={copy.pending.title}
            lines={[started ? copy.pending.started : copy.pending[viewer]]}
          />
        </Group>
      </>
    );
  }
  const line = routeLine(pickup, delivery, route);
  const byRoad = routeIsByRoad(route);
  const status = acknowledgementLine(route, viewer);
  const truck = isTruckRoute(route);
  const tolls = truck ? route.path?.tolls : null;
  const tollsBy = route.path?.provider === 'aws' ? 'aws' : 'here';
  return (
    <>
      <SectionHeader title={copy.section} />
      {truck ? null : <Notice tone="warning">{copy.truck.unchecked}</Notice>}
      <Group>
        <RouteMap line={line} byRoad={byRoad} onStreets={onStreets} />
        <StatusRow
          strong
          title={route.corridor.name}
          lines={[routeSummary(route)]}
          pill={{ label: copy.mandatory, tone: 'attention' }}
        />
        {truck ? (
          <StatusRow
            title={copy.truck.label}
            lines={[
              ...(tolls ? [copy.truck.tolls(tolls.cents, tolls.at, tollsBy)] : []),
              truckRouteText(route),
            ]}
          />
        ) : null}
        {(route.direct ? [] : route.segments).map((segment) => (
          <Cell
            key={segment.id}
            title={segment.highway ? `${segment.name} · ${segment.highway}` : segment.name}
            subtitle={`${local.segmentEnds(segment.from.city, segment.to.city)} · ${formatDistance(
              segment.distanceKm,
            )}`}
            pill={{
              label: copy.segmentKind(segment.isToll),
              tone: segment.isToll ? 'pending' : 'inactive',
            }}
          />
        ))}
        <Cell
          icon="navigate"
          role="link"
          title={copy.map.openGoogleMaps}
          subtitle={copy.map.openGoogleMapsHint}
          onPress={() => void Linking.openURL(routeDirectionsUrl(pickup, delivery, route))}
        />
        <WazeCell delivery={delivery} />
      </Group>
      <RouteLegend />
      <Footnote>{copy.map.navigationNotForTrucks}</Footnote>
      <MapNote withoutStreets={withoutStreets} byRoad={byRoad} />
      {status ? <Footnote>{status}</Footnote> : null}
    </>
  );
}

export interface RouteAckSheetHandle {
  open: () => void;
}

/**
 * The operator's confirmation of the assigned route before leaving (D31-E1):
 * the corridor and its summary, what its trace considers of a truck (W5), the
 * box "Seguiré la ruta asignada" and "Confirmar ruta", which stays off until
 * the box is ticked. `confirm` calls acknowledge_trip_route; when it fails the
 * sheet stays open and says why (no connection: the confirmation is never
 * queued on the phone). A trip whose route is gone has nothing left to
 * confirm, so that closes it too. When another road replaced the one shown
 * (X8) `onChanged` reloads it, and the box has to be ticked again.
 */
export function RouteAckSheet({
  ref,
  route,
  confirm,
  onConfirmed,
  onChanged,
}: {
  ref: Ref<RouteAckSheetHandle>;
  route: Pick<AssignedRoute, 'corridor' | 'segments' | 'distanceKm' | 'path' | 'direct'>;
  confirm: () => Promise<void>;
  onConfirmed: () => void;
  onChanged?: () => void;
}) {
  const { type } = useTheme();
  const sheet = useRef<SheetHandle>(null);
  const [checked, setChecked] = useState(false);
  // Another road under an open sheet: what was ticked was the old one.
  const version = route.path?.drawnAt;
  const [reviewed, setReviewed] = useState(version);
  if (reviewed !== version) {
    setReviewed(version);
    setChecked(false);
  }
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useImperativeHandle(
    ref,
    () => ({
      open: () => {
        setChecked(false);
        setError(null);
        sheet.current?.open();
      },
    }),
    [],
  );

  async function submit() {
    if (!checked || busy) return;
    setBusy(true);
    setError(null);
    try {
      await confirm();
    } catch (failure) {
      const known = routeAcknowledgementError(
        typeof failure === 'object' && failure !== null && 'message' in failure
          ? String(failure.message)
          : null,
      );
      // No route any more: nothing to confirm, the trip reloads without the step.
      if (known !== 'none') {
        setError(
          known
            ? copy.acknowledge.errors[known]
            : isRetryableError(failure)
              ? local.offline
              : copy.acknowledge.errors.generic,
        );
        if (known === 'changed') {
          setChecked(false);
          onChanged?.();
        }
        setBusy(false);
        return;
      }
    }
    setBusy(false);
    sheet.current?.close();
    onConfirmed();
  }

  return (
    <Sheet ref={sheet} title={copy.acknowledge.title}>
      <Text style={type.body}>{copy.acknowledge.body}</Text>
      <Text style={type.headline}>{route.corridor.name}</Text>
      <Text style={type.footnote}>{routeSummary(route)}</Text>
      <RouteLegend />
      <Notice
        tone={isTruckRoute(route) ? 'info' : 'warning'}
        title={isTruckRoute(route) ? copy.truck.label : undefined}
      >
        {truckRouteText(route)}
      </Notice>
      <Checkbox checked={checked} onChange={setChecked}>
        {copy.acknowledge.checkbox}
      </Checkbox>
      {error ? <ErrorText>{error}</ErrorText> : null}
      <Button
        label={copy.acknowledge.submit}
        disabled={!checked}
        loading={busy}
        onPress={() => void submit()}
      />
    </Sheet>
  );
}
