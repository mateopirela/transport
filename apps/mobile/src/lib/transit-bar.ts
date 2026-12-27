/**
 * The operator's bar in transit (Y3): in which statuses it shows and what is
 * still missing to finish the trip. Finishing is `unloading_finished`, the
 * step of always; Postgres keeps the same gates (record_trip_event). No React
 * Native here, so it is tested on its own (transit-bar.test.ts).
 */
import type { OperatorTripEvent, TripStatus } from '@transport/shared';

/**
 * "En tránsito" for the bar (Y3-D1): from leaving with the load until it is
 * delivered. The arrival and the unloading count, since the trip can only be
 * finished from there; on the way to the pickup there is no load to deliver yet.
 */
export const TRANSIT_BAR_STATUSES = [
  'in_transit',
  'at_delivery',
  'unloading',
] as const satisfies readonly TripStatus[];

type TransitBarStatus = (typeof TRANSIT_BAR_STATUSES)[number];

/** Whether the bar shows at the status the operator sees (queued steps included). */
export function showsTransitBar(status: TripStatus): status is TransitBarStatus {
  return (TRANSIT_BAR_STATUSES as readonly TripStatus[]).includes(status);
}

/** What keeps the trip from being finished: a step not recorded yet, or the photos of the delivery. */
export type FinishPending =
  | {
      readonly kind: 'step';
      readonly step: Extract<OperatorTripEvent, 'arrived_at_delivery' | 'unloading_started'>;
      readonly photos: number;
    }
  | { readonly kind: 'photos'; readonly photos: number };

/**
 * The first thing missing to finish the trip, or null when the step can be
 * taken. `photos` are the ones missing of the delivery. Who receives is not
 * here: its field says so by itself when the step is taken without it.
 */
export function finishPending(status: TransitBarStatus, photos: number): FinishPending | null {
  switch (status) {
    case 'in_transit':
      return { kind: 'step', step: 'arrived_at_delivery', photos };
    case 'at_delivery':
      return { kind: 'step', step: 'unloading_started', photos };
    case 'unloading':
      return photos > 0 ? { kind: 'photos', photos } : null;
  }
}
