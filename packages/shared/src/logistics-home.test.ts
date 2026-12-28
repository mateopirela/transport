import { describe, expect, it } from 'vitest';

import {
  logisticsHomeIsEmpty,
  logisticsHomeTiles,
  type LogisticsHomeCounts,
  type LogisticsHomeFinance,
} from './logistics-home';

const none: LogisticsHomeCounts = {
  toQuote: null,
  quotesWaiting: null,
  pendingOffers: null,
  urgentLoads: null,
  activeTrips: null,
  delayedTrips: null,
  openIncidents: null,
};
const all: LogisticsHomeCounts = {
  toQuote: 2,
  quotesWaiting: 1,
  pendingOffers: 3,
  urgentLoads: 1,
  activeTrips: 4,
  delayedTrips: 1,
  openIncidents: 0,
};
const finance: LogisticsHomeFinance = {
  revenueCents: 1_000_000,
  marginCents: 120_000,
  marginBps: 1200,
};
const keys = (tiles: { key: string }[]) => tiles.map((tile) => tile.key);

describe('logisticsHomeTiles', () => {
  it('draws the payments to authorize for who decides them, asking for attention when some wait (M1)', () => {
    const tiles = logisticsHomeTiles({
      seesFinance: true,
      authorizesPayments: true,
      counts: all,
      finance,
      pendingPayments: 2,
    });
    expect(keys(tiles)).toEqual([
      'toQuote',
      'quotesWaiting',
      'pendingOffers',
      'activeTrips',
      'openIncidents',
      'pendingPayments',
      'revenue',
      'margin',
    ]);
    expect(tiles.find((tile) => tile.key === 'pendingPayments')).toEqual({
      key: 'pendingPayments',
      group: 'payments',
      count: 2,
      cents: null,
      attention: true,
    });
    const none0 = logisticsHomeTiles({
      seesFinance: true,
      authorizesPayments: true,
      counts: all,
      finance,
      pendingPayments: 0,
    });
    expect(none0.find((tile) => tile.key === 'pendingPayments')?.attention).toBe(false);
  });

  it('never draws the payments tile for who does not decide them, nor when they were not read', () => {
    expect(
      keys(
        logisticsHomeTiles({
          seesFinance: false,
          authorizesPayments: false,
          counts: all,
          finance,
          pendingPayments: 5,
        }),
      ),
    ).not.toContain('pendingPayments');
    expect(
      keys(
        logisticsHomeTiles({
          seesFinance: true,
          authorizesPayments: true,
          counts: all,
          finance,
          pendingPayments: null,
        }),
      ),
    ).not.toContain('pendingPayments');
    expect(
      keys(
        logisticsHomeTiles({ seesFinance: true, authorizesPayments: true, counts: all, finance }),
      ),
    ).not.toContain('pendingPayments');
  });

  it('draws everything for who sees Finanzas and decides, when finance exists', () => {
    expect(
      keys(
        logisticsHomeTiles({ seesFinance: true, authorizesPayments: true, counts: all, finance }),
      ),
    ).toEqual([
      'toQuote',
      'quotesWaiting',
      'pendingOffers',
      'activeTrips',
      'openIncidents',
      'revenue',
      'margin',
    ]);
  });

  it('leaves finance out when L10 does not exist (no figures), without failing', () => {
    const tiles = logisticsHomeTiles({
      seesFinance: true,
      authorizesPayments: true,
      counts: all,
      finance: null,
    });
    expect(keys(tiles)).toEqual([
      'toQuote',
      'quotesWaiting',
      'pendingOffers',
      'activeTrips',
      'openIncidents',
    ]);
  });

  it('never draws finance for who does not see Finanzas, even if figures came', () => {
    const tiles = logisticsHomeTiles({
      seesFinance: false,
      authorizesPayments: false,
      counts: all,
      finance,
    });
    expect(tiles.some((tile) => tile.group === 'finance')).toBe(false);
  });

  it('seeing Finanzas and authorizing payments are two different tiles (M1b)', () => {
    const base = { counts: none, finance, pendingPayments: 1 };
    expect(
      keys(logisticsHomeTiles({ ...base, seesFinance: true, authorizesPayments: false })),
    ).toEqual(['revenue', 'margin']);
  });

  it('draws only the counts the account may read', () => {
    const loadsOnly = { ...none, toQuote: 0, quotesWaiting: 0, pendingOffers: 0, urgentLoads: 0 };
    expect(
      logisticsHomeTiles({
        seesFinance: false,
        authorizesPayments: false,
        counts: loadsOnly,
        finance: null,
      }).every((t) => t.group === 'loads'),
    ).toBe(true);
    const tripsOnly = { ...none, activeTrips: 1, delayedTrips: 0, openIncidents: 0 };
    expect(
      keys(
        logisticsHomeTiles({
          seesFinance: false,
          authorizesPayments: false,
          counts: tripsOnly,
          finance: null,
        }),
      ),
    ).toEqual(['activeTrips', 'openIncidents']);
  });

  it('keeps a zero count as a tile (null is what hides it)', () => {
    const tiles = logisticsHomeTiles({
      seesFinance: false,
      authorizesPayments: false,
      counts: { ...none, toQuote: 0 },
      finance: null,
    });
    expect(tiles).toHaveLength(1);
    expect(tiles[0]).toMatchObject({ key: 'toQuote', count: 0, attention: false });
  });

  it('asks for attention only when there is something to do', () => {
    const tiles = logisticsHomeTiles({
      seesFinance: false,
      authorizesPayments: false,
      counts: all,
      finance: null,
    });
    const attention = Object.fromEntries(tiles.map((tile) => [tile.key, tile.attention]));
    expect(attention).toEqual({
      toQuote: true,
      quotesWaiting: false,
      pendingOffers: true,
      activeTrips: true, // a trip is late
      openIncidents: false, // none open
    });
    const calm = logisticsHomeTiles({
      seesFinance: false,
      authorizesPayments: false,
      counts: { ...all, delayedTrips: 0 },
      finance: null,
    });
    expect(calm.find((tile) => tile.key === 'activeTrips')?.attention).toBe(false);
  });

  it('carries the amount of a finance tile in cents, not a count', () => {
    const tiles = logisticsHomeTiles({
      seesFinance: true,
      authorizesPayments: true,
      counts: none,
      finance,
    });
    expect(tiles).toEqual([
      { key: 'revenue', group: 'finance', count: null, cents: 1_000_000, attention: false },
      { key: 'margin', group: 'finance', count: null, cents: 120_000, attention: false },
    ]);
  });
});

describe('logisticsHomeIsEmpty', () => {
  it('is empty when no count and no urgent list can be read', () => {
    expect(
      logisticsHomeIsEmpty(
        logisticsHomeTiles({
          seesFinance: false,
          authorizesPayments: false,
          counts: none,
          finance: null,
        }),
        null,
      ),
    ).toBe(true);
  });
  it('is not empty with only the urgent list', () => {
    expect(logisticsHomeIsEmpty([], 0)).toBe(false);
  });
});
