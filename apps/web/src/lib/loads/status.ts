import {
  canTransition,
  CLIENT_LOAD_LIST_STATES,
  clientTripState,
  TRIP_STATUSES,
  type BrokeredQuoteStatus,
  type ClientLoadState,
  type LoadStatus,
  type TripStatus,
} from '@transport/shared';

/** Statuses in which update_load and correct_load accept changes (until the load is contracted). */
const EDITABLE: readonly LoadStatus[] = ['draft', 'published', 'negotiating'];

/**
 * What the shipper can do with a load in `status`; the RPCs enforce the same
 * rules. A load already sent to Logística (I6) is not sent again; its client
 * corrects it (N10), and Logística quotes it again when the work changes.
 */
export function shipperLoadActions(status: LoadStatus, brokered = false) {
  return {
    edit: EDITABLE.includes(status),
    send: !brokered && status === 'draft',
    cancel: canTransition('load', status, 'cancelled', 'shipper'),
  };
}

/** The rows of client_loads in one state: what the list asks Postgres for. */
export interface ClientStateRows {
  status: readonly LoadStatus[];
  /** The status of the quote; null when the load has none, absent when it does not matter. */
  quote?: BrokeredQuoteStatus | null;
  trip?: readonly TripStatus[];
}

const tripsIn = (state: ClientLoadState) =>
  TRIP_STATUSES.filter((status) => clientTripState(status) === state);

/**
 * `clientLoadState` as a filter, since the list is paged in Postgres. A test
 * checks that both agree on every combination a load can be in.
 */
export const CLIENT_STATE_ROWS: Readonly<Record<ClientLoadState, ClientStateRows>> = {
  draft: { status: ['draft'], quote: null },
  requested: { status: ['draft'], quote: 'requested' },
  quoted: { status: ['draft'], quote: 'quoted' },
  rejected: { status: ['draft'], quote: 'rejected' },
  searching: { status: ['published', 'negotiating'] },
  assigned: { status: ['contracted', 'in_progress'], trip: tripsIn('assigned') },
  in_transit: { status: ['contracted', 'in_progress'], trip: tripsIn('in_transit') },
  // A completed load is delivered too: its trip is closed.
  delivered: {
    status: ['contracted', 'in_progress', 'completed'],
    trip: tripsIn('delivered'),
  },
  cancelled: { status: ['cancelled'] },
  expired: { status: ['expired'] },
};

/** The filters of the links saved before N4, which were the internal statuses. */
const OLD_FILTERS: Readonly<Record<string, ClientLoadState>> = {
  published: 'searching',
  negotiating: 'searching',
  contracted: 'assigned',
  in_progress: 'in_transit',
  completed: 'delivered',
};

/** Filter of the list, from an untrusted query parameter. */
export function parseStateFilter(value: string | string[] | undefined): ClientLoadState | null {
  const raw = Array.isArray(value) ? value[0] : value;
  if (raw === undefined) return null;
  const old = Object.hasOwn(OLD_FILTERS, raw) ? OLD_FILTERS[raw] : undefined;
  return old ?? CLIENT_LOAD_LIST_STATES.find((state) => state === raw) ?? null;
}
