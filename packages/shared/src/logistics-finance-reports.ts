// Finanzas of Logística, the screen (L11, docs/plan-logistica.md): the period
// the filters pick and the reports built from the rows L10's functions return.
// Postgres holds every figure and decides who reads it (the principal and the
// admin); nothing here authorizes anything. These are the small, pure
// calculations the screen and the Excel file share, so both print one number.
import { APP_LOCALE, APP_TIME_ZONE } from './constants';
import { FINANCE_AGING_BUCKETS, marginBps, type FinanceAgingBucket } from './logistics-finance';

/** The oldest year the filters offer (the database holds nothing before 2020). */
export const FINANCE_FIRST_YEAR = 2020;

/** The period of a view: a calendar month, or a whole year (`month` null). */
export interface FinancePeriod {
  year: number;
  /** 1 to 12, or null for the whole year. */
  month: number | null;
  /** First day of its first month, "YYYY-MM-01". */
  from: string;
  /** First day of its last month, "YYYY-MM-01" (the range functions take months). */
  to: string;
}

function pad(value: number, size = 2): string {
  return String(value).padStart(size, '0');
}

/** The day of a date in Mexico City, "YYYY-MM-DD". */
export function financeToday(now: Date = new Date()): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: APP_TIME_ZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(now);
  const get = (type: string) => parts.find((part) => part.type === type)?.value ?? '';
  return `${get('year')}-${get('month')}-${get('day')}`;
}

/**
 * The period of the filters. `anio` is the year and `mes` the month (1 to 12)
 * or "todo" for the whole year. Anything unreadable falls back to the current
 * month, so a bad link never breaks the page.
 */
export function resolveFinancePeriod(
  params: { anio?: string | undefined; mes?: string | undefined },
  today: string,
): FinancePeriod {
  const currentYear = Number(today.slice(0, 4));
  const currentMonth = Number(today.slice(5, 7));
  const year = /^\d{4}$/u.test(params.anio ?? '') ? Number(params.anio) : currentYear;
  const validYear = year >= FINANCE_FIRST_YEAR && year <= currentYear + 1 ? year : currentYear;
  let month: number | null;
  if (params.mes === 'todo') month = null;
  else if (/^(?:[1-9]|1[0-2])$/u.test(params.mes ?? '')) month = Number(params.mes);
  // No month: a year alone means the whole year; no filters at all, this month.
  else month = params.anio === undefined ? currentMonth : null;
  return {
    year: validYear,
    month,
    from: `${pad(validYear, 4)}-${pad(month ?? 1)}-01`,
    to: `${pad(validYear, 4)}-${pad(month ?? 12)}-01`,
  };
}

/** The first day of the month after `monthStart` ("YYYY-MM-01"), the exclusive end of a month. */
export function nextMonthStart(monthStart: string): string {
  const year = Number(monthStart.slice(0, 4));
  const month = Number(monthStart.slice(5, 7));
  return month === 12 ? `${pad(year + 1, 4)}-01-01` : `${pad(year, 4)}-${pad(month + 1)}-01`;
}

/** The exclusive end of a period, as a date: the first day after its last month. */
export function financePeriodEnd(period: FinancePeriod): string {
  return nextMonthStart(period.to);
}

/** The months of a period, as first days: one for a month, twelve for a year. */
export function financePeriodMonths(period: FinancePeriod): string[] {
  const months: string[] = [];
  for (let month = period.from; month <= period.to; month = nextMonthStart(month)) {
    months.push(month);
  }
  return months;
}

/** The month a single-month view (the budget) works on: the period's, or this month when it is a year. */
export function financeBudgetMonth(period: FinancePeriod, today: string): string {
  if (period.month !== null) return period.from;
  return `${today.slice(0, 7)}-01`;
}

const monthFormat = new Intl.DateTimeFormat(APP_LOCALE, {
  timeZone: 'UTC',
  month: 'long',
  year: 'numeric',
});
const monthNameFormat = new Intl.DateTimeFormat(APP_LOCALE, { timeZone: 'UTC', month: 'long' });

/** "diciembre de 2026" from "2026-12-01". */
export function financeMonthLabel(monthStart: string): string {
  return monthFormat.format(new Date(`${monthStart.slice(0, 7)}-01T00:00:00Z`));
}

/** "diciembre" for a month number (1 to 12). */
export function financeMonthName(month: number): string {
  return monthNameFormat.format(new Date(Date.UTC(2026, month - 1, 1)));
}

/** The label of a period: "diciembre de 2026" or "2026". */
export function financePeriodLabel(period: FinancePeriod): string {
  return period.month === null ? String(period.year) : financeMonthLabel(period.from);
}

