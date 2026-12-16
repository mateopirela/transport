import {
  carrierLoadsCopy,
  estimateRoadKm,
  formatDistance,
  roadsCopy,
  type AssignedRoute,
  type LatLng,
} from '@transport/shared';
import * as Linking from 'expo-linking';
import { StyleSheet, Text, View } from 'react-native';

import { routeIsByRoad, routeLine } from '../lib/maps';
import { lookOf, shape, spacing, useTheme, type Look } from '../theme';
import { routeDirectionsUrl, WazeCell } from './assigned-route';
import { MapNote, RouteMap, useWithoutStreets } from './route-map';
import { Cell, Footnote, Group } from './ui';

const copy = carrierLoadsCopy.detail;

interface Stop extends LatLng {
  city: string;
  state: string;
}

/**
 * The route of a load, as a group: the real map with the trace of the
 * assigned route (T3, D31-E1; components/route-map; without streets when
 * an Android has no key or no connection, X9 and X11),
 * and under it where the unit is free (when known), the pickup and the
 * delivery on a line of stops, with the empty and loaded km.
 * "Abrir en Google Maps" opens the navigation through the intermediate
 * points of the assigned corridor (`route`); without a corridor, "Abrir en
 * mapas" opens it from end to end. Neither needs a key.
 */
export function RoutePreview({
  pickup,
  delivery,
  emptyLeg,
  route = null,
}: {
  pickup: Stop;
  delivery: Stop;
  emptyLeg: { km: number; start: LatLng & { city: string } } | null;
  /** The route the catalog assigns to the load's trip, or null without a corridor. */
  route?: AssignedRoute | null;
}) {
  const { theme, colors } = useTheme();
  const styles = STYLES[theme];
  const loadedKm = estimateRoadKm(pickup, delivery);
  const [withoutStreets, onStreets] = useWithoutStreets();
  const byRoad = routeIsByRoad(route);
  return (
    <>
      <Group>
        <RouteMap
          line={routeLine(pickup, delivery, route)}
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
        <Cell
          icon="navigate"
          role="link"
          title={route ? roadsCopy.map.openGoogleMaps : copy.openMaps}
          subtitle={route ? roadsCopy.map.openGoogleMapsHint : undefined}
          onPress={() =>
            void Linking.openURL(routeDirectionsUrl(pickup, delivery, route, emptyLeg?.start))
          }
        />
        {route ? <WazeCell delivery={delivery} /> : null}
      </Group>
      {route ? (
        <Footnote>{`${roadsCopy.truck.unchecked} ${roadsCopy.map.navigationNotForTrucks}`}</Footnote>
      ) : null}
      <MapNote withoutStreets={withoutStreets} byRoad={byRoad} />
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
