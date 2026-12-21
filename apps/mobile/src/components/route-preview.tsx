import {
  carrierLoadsCopy,
  directionsUrl,
  estimateRoadKm,
  formatDistance,
  isTruckPathProvider,
  isTruckRoute,
  loadRoadWaypoints,
  requestLoadRoad,
  roadsCopy,
  unitTypeLabels,
  type AssignedRoute,
  type LatLng,
  type LoadRoad,
  type UnitType,
} from '@transport/shared';
import { useEffect, useState } from 'react';
import { Linking, StyleSheet, Text, View } from 'react-native';

import { routeIsByRoad, routeLine } from '../lib/maps';
import type { Supabase } from '../lib/supabase';
import { lookOf, shape, spacing, useTheme, type Look } from '../theme';
import { routeDirectionsUrl, WazeCell } from './assigned-route';
import { MapNote, RouteMap, useWithoutStreets } from './route-map';
import { StatusRow } from './status-row';
import { Cell, Footnote, Group } from './ui';

const copy = carrierLoadsCopy.detail;

/** Legend for any route shown to a carrier: the route is Logística's suggestion. */
const SUGGESTED_ROUTE_LEGEND = 'Ruta sugerida por Logística';

interface Stop extends LatLng {
  city: string;
  state: string;
}

/** Whose road to ask for: a load that has no trip yet (D31-E5). */
export interface LoadEstimate {
  client: Pick<Supabase, 'functions'>;
  loadId: string;
  unitType: UnitType;
  weightKg: number;
  hazmat: boolean;
}

/**
 * The road of a load before it has a trip, asked to the server once per
 * load and version of it (it answers from its cache when it can): undefined while it is asked for,
 * null when there is none or nothing to ask.
 */
function useLoadRoad(
  estimate: LoadEstimate | null,
  pickup: LatLng,
  delivery: LatLng,
): LoadRoad | null | undefined {
  const [answer, setAnswer] = useState<{ key: string; road: LoadRoad | null }>();
  const client = estimate?.client;
  const loadId = estimate?.loadId;
  // Everything the road depends on: a load edited while the screen is open asks again.
  const key = [
    loadId,
    pickup.lat,
    pickup.lng,
    delivery.lat,
    delivery.lng,
    estimate?.unitType,
    estimate?.weightKg,
    estimate?.hazmat,
  ].join('|');
  useEffect(() => {
    if (!client || !loadId) return undefined;
    let active = true;
    void requestLoadRoad(client, loadId).then((road) => {
      if (active) setAnswer({ key, road });
    });
    return () => {
      active = false;
    };
  }, [client, loadId, key]);
  if (!loadId) return null;
  return answer?.key === key ? answer.road : undefined;
}

/**
 * The route of a load, as a group: the real map with the trace of the
 * assigned route (T3, D31-E1; components/route-map; without streets when
 * an Android has no key or no connection, X9 and X11),
 * and under it where the unit is free (when known), the pickup and the
 * delivery on a line of stops, with the empty and loaded km.
 * "Abrir en Google Maps" opens the navigation through the intermediate
 * points of the assigned corridor (`route`); without a corridor, "Abrir en
 * mapas" opens it from end to end. Neither needs a key. Before the trip
 * exists (`estimate`) the road is the load's own (X13), with the kilometres
 * and tolls of that estimate.
 */
