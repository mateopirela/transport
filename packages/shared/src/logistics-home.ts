// Inicio de Logística (L12, docs/plan-logistica.md §L12): which tiles of the
// board an account sees, as a pure rule. Nothing here authorizes anything:
// Postgres answers a count only to who holds the key (logistics_home) and the
// finance figures only to who sees Finanzas (logistics_finance_accrual); this only
// decides what to draw from what came back.

/** What logistics_home returns: a count, or null when the caller may not read it. */
export interface LogisticsHomeCounts {
  toQuote: number | null;
  quotesWaiting: number | null;
  pendingOffers: number | null;
  urgentLoads: number | null;
  activeTrips: number | null;
  delayedTrips: number | null;
  openIncidents: number | null;
}

/** The month's figures of Finanzas, when L10 exists and the account sees Finanzas. */
export interface LogisticsHomeFinance {
  revenueCents: number;
  marginCents: number;
  marginBps: number | null;
}

export type LogisticsHomeGroup = 'loads' | 'trips' | 'payments' | 'finance';

export type LogisticsHomeTileKey =
  | 'toQuote'
  | 'quotesWaiting'
  | 'pendingOffers'
  | 'activeTrips'
  | 'openIncidents'
  | 'pendingPayments'
  | 'revenue'
  | 'margin';

export interface LogisticsHomeTile {
  key: LogisticsHomeTileKey;
  group: LogisticsHomeGroup;
  /** A count (null for an amount). */
  count: number | null;
  /** An amount in cents (null for a count). */
  cents: number | null;
  /** Asks the viewer to act: the accent square next to its words. */
  attention: boolean;
}

/**
 * The tiles of the board, in the order they are drawn. A count tile exists only
 * when its count is not null (the caller holds the key); the finance tiles only
 * for who sees Finanzas and only when the figures exist, so an employee without
 * the key, or a database without L10, gets a board with no finance and no
 * message about it.
 */
export function logisticsHomeTiles(input: {
  /** Whether the account sees Finanzas (M1b: the principal, or `finance.view`). */
  seesFinance: boolean;
  /** Whether it decides quick pays (M1b: the principal, or `finance.authorize`). */
  authorizesPayments: boolean;
  counts: LogisticsHomeCounts;
  finance: LogisticsHomeFinance | null;
  /**
   * The quick pay requests waiting for a decision (M1), or null when they were
   * not read. Only who decides them gets the tile.
   */
  pendingPayments?: number | null;
}): LogisticsHomeTile[] {
  const { counts } = input;
  const tiles: LogisticsHomeTile[] = [];
  const add = (
    key: LogisticsHomeTileKey,
    group: LogisticsHomeGroup,
    count: number | null,
    attention: boolean,
  ) => {
    if (count === null) return;
    tiles.push({ key, group, count, cents: null, attention: attention && count > 0 });
  };
  add('toQuote', 'loads', counts.toQuote, true);
  add('quotesWaiting', 'loads', counts.quotesWaiting, false);
  add('pendingOffers', 'loads', counts.pendingOffers, true);
  add('activeTrips', 'trips', counts.activeTrips, (counts.delayedTrips ?? 0) > 0);
  add('openIncidents', 'trips', counts.openIncidents, true);
  if (input.authorizesPayments && input.pendingPayments !== undefined) {
    add('pendingPayments', 'payments', input.pendingPayments, true);
  }
  if (input.seesFinance && input.finance) {
    tiles.push(
      {
        key: 'revenue',
        group: 'finance',
        count: null,
        cents: input.finance.revenueCents,
        attention: false,
      },
      {
        key: 'margin',
        group: 'finance',
        count: null,
        cents: input.finance.marginCents,
        attention: false,
      },
    );
  }
  return tiles;
}

/** Whether the board has nothing to draw at all (an employee whose keys read no count). */
export function logisticsHomeIsEmpty(
  tiles: readonly LogisticsHomeTile[],
  urgentLoads: number | null,
): boolean {
  return tiles.length === 0 && urgentLoads === null;
}
