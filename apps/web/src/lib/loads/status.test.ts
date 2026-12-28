import {
  BROKERED_QUOTE_STATUSES,
  CLIENT_LOAD_LIST_STATES,
  clientLoadState,
  LOAD_STATUSES,
  TRIP_STATUSES,
  type BrokeredQuoteStatus,
  type LoadStatus,
  type TripStatus,
} from '@transport/shared';
import { describe, expect, it } from 'vitest';

import { CLIENT_STATE_ROWS, parseStateFilter } from './status';

/** What listCompanyLoads asks Postgres, on one row. */
function matches(
  state: keyof typeof CLIENT_STATE_ROWS,
  load: LoadStatus,
  quote: BrokeredQuoteStatus | null,
  trip: TripStatus | null,
): boolean {
  const rows = CLIENT_STATE_ROWS[state];
  return (
    rows.status.includes(load) &&
    (rows.quote === undefined || rows.quote === quote) &&
    (rows.trip === undefined || (trip !== null && rows.trip.includes(trip)))
  );
}

/** Whether a load can be in this combination: a trip from the contract on, a draft without approval. */
function possible(
  load: LoadStatus,
  quote: BrokeredQuoteStatus | null,
  trip: TripStatus | null,
): boolean {
  switch (load) {
    case 'draft':
      return trip === null && quote !== 'approved';
    case 'published':
    case 'negotiating':
    case 'expired':
      return trip === null;
    case 'contracted':
    case 'in_progress':
      return trip !== null && trip !== 'cancelled';
    case 'completed':
      return trip === 'closed';
    case 'cancelled':
      return trip === null || trip === 'cancelled';
  }
}

describe("the filters of the client's loads (N-D5)", () => {
  it('find each load under the state its badge shows, and only there', () => {
    for (const load of LOAD_STATUSES) {
      for (const quote of [null, ...BROKERED_QUOTE_STATUSES]) {
        for (const trip of [null, ...TRIP_STATUSES]) {
          if (!possible(load, quote, trip)) continue;
          const found = CLIENT_LOAD_LIST_STATES.filter((state) =>
            matches(state, load, quote, trip),
          );
          expect(found, `${load}/${quote}/${trip}`).toEqual([
            clientLoadState({ status: load, quoteStatus: quote, tripStatus: trip }),
          ]);
        }
      }
    }
  });

  it('are read from the URL', () => {
    for (const state of CLIENT_LOAD_LIST_STATES) expect(parseStateFilter(state)).toBe(state);
    expect(parseStateFilter(['draft', 'x'])).toBe('draft');
    for (const value of ['bogus', '', 'constructor', undefined]) {
      expect(parseStateFilter(value)).toBeNull();
    }
  });

  it('still open the links saved with the old statuses', () => {
    expect(parseStateFilter('published')).toBe('searching');
    expect(parseStateFilter('negotiating')).toBe('searching');
    expect(parseStateFilter('contracted')).toBe('assigned');
    expect(parseStateFilter('in_progress')).toBe('in_transit');
    expect(parseStateFilter('completed')).toBe('delivered');
    for (const status of LOAD_STATUSES) expect(parseStateFilter(status)).not.toBeNull();
  });
});
