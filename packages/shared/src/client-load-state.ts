// The states a client sees on its loads and trips (N4, N-D5). The load, its
// quote and its trip keep their own statuses in Postgres, which is what the
// carriers and Logística read; this maps the three to the client's words.
import type { StateTone } from './design/status-tones';
import type { BrokeredQuoteStatus, LoadStatus, TripStatus } from './enums';

/** The eight states of N-D5, in the order a load goes through them. */
export const CLIENT_LOAD_STATES = [
  'draft',
  'requested',
  'quoted',
  'searching',
  'assigned',
  'in_transit',
  'delivered',
  'cancelled',
] as const;

/**
 * What fits none of the eight and keeps the name it had: a price the client
 * rejected (Logística quotes the load again) and a load whose pickup went by
 * without a carrier.
 */
export const CLIENT_LOAD_EXTRA_STATES = ['rejected', 'expired'] as const;

/** Every state, as the client's list filters by it. */
export const CLIENT_LOAD_LIST_STATES = [
  ...CLIENT_LOAD_STATES,
  ...CLIENT_LOAD_EXTRA_STATES,
] as const;
export type ClientLoadState = (typeof CLIENT_LOAD_LIST_STATES)[number];

/** The state of a trip, for its client: a carrier assigned, on its way, delivered or cancelled. */
export function clientTripState(
  status: TripStatus,
): Extract<ClientLoadState, 'assigned' | 'in_transit' | 'delivered' | 'cancelled'> {
  switch (status) {
    case 'pending_assignment':
    case 'assigned':
      return 'assigned';
    case 'en_route_to_pickup':
    case 'at_pickup':
    case 'loading':
    case 'in_transit':
    case 'at_delivery':
    case 'unloading':
      return 'in_transit';
    // Delivered, whether or not the client confirmed it yet.
    case 'delivered':
    case 'closed':
      return 'delivered';
    case 'cancelled':
      return 'cancelled';
  }
}

export interface ClientLoadStatuses {
  status: LoadStatus;
  /** Null for a load that was not sent to Logística. */
  quoteStatus: BrokeredQuoteStatus | null;
  /** Null until a carrier is contracted. */
  tripStatus: TripStatus | null;
}

/**
 * The state of a load, for its client. The trip decides once there is one: a
 * load stays `in_progress` until its delivery is confirmed. A load published
 * directly to the carriers before N4 is also "looking for a carrier".
 */
export function clientLoadState({
  status,
  quoteStatus,
  tripStatus,
}: ClientLoadStatuses): ClientLoadState {
  switch (status) {
    case 'draft':
      if (quoteStatus === null) return 'draft';
      // An approved quote publishes its load at once: it never stays a draft.
      return quoteStatus === 'approved' ? 'searching' : quoteStatus;
    case 'published':
    case 'negotiating':
      return 'searching';
    case 'contracted':
      return tripStatus === null ? 'assigned' : clientTripState(tripStatus);
    case 'in_progress':
      return tripStatus === null ? 'in_transit' : clientTripState(tripStatus);
    case 'completed':
      return 'delivered';
    case 'cancelled':
      return 'cancelled';
    case 'expired':
      return 'expired';
  }
}

/** The tone of each state: only a price to accept asks the client to act. */
export function clientLoadStateTone(state: ClientLoadState): StateTone {
  switch (state) {
    case 'quoted':
      return 'attention';
    case 'requested':
    case 'rejected':
    case 'searching':
    case 'assigned':
    case 'in_transit':
      return 'progress';
    case 'delivered':
      return 'done';
    case 'draft':
    case 'cancelled':
    case 'expired':
      return 'inactive';
  }
}
