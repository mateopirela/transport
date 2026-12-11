// HERE's "flexible polyline" (W5): the format HERE Routing answers. It is
// turned into Google's encoded polyline of precision 5 (./route-path), which
// is what `trip_routes.path_polyline`, PostGIS and the maps read. Pure.
// Format: https://github.com/heremaps/flexible-polyline (version 1).
import type { LatLng } from '../geo';

const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
const VALUES = new Map([...ALPHABET].map((char, index) => [char, index]));
const VERSION = 1;

/**
 * The points of a flexible polyline (a third dimension, like the elevation,
 * is left out), or null when it is malformed: another version, a character
 * outside the alphabet, a number cut short or a point out of range.
 */
export function decodeFlexiblePolyline(encoded: string): LatLng[] | null {
  let index = 0;
  // Plain arithmetic: with a high precision the numbers pass 32 bits.
  const unsigned = (): number | null => {
    let result = 0;
    let factor = 1;
    while (index < encoded.length) {
      const value = VALUES.get(encoded.charAt(index++));
      if (value === undefined) return null;
      result += (value & 0x1f) * factor;
      if (value < 0x20) return result;
      factor *= 32;
      if (factor > 2 ** 45) return null;
    }
    return null;
  };
  const signed = (): number | null => {
    const value = unsigned();
    if (value === null) return null;
    return value % 2 === 1 ? -(value + 1) / 2 : value / 2;
  };

  if (unsigned() !== VERSION) return null;
  const header = unsigned();
  if (header === null || header >= 2 ** 11) return null;
  const factor = 10 ** (header & 0xf);
  const hasThird = ((header >> 4) & 0x7) !== 0;

  const points: LatLng[] = [];
  let lat = 0;
  let lng = 0;
  while (index < encoded.length) {
    const dLat = signed();
    const dLng = signed();
    if (dLat === null || dLng === null) return null;
    if (hasThird && signed() === null) return null;
    lat += dLat;
    lng += dLng;
    const point = { lat: lat / factor, lng: lng / factor };
    if (Math.abs(point.lat) > 90 || Math.abs(point.lng) > 180) return null;
    points.push(point);
  }
  return points;
}

/** About 11 m: below what any screen or the detection (km) can tell apart. */
export const SIMPLIFY_TOLERANCE_DEG = 0.0001;

/**
 * The line without the points that stray less than the tolerance from it
 * (Douglas-Peucker, without recursion). HERE answers every bend of the road:
 * a 900 km trace would weigh hundreds of KB on a phone.
 */
export function simplifyPath(
  points: readonly LatLng[],
  tolerance: number = SIMPLIFY_TOLERANCE_DEG,
): LatLng[] {
  if (points.length <= 2) return [...points];
  const keep = new Set([0, points.length - 1]);
  const pending: [number, number][] = [[0, points.length - 1]];
  for (let range = pending.pop(); range; range = pending.pop()) {
    const [from, to] = range;
    const a = points[from];
    const b = points[to];
    if (!a || !b) continue;
    const dx = b.lng - a.lng;
    const dy = b.lat - a.lat;
    const length = dx * dx + dy * dy;
    let farthest = -1;
    let distance = tolerance;
    for (let i = from + 1; i < to; i++) {
      const p = points[i];
      if (!p) continue;
      const t =
        length === 0
          ? 0
          : Math.max(0, Math.min(1, ((p.lng - a.lng) * dx + (p.lat - a.lat) * dy) / length));
      const d = Math.hypot(p.lng - (a.lng + t * dx), p.lat - (a.lat + t * dy));
      if (d > distance) {
        distance = d;
        farthest = i;
      }
    }
    if (farthest < 0) continue;
    keep.add(farthest);
    pending.push([from, farthest], [farthest, to]);
  }
  return points.filter((_, index) => keep.has(index));
}
