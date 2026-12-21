import {
  APP_LOCALE,
  cargoTypeLabels,
  carrierWebCopy,
  formatDateTime,
  formatMoney,
  loadStatusLabels,
  specialRequirementLabels,
  unitTypeLabels,
} from '@transport/shared';

import { FactList } from '@/components/carrier/fact-list';
import type { CarrierLoad } from '@/lib/carrier/loads';

const c = carrierWebCopy.detail;
const number = new Intl.NumberFormat(APP_LOCALE, { maximumFractionDigits: 2 });

/**
 * The data of a load as the carrier sees it: windows, times, cargo, unit, price, tolls,
 * insurance and notes. Manager notes are shown only when `showManagerNotes` is set, which
 * callers must pass only for the carrier manager role.
 */
export function LoadDetails({
  load,
  columns,
  showManagerNotes = false,
}: {
  load: CarrierLoad;
  columns?: 1 | 2;
  showManagerNotes?: boolean;
}) {
  const window = (start: string, end: string) =>
    c.window(formatDateTime(start), formatDateTime(end));
  const minutes = (value: number | null | undefined) =>
    value === null || value === undefined ? null : c.minutesValue(number.format(value));
  const money = (cents: number | null | undefined) =>
    cents === null || cents === undefined ? null : formatMoney(cents);
  // Tolls are only mentioned when the load includes them; the estimate is optional.
  const tolls = load.include_tolls
    ? (money(load.toll_estimate_cents) ?? c.labels.tollsIncluded)
    : null;
  // Label and value; rows without a value are left out.
  const rows: [string, string | null][] = [
    [c.labels.status, loadStatusLabels[load.status]],
    [c.labels.pickup, window(load.pickup_window_start, load.pickup_window_end)],
    [c.labels.delivery, window(load.delivery_window_start, load.delivery_window_end)],
    [c.labels.cargoType, cargoTypeLabels[load.cargo_type]],
    [c.labels.cargo, load.description],
    [c.labels.weight, c.weightValue(number.format(load.weight_kg))],
    [
      c.labels.volume,
      load.volume_m3 === null ? null : c.volumeValue(number.format(load.volume_m3)),
    ],
    [c.labels.unitType, unitTypeLabels[load.unit_type]],
    [
      c.labels.requirements,
      load.special_requirements.length === 0
        ? c.labels.noRequirements
        : load.special_requirements.map((r) => specialRequirementLabels[r]).join(', '),
    ],
    [c.labels.extraRequirements, load.extra_requirements ?? null],
    [c.labels.loadingTime, minutes(load.loading_minutes)],
    [c.labels.unloadingTime, minutes(load.unloading_minutes)],
    [c.labels.price, formatMoney(load.proposed_price_cents)],
    [c.labels.tolls, tolls],
    [c.labels.declaredValue, money(load.declared_value_cents)],
    [c.labels.insuranceRequirements, load.insurance_requirements ?? null],
    // Manager notes never leave the manager role.
    ...(showManagerNotes ? [[c.labels.managerNotes, load.manager_notes ?? null] as const] : []),
  ] as [string, string | null][];
  return <FactList rows={rows} columns={columns} />;
}

/** "Monterrey → Guadalajara", the heading of every load screen. */
export function loadRoute(load: Pick<CarrierLoad, 'origin_city' | 'destination_city'>): string {
  return `${load.origin_city} → ${load.destination_city}`;
}