/** The month, in Mexico City, an instant falls in: "YYYY-MM-01" (null if unreadable). */
export function financeMonthOf(instant: string): string | null {
  const date = new Date(instant);
  if (Number.isNaN(date.getTime())) return null;
  return `${financeToday(date).slice(0, 7)}-01`;
}

/** What the reports need of one delivered trip (a row of logistics_finance_trip_margins). */
export interface FinanceTripMargin {
  shipperName: string;
  carrierName: string;
  originCity: string;
  destinationCity: string;
  revenueCents: number;
  carrierCostCents: number;
  tripExpensesCents: number;
  marginCents: number;
}

/** One line of a profit report: the trips of a client, a carrier or a route added up. */
export interface FinanceProfitGroup {
  key: string;
  trips: number;
  revenueCents: number;
  costCents: number;
  marginCents: number;
  /** Margin over revenue, in basis points; null without revenue. */
  marginBps: number | null;
}

export const FINANCE_PROFIT_GROUPS = ['client', 'carrier', 'route'] as const;
export type FinanceProfitGroupBy = (typeof FINANCE_PROFIT_GROUPS)[number];

/** The trips of one client (the filter of the screen); every trip when no client is given. */
export function filterTripsByClient<T extends { shipperName: string }>(
  rows: readonly T[],
  client: string | null,
): T[] {
  return client ? rows.filter((row) => row.shipperName === client) : [...rows];
}

function groupKey(row: FinanceTripMargin, by: FinanceProfitGroupBy): string {
  if (by === 'client') return row.shipperName;
  if (by === 'carrier') return row.carrierName;
  return `${row.originCity} → ${row.destinationCity}`;
}

/**
 * The profit of the trips by client, carrier or route: revenue, cost (the
 * carrier's plus the direct expenses of the trip), margin and margin over
 * revenue. Biggest margin first, then by name so the order never jumps.
 */
export function groupProfit(
  rows: readonly FinanceTripMargin[],
  by: FinanceProfitGroupBy,
): FinanceProfitGroup[] {
  const groups = new Map<string, FinanceProfitGroup>();
  for (const row of rows) {
    const key = groupKey(row, by);
    const group = groups.get(key) ?? {
      key,
      trips: 0,
      revenueCents: 0,
      costCents: 0,
      marginCents: 0,
      marginBps: null,
    };
    group.trips += 1;
    group.revenueCents += row.revenueCents;
    group.costCents += row.carrierCostCents + row.tripExpensesCents;
    group.marginCents += row.marginCents;
    groups.set(key, group);
  }
  return [...groups.values()]
    .map((group) => ({ ...group, marginBps: marginBps(group.revenueCents, group.marginCents) }))
    .sort((a, b) => b.marginCents - a.marginCents || a.key.localeCompare(b.key, APP_LOCALE));
}

/** What the delivery report needs of a trip. */
export interface FinanceTripOutcome {
  deliveredAt: string | null;
  cancelledAt: string | null;
  /** Why a cancelled trip was cancelled (trip_cancellation_reason), if known. */
  reasonCode: string | null;
}

/** One month of the delivery report. */
export interface FinanceDeliveryMonth {
  month: string;
  delivered: number;
  cancelled: number;
  /** Cancelled over delivered plus cancelled, in basis points; null when both are zero. */
  cancellationBps: number | null;
}

export interface FinanceDeliverySummary {
  months: FinanceDeliveryMonth[];
  delivered: number;
  cancelled: number;
  cancellationBps: number | null;
  /** Cancelled trips by reason, most frequent first; trips without a reason go under "". */
  reasons: { reason: string; count: number }[];
}

/**
 * Deliveries and cancellations of the period, by month (America/Mexico_City).
 * `months` are the first days of the months to show, so a month with nothing
 * is a row of zeros. A trip counts where it ended: its delivery or its
 * cancellation date; one outside the months is left out.
 */
export function summarizeDeliveries(
  trips: readonly FinanceTripOutcome[],
  months: readonly string[],
): FinanceDeliverySummary {
  const rows = new Map(
    months.map((month): [string, FinanceDeliveryMonth] => [
      month,
      { month, delivered: 0, cancelled: 0, cancellationBps: null },
    ]),
  );
  const reasons = new Map<string, number>();
  for (const trip of trips) {
    if (trip.cancelledAt) {
      const row = rows.get(financeMonthOf(trip.cancelledAt) ?? '');
      if (row) {
        row.cancelled += 1;
        reasons.set(trip.reasonCode ?? '', (reasons.get(trip.reasonCode ?? '') ?? 0) + 1);
      }
    } else if (trip.deliveredAt) {
      const row = rows.get(financeMonthOf(trip.deliveredAt) ?? '');
      if (row) row.delivered += 1;
    }
  }
  const list = [...rows.values()].map((row) => ({
    ...row,
    cancellationBps: marginBps(row.delivered + row.cancelled, row.cancelled),
  }));
  const delivered = list.reduce((sum, row) => sum + row.delivered, 0);
  const cancelled = list.reduce((sum, row) => sum + row.cancelled, 0);
  return {
    months: list,
    delivered,
    cancelled,
    cancellationBps: marginBps(delivered + cancelled, cancelled),
    reasons: [...reasons.entries()]
      .map(([reason, count]) => ({ reason, count }))
      .sort((a, b) => b.count - a.count || a.reason.localeCompare(b.reason)),
  };
}

