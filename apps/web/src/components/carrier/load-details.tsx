import {
  APP_LOCALE,
  cargoTypeLabels,
  carrierTripsCopy,
  carrierWebCopy,
  formatDateTime,
  formatMoney,
  loadStatusLabels,
  loadUnitFacts,
  specialRequirementLabels,
} from '@transport/shared';

import { FactList } from '@/components/carrier/fact-list';
import { ValueRow } from '@/components/ui/cell';
import { Group } from '@/components/ui/group';
import type { CarrierLoad } from '@/lib/carrier/loads';
import type { TripLoadDetails } from '@/lib/carrier/trips';

const c = carrierWebCopy.detail;
const number = new Intl.NumberFormat(APP_LOCALE, { maximumFractionDigits: 2 });

/** The data of a load as the carrier sees it: windows, cargo, unit, price and notes. */
export function LoadDetails({ load, columns }: { load: CarrierLoad; columns?: 1 | 2 }) {
  const window = (start: string, end: string) =>
    c.window(formatDateTime(start), formatDateTime(end));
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
    ...loadUnitFacts(load),
    [
      c.labels.requirements,
      load.special_requirements.length === 0
        ? c.labels.noRequirements
        : load.special_requirements.map((r) => specialRequirementLabels[r]).join(', '),
    ],
    [c.labels.price, formatMoney(load.proposed_price_cents)],
    [c.labels.notes, load.notes],
  ];
  return <FactList rows={rows} columns={columns} />;
}

/**
 * What the client wrote for whoever was contracted (N2): the requirements, and
 * the notes for the manager, which only the manager receives from the server.
 */
export function ClientDetails({ details }: { details: TripLoadDetails | null }) {
  const d = carrierTripsCopy.clientDetails;
  if (!details?.requirements_text && !details?.manager_notes) return null;
  return (
    <Group label={d.title}>
      {details.requirements_text && (
        <ValueRow label={d.requirements}>
          <span className="wrap-anywhere whitespace-pre-wrap">{details.requirements_text}</span>
        </ValueRow>
      )}
      {details.manager_notes && (
        <ValueRow label={d.managerNotes}>
          <span data-testid="manager-notes" className="wrap-anywhere whitespace-pre-wrap">
            {details.manager_notes}
          </span>
          <span className="block text-footnote text-text-dim">{d.managerNotesHint}</span>
        </ValueRow>
      )}
    </Group>
  );
}

/** "Monterrey → Guadalajara", the heading of every load screen. */
export function loadRoute(load: Pick<CarrierLoad, 'origin_city' | 'destination_city'>): string {
  return `${load.origin_city} → ${load.destination_city}`;
}
