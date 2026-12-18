import { describe, expect, it } from 'vitest';

import { logisticsLoadPath } from '../routing';
import { notificationHref } from './links';

const LOAD_ID = '11111111-1111-4111-8111-111111111111';
const TRIP_ID = '22222222-2222-4222-8222-222222222222';

describe('notificationHref (logistics area)', () => {
  it('sends a brokered load request to the load detail', () => {
    expect(notificationHref('brokered_load_requested', { loadId: LOAD_ID }, 'logistica')).toBe(
      logisticsLoadPath(LOAD_ID),
    );
  });

  it('sends an accepted price to the load detail', () => {
    expect(notificationHref('brokered_quote_approved', { loadId: LOAD_ID }, 'logistica')).toBe(
      logisticsLoadPath(LOAD_ID),
    );
  });

  it('sends a carrier offer to the load detail', () => {
    expect(notificationHref('offer_received', { loadId: LOAD_ID }, 'logistica')).toBe(
      logisticsLoadPath(LOAD_ID),
    );
  });

  it('sends trip events without a load to the trips list', () => {
    expect(notificationHref('trip_status_changed', { tripId: TRIP_ID }, 'logistica')).toBe(
      '/logistica/viajes',
    );
  });

  it('prefers the load detail when a trip event carries a load id', () => {
    expect(
      notificationHref('trip_status_changed', { tripId: TRIP_ID, loadId: LOAD_ID }, 'logistica'),
    ).toBe(logisticsLoadPath(LOAD_ID));
  });

  it('never links outside the logistics area', () => {
    const types = [
      'brokered_load_requested',
      'brokered_quote_approved',
      'offer_received',
      'trip_status_changed',
    ] as const;
    for (const type of types) {
      const href = notificationHref(type, { loadId: LOAD_ID, tripId: TRIP_ID }, 'logistica');
      if (href !== null) {
        expect(href.startsWith('/logistica')).toBe(true);
      }
    }
  });

  it('does not throw when the data is missing or empty', () => {
    expect(() => notificationHref('brokered_load_requested', null, 'logistica')).not.toThrow();
    expect(() => notificationHref('trip_status_changed', {}, 'logistica')).not.toThrow();
    expect(notificationHref('brokered_load_requested', {}, 'logistica')).toBeNull();
  });

  it('ignores malformed ids', () => {
    expect(notificationHref('brokered_load_requested', { loadId: '../admin' }, 'logistica')).toBeNull();
  });
});