/** Basis points as a percentage with one decimal, "12.5 %" ("—" when null). */
export function formatBps(value: number | null): string {
  if (value === null) return '—';
  return `${new Intl.NumberFormat(APP_LOCALE, {
    minimumFractionDigits: 1,
    maximumFractionDigits: 1,
  }).format(value / 100)} %`;
}

/** What the summary of open items needs of one row of logistics_finance_open_items. */
export interface FinanceOpenItemLike {
  kind: 'receivable' | 'payable';
  openCents: number;
  daysOverdue: number;
  agingBucket: FinanceAgingBucket;
}

export interface FinanceOpenSummary {
  receivableCents: number;
  payableCents: number;
  /** What clients owe past its due date, and how many items that is. */
  overdueReceivableCents: number;
  overdueReceivableCount: number;
  /** Every aging bucket, in order, with what is open in it on each side. */
  buckets: { bucket: FinanceAgingBucket; receivableCents: number; payableCents: number }[];
}

/** Receivables and payables added up, and by aging bucket (every bucket, even empty). */
export function summarizeOpenItems(items: readonly FinanceOpenItemLike[]): FinanceOpenSummary {
  const buckets = new Map(
    FINANCE_AGING_BUCKETS.map((bucket) => [
      bucket,
      { bucket, receivableCents: 0, payableCents: 0 },
    ]),
  );
  const summary: FinanceOpenSummary = {
    receivableCents: 0,
    payableCents: 0,
    overdueReceivableCents: 0,
    overdueReceivableCount: 0,
    buckets: [],
  };
  for (const item of items) {
    const row = buckets.get(item.agingBucket);
    if (item.kind === 'receivable') {
      summary.receivableCents += item.openCents;
      if (row) row.receivableCents += item.openCents;
      if (item.daysOverdue > 0) {
        summary.overdueReceivableCents += item.openCents;
        summary.overdueReceivableCount += 1;
      }
    } else {
      summary.payableCents += item.openCents;
      if (row) row.payableCents += item.openCents;
    }
  }
  summary.buckets = [...buckets.values()];
  return summary;
}

/** What the balances by company need of one open item. */
export interface FinanceCompanyItem extends FinanceOpenItemLike {
  counterpartyId: string;
  counterpartyName: string;
  /** A payment to a carrier past its date that waits for the client to pay (D33-E1). */
  held: boolean;
}

/** What one client owes, or what one carrier is owed: its open items added up. */
export interface FinanceBalance {
  counterpartyId: string;
  counterpartyName: string;
  /** Open items: one per trip. */
  trips: number;
  /** Past its due date, held or not: the same days the aging buckets count. */
  overdueCents: number;
  /** The part of `overdueCents` that waits for the client (always 0 for a client). */
  heldCents: number;
  balanceCents: number;
}

/**
 * The open items of one side by company: the clients (`receivable`) or the
 * carriers (`payable`). Grouped by id, since two companies may share a legal
 * name. Biggest balance first, then by name and id so the order never jumps.
 */
export function groupOpenItems(
  items: readonly FinanceCompanyItem[],
  kind: FinanceOpenItemLike['kind'],
): FinanceBalance[] {
  const groups = new Map<string, FinanceBalance>();
  for (const item of items) {
    if (item.kind !== kind) continue;
    const group = groups.get(item.counterpartyId) ?? {
      counterpartyId: item.counterpartyId,
      counterpartyName: item.counterpartyName,
      trips: 0,
      overdueCents: 0,
      heldCents: 0,
      balanceCents: 0,
    };
    group.trips += 1;
    group.balanceCents += item.openCents;
    if (item.daysOverdue > 0) {
      group.overdueCents += item.openCents;
      if (item.held) group.heldCents += item.openCents;
    }
    groups.set(item.counterpartyId, group);
  }
  return [...groups.values()].sort(
    (a, b) =>
      b.balanceCents - a.balanceCents ||
      a.counterpartyName.localeCompare(b.counterpartyName, APP_LOCALE) ||
      a.counterpartyId.localeCompare(b.counterpartyId),
  );
}
