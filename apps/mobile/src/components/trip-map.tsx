import { carrierTripsCopy, projectToBox, type LatLng } from '@transport/shared';
import { useEffect, useMemo, useState } from 'react';
import { Linking, Pressable, StyleSheet, Text, View } from 'react-native';

import {
  AMAZON_MAPS_ATTRIBUTION,
  amazonMapKey,
  MAP_LINE_WIDTH as LINE_WIDTH,
  MAP_ROUTE_WIDTH as ROUTE_WIDTH,
  mapShapes,
  sketchLine,
  type MapTrip,
} from '../lib/maps';
import { lookOf, shape, spacing, useTheme, type Look } from '../theme';
import { StreetMap } from './street-map';

const copy = carrierTripsCopy.monitor;

const HEIGHT = 220;
const PADDING = spacing.lg;
/** The strip of the legend, at the bottom: nothing is drawn under it. */
const LEGEND_ROOM = spacing.lg + spacing.sm;
/** Dots of the stops, of the trail's ends and of the last position (numbered). */
const STOP_DOT = spacing.sm + 2;
const POSITION_DOT = spacing.lg - 2;
const LEGEND_DOT = spacing.sm;

/** How long the streets may take before the screen says the map has none. */
const STREETS_WAIT_MS = 10_000;
const ATTRIBUTION_SLOP = spacing.md;

/**
 * Map of trips on the road: origin, destination, the trail and the last
 * position of each, numbered as in the list below it, and the trace of its
 * route when the caller has it. An Android build with its Amazon Location key
 * draws them over the streets (X11, components/street-map). The schematic map
 * covers it until the streets are drawn, and stays without a key, without
 * connection or when the map refuses the key: it needs nothing from outside.
 * Coordinates are projected into the box with one shared scale, north up, with
 * the legend on a solid tag under the drawing. It is also what RouteMap shows
 * without a map of the phone (X9), with the route as the main line
 * (`emphasizeRoute`). It reaches the edges of the group it sits in (§1.7),
 * which rounds and outlines it.
 */
export function TripMap({
  trips,
  label,
  emphasizeRoute = false,
  onStreets,
}: {
  trips: readonly MapTrip[];
  label?: string;
  emphasizeRoute?: boolean;
  /** Whether the streets are shown; false only once they fail or take too long. */
  onStreets?: (shown: boolean) => void;
}) {
  const { theme, colors } = useTheme();
  const styles = STYLES[theme];
  const [width, setWidth] = useState(0);
  // The theme the streets were drawn in: another one is another map to wait for.
  const [drawnIn, setDrawnIn] = useState<typeof theme | null>(null);
  const shapes = useMemo(
    () => (StreetMap && amazonMapKey() ? mapShapes(trips, colors, emphasizeRoute) : null),
    [trips, colors, emphasizeRoute],
  );
  const streets = shapes !== null && drawnIn === theme;
  const drawn = useMemo(
    () => (width > 0 && !streets ? layoutTrips(trips, width) : []),
    [trips, width, streets],
  );
  const hasPosition = trips.some((t) => t.position);

  useEffect(() => {
    if (streets) {
      onStreets?.(true);
      return;
    }
    const wait = setTimeout(() => onStreets?.(false), STREETS_WAIT_MS);
    return () => clearTimeout(wait);
  }, [streets, onStreets]);

  return (
    <View style={styles.box}>
      {StreetMap && shapes ? (
        <StreetMap shapes={shapes} onStreets={(shown) => setDrawnIn(shown ? theme : null)} />
      ) : null}
      <View
        accessible
        accessibilityLabel={label ?? (streets ? copy.withStreets : copy.placeholder)}
        style={[StyleSheet.absoluteFill, streets ? null : styles.sketch]}
        onLayout={(e) => setWidth(e.nativeEvent.layout.width)}
      >
        {drawn.map((t, index) => (
          <View key={t.key} style={StyleSheet.absoluteFill} pointerEvents="none">
            {t.start ? <Line points={[t.start, t.origin]} color={colors.textDim} /> : null}
            <Line
              points={t.route}
              color={emphasizeRoute ? colors.accent : colors.textDim}
              width={emphasizeRoute ? ROUTE_WIDTH : LINE_WIDTH}
            />
            <Line points={t.trail} color={colors.accent} />
            {t.start ? <Dot at={t.start} color={colors.textDim} size={STOP_DOT} /> : null}
            <Dot at={t.origin} color={colors.accent} size={STOP_DOT} />
            <Dot at={t.destination} color={colors.info} size={STOP_DOT} />
            {t.position ? (
              <Dot
                at={t.position}
                color={colors.text}
                size={POSITION_DOT}
                label={String(index + 1)}
              />
            ) : null}
          </View>
        ))}
        <View style={styles.legend}>
          <LegendDot color={colors.accent} label={copy.origin} />
          <LegendDot color={colors.info} label={copy.destination} />
          {hasPosition ? <LegendDot color={colors.text} label={copy.lastPosition} /> : null}
        </View>
      </View>
      {streets ? (
        <Pressable
          accessibilityRole="link"
          hitSlop={ATTRIBUTION_SLOP}
          style={styles.attribution}
          onPress={() => void Linking.openURL(AMAZON_MAPS_ATTRIBUTION.url)}
        >
          <Text style={styles.legendText}>{AMAZON_MAPS_ATTRIBUTION.text}</Text>
        </Pressable>
      ) : null}
    </View>
  );
}

