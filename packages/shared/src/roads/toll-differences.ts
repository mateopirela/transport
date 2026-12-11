// The tolls HERE counted for the trips against the catalog's (W5, D31-E3):
// when they differ a lot, the admin is told in /admin/carreteras to review
// the catalog. Pure.
import { TOLL_VEHICLE_CLASSES, type TollVehicleClass } from './catalog';

/** They differ a lot: by more than 15% of the larger and more than $150 MXN. */
export const TOLL_DIFFERENCE_SHARE = 0.15;
export const TOLL_DIFFERENCE_MIN_CENTS = 15_000;

/** Whether two totals differ enough to review the catalog. */
export function tollsDifferMuch(catalogCents: number, hereCents: number): boolean {
  const gap = Math.abs(catalogCents - hereCents);
  return (
    gap > TOLL_DIFFERENCE_MIN_CENTS &&
    gap > Math.max(catalogCents, hereCents) * TOLL_DIFFERENCE_SHARE
  );
}

/** Columns of `trip_routes` that tollDifferences reads (the admin sees every row). */
export const TOLL_COMPARISON_SELECT =
  'corridor_id, corridor_name, reversed, segments, path_truck, path_tolls_cents, path_tolls_at';

export interface TollDifference {
  corridorId: string;
  corridorName: string;
  reversed: boolean;
  tollClass: TollVehicleClass;
  /** What the catalog adds up to today, for the same segments and class. */
  catalogCents: number;
  hereCents: number;
  /** When HERE counted it. */
  hereAt: string;
}

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/**
 * The corridors whose tolls differ a lot from what HERE last counted, one
 * row per corridor, direction and class (that of the truck HERE counted
 * for). `rows` come with the latest first;
 * `currentToll` is the catalog's tariff of today (null: unknown, 0: free).
 * The comparison is with TODAY's catalog and not with the copy of the trip,
 * so a row goes away once the admin corrects the tariff. A corridor with an
 * unknown tariff is not compared: its total is only a floor.
 */
export function tollDifferences(
  rows: readonly unknown[],
  currentToll: (segmentId: string, tollClass: TollVehicleClass) => number | null,
): TollDifference[] {
  const seen = new Set<string>();
  const differences: TollDifference[] = [];
  for (const row of rows) {
    if (!isObject(row) || !Array.isArray(row.segments) || row.segments.length === 0) continue;
    const { corridor_id: corridorId, corridor_name: corridorName, path_tolls_at: hereAt } = row;
    if (typeof corridorId !== 'string' || typeof corridorName !== 'string') continue;
    if (typeof hereAt !== 'string' || typeof row.path_tolls_cents !== 'number') continue;
    // The axles HERE counted with. The trip's own class may be older: the
    // truck can be edited after it was assigned (trip_routes.toll_class).
    const axles = isObject(row.path_truck) ? row.path_truck.axles : null;
    const tollClass = TOLL_VEHICLE_CLASSES.find((c) => c === `c${String(axles)}`);
    if (!tollClass) continue;
    const hereCents = row.path_tolls_cents;
    const reversed = row.reversed === true;
    const key = `${corridorId}|${String(reversed)}|${tollClass}`;
    if (seen.has(key)) continue;
    seen.add(key);
    let catalogCents: number | null = 0;
    for (const s of row.segments as unknown[]) {
      const toll = isObject(s) && typeof s.id === 'string' ? currentToll(s.id, tollClass) : null;
      catalogCents = catalogCents === null || toll === null ? null : catalogCents + toll;
    }
    if (catalogCents === null || !tollsDifferMuch(catalogCents, hereCents)) continue;
    differences.push({
      corridorId,
      corridorName,
      reversed,
      tollClass,
      catalogCents,
      hereCents,
      hereAt,
    });
  }
  return differences;
}