export function RoutePreview({
  pickup,
  delivery,
  emptyLeg,
  route = null,
  estimate = null,
}: {
  pickup: Stop;
  delivery: Stop;
  emptyLeg: { km: number; start: LatLng & { city: string } } | null;
  /** The route the catalog assigns to the load's trip, or null without a corridor. */
  route?: AssignedRoute | null;
  /** Set while the load has no trip with its road. */
  estimate?: LoadEstimate | null;
}) {
  const { theme, colors } = useTheme();
  const styles = STYLES[theme];
  const road = useLoadRoad(estimate, pickup, delivery);
  const loadedKm = road?.distanceKm ?? route?.distanceKm ?? estimateRoadKm(pickup, delivery);
  const [withoutStreets, onStreets] = useWithoutStreets();
  const byRoad = road ? true : routeIsByRoad(route);
  const forTruck = road ? isTruckPathProvider(road.provider) : route && isTruckRoute(route);
  const navigates = route !== null || Boolean(road);
  return (
    <>
      <Group>
        <RouteMap
          line={road ? road.points : routeLine(pickup, delivery, route)}
          byRoad={byRoad}
          start={emptyLeg?.start}
          onStreets={onStreets}
        />
        <View style={styles.box}>
          {emptyLeg ? (
            <>
              <StopRow color={colors.textDim} label={emptyLeg.start.city} />
              <Leg text={copy.emptyLeg(formatDistance(emptyLeg.km), emptyLeg.start.city)} dashed />
            </>
          ) : (
            <Text style={styles.leg}>{copy.emptyLegUnknown}</Text>
          )}
          <StopRow color={colors.accent} label={`${pickup.city}, ${pickup.state}`} />
          <Leg text={copy.loadedLeg(formatDistance(loadedKm))} />
          <StopRow color={colors.info} label={`${delivery.city}, ${delivery.state}`} />
        </View>
        {road && estimate ? (
          <StatusRow
            title={roadsCopy.preview.summary(
              formatDistance(road.distanceKm),
              road.tolls?.cents ?? null,
            )}
            lines={[
              forTruck
                ? roadsCopy.preview.estimatedFor(unitTypeLabels[estimate.unitType])
                : roadsCopy.preview.estimatedWithoutTruck,
            ]}
          />
        ) : null}
        <Cell
          icon="navigate"
          role="link"
          title={navigates ? roadsCopy.map.openGoogleMaps : copy.openMaps}
          subtitle={navigates ? roadsCopy.map.openGoogleMapsHint : undefined}
          onPress={() =>
            void Linking.openURL(
              !route && road
                ? directionsUrl(pickup, delivery, emptyLeg?.start, loadRoadWaypoints(road))
                : routeDirectionsUrl(pickup, delivery, route, emptyLeg?.start),
            )
          }
        />
        {navigates ? <WazeCell delivery={delivery} /> : null}
      </Group>
      {navigates ? (
        <Footnote>
          {`${SUGGESTED_ROUTE_LEGEND}. `}
          {forTruck
            ? roadsCopy.map.navigationNotForTrucks
            : `${roadsCopy.truck.unchecked} ${roadsCopy.map.navigationNotForTrucks}`}
        </Footnote>
      ) : null}
      <MapNote
        withoutStreets={withoutStreets}
        byRoad={byRoad}
        noRoad={
          estimate
            ? road === undefined
              ? roadsCopy.preview.loading
              : roadsCopy.preview.unavailable
            : undefined
        }
      />
    </>
  );
}

function StopRow({ color, label }: { color: string; label: string }) {
  const styles = STYLES[useTheme().theme];
  return (
    <View style={styles.row}>
      <View style={[styles.dot, { backgroundColor: color }]} />
      <Text style={styles.stop}>{label}</Text>
    </View>
  );
}

function Leg({ text, dashed = false }: { text: string; dashed?: boolean }) {
  const styles = STYLES[useTheme().theme];
  return (
    <View style={styles.row}>
      <View style={styles.rail}>
        <View style={[styles.line, dashed ? styles.dashed : null]} />
      </View>
      <Text style={styles.leg}>{text}</Text>
    </View>
  );
}

/** The dots and the line between them share one column, as the trip's timeline (§1.7). */
const DOT = spacing.sm + spacing.xs / 2;

function makeStyles({ colors, type }: Look) {
  return StyleSheet.create({
    box: { padding: spacing.md, gap: spacing.xs },
    row: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm + spacing.xs },
    dot: { width: DOT, height: DOT, borderRadius: shape.pill },
    rail: { width: DOT, alignItems: 'center' },
    stop: type.headline,
    line: { width: 2, height: spacing.lg, backgroundColor: colors.accent },
    dashed: { backgroundColor: colors.separator },
    leg: type.footnote,
  });
}

const STYLES = { light: makeStyles(lookOf('light')), dark: makeStyles(lookOf('dark')) };
