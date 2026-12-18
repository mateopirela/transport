import { z } from 'zod';

/**
 * Report queries for the logistics profile (web, /logistica).
 *
 * All reads go through RPCs that enforce the caller's permission in the
 * database (profit data requires the JP or an explicit permission), so the
 * UI only has to handle the "forbidden" error. This module never touches
 * tables directly.
 */

export const REPORT_GROUPS = ['client', 'carrier', 'route', 'trip'] as const;
export type ReportGroup = (typeof REPORT_GROUPS)[number];

export interface ReportDateRange {
  /** Inclusive start date, YYYY-MM-DD. */
  from: string;
  /** Inclusive end date, YYYY-MM-DD. */
  to: string;
}

export interface ProfitReportRow {
  /** Stable key of the group (client id, carrier id, route key or trip id). */
  key: string;
  label: string;
  trips: number;
  revenue: number;
  cost: number;
  profit: number;
  /** Profit over revenue as a percentage; 0 when there is no revenue. */
  marginPct: number;
}

export interface TripStats {
  trips: number;
  deliveries: number;
  cancellations: number;
}

export interface ReportsClient {
  rpc(
    fn: string,
    args?: Record<string, unknown>,
  ): PromiseLike<{ data: unknown; error: { message: string } | null }>;
}

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

const dateSchema = z
  .string()
  .regex(DATE_RE)
  .refine((value) => {
    const parsed = new Date(`${value}T00:00:00Z`);
    return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
  });

const rangeSchema = z
  .object({ from: dateSchema, to: dateSchema })
  .refine((range) => range.from <= range.to, { message: 'invalid_range' });

const profitRowSchema = z.object({
  key: z.union([z.string(), z.number()]).transform(String),
  label: z.string().nullable().optional(),
  trips: z.coerce.number().default(0),
  revenue: z.coerce.number().default(0),
  cost: z.coerce.number().default(0),
});

const statsSchema = z.object({
  trips: z.coerce.number().default(0),
  deliveries: z.coerce.number().default(0),
  cancellations: z.coerce.number().default(0),
});

function toIsoDate(date: Date): string {
  return date.toISOString().slice(0, 10);
}

/** Default range: the last 30 days including today (UTC). */
export function defaultReportRange(now: Date = new Date()): ReportDateRange {
  const to = toIsoDate(now);
  const start = new Date(now.getTime());
  start.setUTCDate(start.getUTCDate() - 29);
  return { from: toIsoDate(start), to };
}

/**
 * Parses a range from search params. Invalid or missing values fall back to
 * the default range, and swapped bounds are put in order.
 */
export function parseReportRange(
  params: { from?: string | null; to?: string | null },
  now: Date = new Date(),
): ReportDateRange {
  const fallback = defaultReportRange(now);
  const from = dateSchema.safeParse(params.from ?? undefined);
  const to = dateSchema.safeParse(params.to ?? undefined);
  const range = {
    from: from.success ? from.data : fallback.from,
    to: to.success ? to.data : fallback.to,
  };
  return range.from <= range.to ? range : { from: range.to, to: range.from };
}

export function parseReportGroup(value: string | null | undefined): ReportGroup {
  return (REPORT_GROUPS as readonly string[]).includes(value ?? '')
    ? (value as ReportGroup)
    : 'client';
}

function assertRange(range: ReportDateRange): ReportDateRange {
  const parsed = rangeSchema.safeParse(range);
  if (!parsed.success) {
    throw new Error('Invalid report date range');
  }
  return parsed.data;
}

function roundCents(value: number): number {
  return Math.round(value * 100) / 100;
}

/**
 * Profit grouped by client, carrier, route or trip for the given range.
 * Rows are sorted by profit, highest first.
 */
export async function getProfitReport(
  client: ReportsClient,
  group: ReportGroup,
  range: ReportDateRange,
): Promise<ProfitReportRow[]> {
  const { from, to } = assertRange(range);
  const { data, error } = await client.rpc('logistics_profit_report', {
    p_group_by: group,
    p_from: from,
    p_to: to,
  });
  if (error) {
    throw new Error(`logistics_profit_report failed: ${error.message}`);
  }

  const rows = z.array(profitRowSchema).parse(data ?? []);
  return rows
    .map((row): ProfitReportRow => {
      const revenue = roundCents(row.revenue);
      const cost = roundCents(row.cost);
      const profit = roundCents(revenue - cost);
      return {
        key: row.key,
        label: row.label?.trim() || row.key,
        trips: row.trips,
        revenue,
        cost,
        profit,
        marginPct: revenue > 0 ? roundCents((profit / revenue) * 100) : 0,
      };
    })
    .sort((a, b) => b.profit - a.profit);
}

/** Counts of trips, deliveries and cancellations within the range. */
export async function getTripStats(
  client: ReportsClient,
  range: ReportDateRange,
): Promise<TripStats> {
  const { from, to } = assertRange(range);
  const { data, error } = await client.rpc('logistics_trip_stats', {
    p_from: from,
    p_to: to,
  });
  if (error) {
    throw new Error(`logistics_trip_stats failed: ${error.message}`);
  }

  const row = Array.isArray(data) ? data[0] : data;
  return statsSchema.parse(row ?? {});
}

/** Totals across all rows of a profit report. */
export function summarizeProfitReport(rows: readonly ProfitReportRow[]): {
  trips: number;
  revenue: number;
  cost: number;
  profit: number;
  marginPct: number;
} {
  const totals = rows.reduce(
    (acc, row) => ({
      trips: acc.trips + row.trips,
      revenue: acc.revenue + row.revenue,
      cost: acc.cost + row.cost,
    }),
    { trips: 0, revenue: 0, cost: 0 },
  );
  const revenue = roundCents(totals.revenue);
  const cost = roundCents(totals.cost);
  const profit = roundCents(revenue - cost);
  return {
    trips: totals.trips,
    revenue,
    cost,
    profit,
    marginPct: revenue > 0 ? roundCents((profit / revenue) * 100) : 0,
  };
}

/** Loads the profit report and the trip statistics in parallel. */
export async function getLogisticsReports(
  client: ReportsClient,
  group: ReportGroup,
  range: ReportDateRange,
): Promise<{
  profit: ProfitReportRow[];
  totals: ReturnType<typeof summarizeProfitReport>;
  stats: TripStats;
}> {
  const [profit, stats] = await Promise.all([
    getProfitReport(client, group, range),
    getTripStats(client, range),
  ]);
  return { profit, totals: summarizeProfitReport(profit), stats };
}