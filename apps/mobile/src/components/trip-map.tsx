import { carrierTripsCopy, projectToBox, type LatLng } from '@transport/shared';
import { useMemo, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { sketchLine } from '../lib/maps';
import { lookOf, shape, spacing, useTheme, type Look } from '../theme';

const copy = carrierTripsCopy.monitor;

const HEIGHT = 220;
const PADDING = spacing.lg;
/** The strip of the legend, at the bottom: nothing is drawn under it. */
const LEGEND_ROOM = spacing.lg + spacing.sm;
const LINE_WIDTH = 2;
const ROUTE_WIDTH = 4;
/** Dots of the stops, of the trail's ends and of the last position (numbered). */
const STOP_DOT = spacing.sm + 2;
const POSITION_DOT = spacing.lg - 2;
const LEGEND_DOT = spacing.sm;

export interface MapTrip {
  key: string;
  origin: LatLng;
  destination: LatLng;
  /** Last GPS point, if any. */
  position: LatLng | null;
  /** Earlier GPS points, oldest first (detail screen only). */
  trail?: readonly LatLng[];
  /** The line of its route (routeLine), drawn instead of a straight stroke between the ends. */
  route?: readonly LatLng[] | undefined;
  /** Where the unit is free before the pickup, joined to it (a load's route only). */
  start?: LatLng | null | undefined;
}

/**
 * Schematic map of trips on the road: origin, destination, the trail and the
 * last position of each, numbered as in the list below it, and the trace of
 * its route when the caller has it. It needs no Maps SDK key: coordinates are
 * projected into the box with one shared scale, north up, with the legend on
 * a solid tag under the drawing. It is also what RouteMap shows in a build
 * without a map (X9), with the route as the main line (`emphasizeRoute`). It
 * reaches the edges of the group it sits in (§1.7), which rounds and outlines it.
 */
export function TripMap({
  trips,
  label = copy.placeholder,
  emphasizeRoute = false,
}: {
  trips: readonly MapTrip[];
  label?: string;
  emphasizeRoute?: boolean;
}) {
  const { theme, colors } = useTheme();
  const styles = STYLES[theme];
  const [width, setWidth] = useState(0);
  const drawn = useMemo(() => (width > 0 ? layoutTrips(trips, width) : []), [trips, width]);
  const hasPosition = trips.some((t) => t.position);

  return (
    <View
      accessible
      accessibilityLabel={label}
      style={styles.box}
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
  });
}

const STYLES = { light: makeStyles(lookOf('light')), dark: makeStyles(lookOf('dark')) };
