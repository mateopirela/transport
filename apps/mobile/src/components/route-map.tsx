import { roadsCopy, type LatLng } from '@transport/shared';
import Constants from 'expo-constants';
import { useCallback, useState } from 'react';
import { Platform, StyleSheet, Text, View } from 'react-native';
import MapView, { Marker, Polyline, PROVIDER_DEFAULT, PROVIDER_GOOGLE } from 'react-native-maps';

import {
  amazonMapKey,
  mapKeysFrom,
  mapProviderFor,
  regionFor,
  type MapProvider,
} from '../lib/maps';
import { lookOf, shape, spacing, useTheme, type Look } from '../theme';
import { TripMap } from './trip-map';

const copy = roadsCopy.map;

const HEIGHT = 220;
const LEGEND_DOT = spacing.sm;
const ROUTE_WIDTH = 4;
const EMPTY_LEG_WIDTH = 2;
const EMPTY_LEG_DASH = [spacing.sm, spacing.sm];

/**
 * The provider this build draws its maps with (lib/maps.ts): Google's SDK
 * with its key, Apple's maps on an iPhone without one, Amazon Location's on an
 * Android with its key (X11), and none on an Android without any, where
 * RouteMap draws the route without streets.
 */
export function mapProvider(): MapProvider {
  return mapProviderFor(Platform.OS, mapKeysFrom(Constants.expoConfig?.extra), amazonMapKey());
}

/**
 * Whether to say that the map has no streets. Amazon's says it as it goes
 * (`onStreets` of RouteMap): without connection it draws the route alone.
 */
export function useWithoutStreets(): [boolean, (shown: boolean) => void] {
  const [without, setWithout] = useState(mapProvider() === null);
  const onStreets = useCallback((shown: boolean) => setWithout(!shown), []);
  return [without, onStreets];
}

const toCoordinate = (p: LatLng) => ({ latitude: p.lat, longitude: p.lng });

/**
 * The real map of a route (T3, D31-E1): the line from the pickup to the
 * delivery through the points of the assigned route (`line`, see routeLine),
 * its two ends marked and named in the legend, and, for a load, where the
 * unit is free (`start`) joined to the pickup with a dashed line. It is an
 * overview, not a navigator: it does not pan or zoom inside the page (the
 * page scrolls over it) and "Abrir en Google Maps" opens the navigation.
 * On Android with Amazon's key (X11), and without a provider (X9), TripMap
 * draws it: with streets, or alone, which the screen says under the group. Nothing without points. It
 * reaches the edges of the group it sits in.
 */
export function RouteMap({
  line,
  start,
  onStreets,
}: {
  /** The route to draw, pickup first and delivery last (at least two points). */
  line: readonly LatLng[];
  /** Where the unit is free before the pickup, with its city. */
  start?: (LatLng & { city: string }) | null | undefined;
  /** See TripMap; only Amazon's map and the one without streets call it. */
  onStreets?: (shown: boolean) => void;
}) {
  const { theme, colors } = useTheme();
  const styles = STYLES[theme];
  const provider = mapProvider();
  const origin = line[0];
  const destination = line.at(-1);
  const region = regionFor(start ? [start, ...line] : line);
  if (!origin || !destination || line.length < 2 || !region) return null;
  if (provider === null || provider === 'amazon') {
    return (
      <TripMap
        label={copy.label}
        emphasizeRoute
        onStreets={onStreets}
        trips={[{ key: 'route', origin, destination, route: line, start, position: null }]}
      />
    );
  }
  return (
    <View style={styles.box}>
      <MapView
        accessibilityLabel={copy.label}
        style={StyleSheet.absoluteFill}
        provider={provider === 'google' ? PROVIDER_GOOGLE : PROVIDER_DEFAULT}
        region={region}
        userInterfaceStyle={theme}
        scrollEnabled={false}
        zoomEnabled={false}
        rotateEnabled={false}
        pitchEnabled={false}
        toolbarEnabled={false}
        // Android: a static bitmap of the map, which costs far less inside a scrolling page.
        liteMode
        pointerEvents="none"
      >
        {start ? (
          <>
            <Polyline
              coordinates={[toCoordinate(start), toCoordinate(origin)]}
              strokeColor={colors.textDim}
              strokeWidth={EMPTY_LEG_WIDTH}
              lineDashPattern={EMPTY_LEG_DASH}
            />
            <Marker
              coordinate={toCoordinate(start)}
              title={start.city}
              pinColor={colors.textDim}
              tracksViewChanges={false}
            />
          </>
        ) : null}
        <Polyline
          coordinates={line.map(toCoordinate)}
          strokeColor={colors.accent}
          strokeWidth={ROUTE_WIDTH}
        />
        <Marker
          coordinate={toCoordinate(origin)}
          title={copy.origin}
          pinColor={colors.accent}
          tracksViewChanges={false}
        />
        <Marker
          coordinate={toCoordinate(destination)}
          title={copy.destination}
          pinColor={colors.info}
          tracksViewChanges={false}
        />
      </MapView>
      {/* The ends are told apart by name, not only by the colour of their pins. */}
      <View style={styles.legend}>
        <LegendDot color={colors.accent} label={copy.origin} />
        <LegendDot color={colors.info} label={copy.destination} />
      </View>
    </View>
  );
}

function LegendDot({ color, label }: { color: string; label: string }) {
  const styles = STYLES[useTheme().theme];
  return (
    <View style={styles.legendItem}>
      <View style={[styles.legendDot, { backgroundColor: color }]} />
      <Text style={styles.legendText}>{label}</Text>
    </View>
  );
}

function makeStyles({ colors, type }: Look) {
  return StyleSheet.create({
    box: { height: HEIGHT, backgroundColor: colors.surfaceHigh, overflow: 'hidden' },
    legend: {
      position: 'absolute',
      left: spacing.sm,
      bottom: spacing.sm,
      flexDirection: 'row',
      gap: spacing.sm + spacing.xs,
      paddingHorizontal: spacing.sm + spacing.xs,
      paddingVertical: spacing.xs,
      borderRadius: shape.tag,
      backgroundColor: colors.cell,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: colors.separator,
    },
    legendItem: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs },
    legendDot: { width: LEGEND_DOT, height: LEGEND_DOT, borderRadius: LEGEND_DOT / 2 },
    legendText: type.caption,
  });
}

const STYLES = { light: makeStyles(lookOf('light')), dark: makeStyles(lookOf('dark')) };
