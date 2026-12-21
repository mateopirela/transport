import { describe, expect, it } from 'vitest';

import { TRIP_STATUSES } from './enums';
import {
  canLogisticsCancelTrip,
  isLogisticsTripInTransit,
  logisticsTripViewStatuses,
  parseLogisticsTripFilters,
  tripClosure,
} from './logistics-trips';
import type { TripChecklistRow } from './trip-checklist';

const row = (over: Partial<TripChecklistRow>): TripChecklistRow => ({
  code: 'carta_porte',
  stage: 'billing',
  responsible: 'carrier',
  required: true,
  done_at: null,
  ...over,
});

describe('parseLogisticsTripFilters', () => {
  it('defaults to the active trips, first page, no filter', () => {
    expect(parseLogisticsTripFilters({}, TRIP_STATUSES)).toEqual({
      view: 'active',
      status: null,
      incidentStatus: null,
      withOpenIncidents: false,
      delayed: false,
      search: null,
      page: 1,
    });
  });

  it('ignores a view name that is only inherited from Object', () => {
    expect(parseLogisticsTripFilters({ vista: 'constructor' }, TRIP_STATUSES).view).toBe('active');
    expect(parseLogisticsTripFilters({ vista: 'toString' }, TRIP_STATUSES).view).toBe('active');
  });

  it('reads the view, a status of that view, the flags, the search and the page', () => {
    expect(
      parseLogisticsTripFilters(
        {
          vista: 'historial',
          estado: 'cancelled',
          incidencias: '1',
          retraso: '1',
          q: ' Monterrey ',
          p: '3',
        },
        TRIP_STATUSES,
      ),
    ).toEqual({
      view: 'history',
      status: 'cancelled',
      incidentStatus: null,
      withOpenIncidents: true,
      delayed: true,
      search: 'Monterrey',
      page: 3,
    });
  });

  it('drops a status of another view and anything unknown', () => {
    const filters = parseLogisticsTripFilters(
      { vista: 'historial', estado: 'in_transit', incidencias: 'yes', p: '-4', q: '   ' },
      TRIP_STATUSES,
    );
    expect(filters.status).toBeNull();
    expect(filters.withOpenIncidents).toBe(false);
    expect(filters.page).toBe(1);
    expect(filters.search).toBeNull();
    expect(parseLogisticsTripFilters({ vista: 'nada', estado: 'x' }, TRIP_STATUSES).view).toBe(
      'active',
    );
  });

  it('reads the incident status only in the incidents view', () => {
    expect(
      parseLogisticsTripFilters({ vista: 'incidencias', estado: 'abiertas' }, TRIP_STATUSES),
    ).toMatchObject({
      view: 'incidents',
      status: null,
      incidentStatus: 'open',
    });
    expect(
      parseLogisticsTripFilters({ vista: 'incidencias', estado: 'resueltas' }, TRIP_STATUSES)
        .incidentStatus,
    ).toBe('resolved');
    expect(
      parseLogisticsTripFilters({ estado: 'abiertas' }, TRIP_STATUSES).incidentStatus,
    ).toBeNull();
  });

  it('cuts a long search and takes the first of a repeated parameter', () => {
    expect(parseLogisticsTripFilters({ q: 'a'.repeat(300) }, TRIP_STATUSES).search).toHaveLength(
      100,
    );
    expect(parseLogisticsTripFilters({ vista: ['mapa', 'historial'] }, TRIP_STATUSES).view).toBe(
      'map',
    );
  });
});

describe('logisticsTripViewStatuses', () => {
  it('splits the statuses between the history and the rest', () => {
    expect(logisticsTripViewStatuses('history', TRIP_STATUSES)).toEqual(['closed', 'cancelled']);
    expect(logisticsTripViewStatuses('active', TRIP_STATUSES)).not.toContain('closed');
    expect(logisticsTripViewStatuses('active', TRIP_STATUSES)).toContain('delivered');
  });
});

describe('cancelling', () => {
  it('is allowed before the trip is in transit, and never after', () => {
    for (const status of [
      'pending_assignment',
      'assigned',
      'en_route_to_pickup',
      'at_pickup',
      'loading',
    ] as const) {
      expect(canLogisticsCancelTrip(status)).toBe(true);
    }
    for (const status of [
      'in_transit',
      'at_delivery',
      'unloading',
      'delivered',
      'closed',
      'cancelled',
    ] as const) {
      expect(canLogisticsCancelTrip(status)).toBe(false);
    }
  });

  it('knows which trips are on the road', () => {
    expect(isLogisticsTripInTransit('in_transit')).toBe(true);
    expect(isLogisticsTripInTransit('loading')).toBe(false);
  });
});

describe('tripClosure', () => {
  it('is ready with every required item done and the costs registered', () => {
    expect(
      tripClosure(
        [row({ done_at: '2026-12-20T10:00:00Z' }), row({ code: 'x', required: false })],
        true,
      ),
    ).toEqual({
      pendingEvidence: 0,
      costsRegistered: true,
      ready: true,
    });
  });

  it('waits for a pending required item or for the costs', () => {
    expect(tripClosure([row({})], true).ready).toBe(false);
    expect(tripClosure([row({})], true).pendingEvidence).toBe(1);
    expect(tripClosure([row({ done_at: '2026-12-20T10:00:00Z' })], false).ready).toBe(false);
  });
});