interface Point {
  x: number;
  y: number;
}

/** Every trip projected into the box over the legend, all with one scale. */
function layoutTrips(trips: readonly MapTrip[], width: number) {
  const points: LatLng[] = [];
  // Where each list of points starts and ends once they are all projected together.
  const add = (list: readonly LatLng[]) => {
    const from = points.length;
    points.push(...list);
    return [from, points.length] as const;
  };
  const spans = trips.map((t) => ({
    ends: add([t.origin, t.destination]),
    route: add(t.route && t.route.length > 1 ? sketchLine(t.route) : [t.origin, t.destination]),
    trail: add(sketchLine(t.trail ?? [])),
    position: add(t.position ? [t.position] : []),
    start: add(t.start ? [t.start] : []),
  }));
  const projected = projectToBox(points, {
    width,
    height: HEIGHT - LEGEND_ROOM,
    padding: PADDING,
  });
  const at = ([from, to]: readonly [number, number]): Point[] => projected.slice(from, to);
  return trips.flatMap((t, i) => {
    const span = spans[i];
    const [origin, destination] = span ? at(span.ends) : [];
    if (!span || !origin || !destination) return [];
    return [
      {
        key: t.key,
        origin,
        destination,
        route: at(span.route),
        trail: at(span.trail),
        position: at(span.position)[0] ?? null,
        start: at(span.start)[0] ?? null,
      },
    ];
  });
}

/** A line through points, as straight strokes whose round ends overlap at each bend. */
function Line({
  points,
  color,
  width = LINE_WIDTH,
}: {
  points: readonly Point[];
  color: string;
  width?: number;
}) {
  return points
    .slice(1)
    .map((p, i) => <Segment key={i} from={points[i] ?? p} to={p} color={color} width={width} />);
}

function Dot({
  at,
  color,
  size,
  label,
}: {
  at: Point;
  color: string;
  size: number;
  label?: string;
}) {
  const styles = STYLES[useTheme().theme];
  return (
    <View
      style={[
        styles.dot,
        {
          left: at.x - size / 2,
          top: at.y - size / 2,
          width: size,
          height: size,
          borderRadius: size / 2,
          backgroundColor: color,
        },
      ]}
    >
      {label ? <Text style={styles.dotLabel}>{label}</Text> : null}
    </View>
  );
}

/** A straight line between two points: a thin view rotated around its center. */
function Segment({
  from,
  to,
  color,
  width,
}: {
  from: Point;
  to: Point;
  color: string;
  width: number;
}) {
  const styles = STYLES[useTheme().theme];
  const length = Math.hypot(to.x - from.x, to.y - from.y) + width;
  if (length <= width) return null;
  const angle = Math.atan2(to.y - from.y, to.x - from.x);
  return (
    <View
      style={[
        styles.segment,
        {
          backgroundColor: color,
          width: length,
          height: width,
          borderRadius: width / 2,
          left: (from.x + to.x) / 2 - length / 2,
          top: (from.y + to.y) / 2 - width / 2,
          transform: [{ rotate: `${angle}rad` }],
        },
      ]}
    />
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
    sketch: { backgroundColor: colors.surfaceHigh },
    dot: { position: 'absolute', alignItems: 'center', justifyContent: 'center' },
    dotLabel: { ...type.caption, fontFamily: type.headline.fontFamily, color: colors.bg },
    segment: { position: 'absolute' },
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
    attribution: {
      position: 'absolute',
      right: 0,
      top: 0,
      paddingHorizontal: spacing.sm,
      backgroundColor: colors.cell,
    },
  });
}

const STYLES = { light: makeStyles(lookOf('light')), dark: makeStyles(lookOf('dark')) };
