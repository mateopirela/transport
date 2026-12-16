import { carrierTripsCopy, projectToBox, type LatLng } from '@transport/shared';
import { useEffect, useMemo, useState } from 'react';
import { Linking, Modal, Pressable, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import {
  AMAZON_MAPS_ATTRIBUTION,
  amazonMapKey,
  MAP_LINE_WIDTH as LINE_WIDTH,
  MAP_ROUTE_WIDTH as ROUTE_WIDTH,
  mapShapes,
  sketchLine,
  type MapTrip,
} from '../lib/maps';
import { iconSize, lookOf, shape, spacing, useTheme, type Look } from '../theme';
import { Icon } from './icons';
import { StreetMap } from './street-map';
import { Button } from './ui';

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
const CLOSE_ROOM = { padding: spacing.md };

/**
 * Map of trips on the road: origin, destination, the trail and the last
 * position of each, numbered as in the list below it, and the trace of its
 * route when the caller has it. An Android build with its Amazon Location key
 * draws them over the streets (X11, components/street-map). The schematic map
 * covers it until the streets are drawn, and stays without a key, without
 * connection or when the map refuses the key: it needs nothing from outside.
 * With streets, a tap opens the map over the whole screen, where it moves and
 * zooms down to each street: a long trip in the page only shows its cities.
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
  const { box } = useTheme();
  const insets = useSafeAreaInsets();
  const [open, setOpen] = useState(false);
  const close = () => setOpen(false);
  const map = { trips, label, emphasizeRoute };
  return (
    <>
      <MapCanvas {...map} onStreets={onStreets} onOpen={() => setOpen(true)} />
      <Modal visible={open} animationType="slide" onRequestClose={close}>
        <View style={[box.page, { paddingTop: insets.top, paddingBottom: insets.bottom }]}>
          <MapCanvas {...map} full />
          <View style={CLOSE_ROOM}>
            <Button label={copy.collapse} variant="secondary" onPress={close} />
          </View>
        </View>
      </Modal>
    </>
  );
}

/** One map: in the page, where it lets the page scroll, or `full` screen, where it moves. */
function MapCanvas({
  trips,
  label,
  emphasizeRoute,
  full = false,
  onStreets,
  onOpen,
}: {
  trips: readonly MapTrip[];
  label: string | undefined;
  emphasizeRoute: boolean;
  full?: boolean;
  onStreets?: ((shown: boolean) => void) | undefined;
  onOpen?: () => void;
}) {
  const { theme, colors } = useTheme();
  const styles = STYLES[theme];
  const [size, setSize] = useState({ width: 0, height: 0 });
  // The theme the streets were drawn in: another one is another map to wait for.
  const [drawnIn, setDrawnIn] = useState<typeof theme | null>(null);
  const shapes = useMemo(
    () => (StreetMap && amazonMapKey() ? mapShapes(trips, colors, emphasizeRoute) : null),
    [trips, colors, emphasizeRoute],
  );
  const streets = shapes !== null && drawnIn === theme;
  const drawn = useMemo(
    () => (size.width > 0 && !streets ? layoutTrips(trips, size) : []),
    [trips, size, streets],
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
    <View style={full ? styles.full : styles.box}>
      {StreetMap && shapes ? (
        <StreetMap
          shapes={shapes}
          interactive={full}
          onStreets={(shown) => setDrawnIn(shown ? theme : null)}
        />
      ) : null}
      <View
        accessible
        accessibilityLabel={label ?? (streets ? copy.withStreets : copy.placeholder)}
        pointerEvents="none"
        style={[StyleSheet.absoluteFill, streets ? null : styles.sketch]}
        onLayout={(e) => setSize(e.nativeEvent.layout)}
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
      {streets && onOpen ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={copy.expand}
          style={StyleSheet.absoluteFill}
          onPress={onOpen}
        >
          <View style={styles.expand}>
            <Icon name="expand" size={iconSize.cell} color={colors.text} />
          </View>
        </Pressable>
      ) : null}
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
function layoutTrips(
  trips: readonly MapTrip[],
  { width, height }: { width: number; height: number },
) {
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
    height: height - LEGEND_ROOM,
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
    full: { flex: 1, backgroundColor: colors.surfaceHigh, overflow: 'hidden' },
    expand: {
      position: 'absolute',
      right: spacing.sm,
      bottom: spacing.sm,
      padding: spacing.xs,
      borderRadius: shape.tag,
      backgroundColor: colors.cell,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: colors.separator,
    },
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
