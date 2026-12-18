import type { SupabaseClient } from "@supabase/supabase-js";

/**
 * Aggregates for the Logística "Inicio" tab.
 *
 * Every query goes through the caller's Supabase client, so RLS decides what is
 * visible. Margin and income figures are only requested when the caller holds
 * the `finance` permission; otherwise they come back as `null`.
 */

export const URGENT_WINDOW_HOURS = 48;
export const URGENT_LOADS_LIMIT = 5;

const LOAD_STATUS_TO_QUOTE = ["pending_quote"] as const;
const LOAD_STATUS_AWAITING_CLIENT = ["quoted"] as const;
const LOAD_STATUS_OPEN_FOR_OFFERS = ["published", "negotiating"] as const;
const OFFER_STATUS_PENDING = ["pending", "countered"] as const;
const TRIP_STATUS_ACTIVE = ["assigned", "pickup", "in_transit", "at_delivery"] as const;
const INCIDENT_STATUS_OPEN = ["open", "in_review"] as const;

export type HomeUrgentLoad = {
  id: string;
  status: string;
  origin: string | null;
  destination: string | null;
  pickupAt: string | null;
  responsibleId: string | null;
};

export type HomeMonthFinance = {
  /** Invoiced income for the month (accrual basis), as returned by the RPC. */
  income: number;
  /** Estimated gross margin for the month, as returned by the RPC. */
  margin: number;
};

export type LogisticsHome = {
  loadsToQuote: number;
  quotesAwaitingClient: number;
  pendingOffers: number;
  activeTrips: number;
  openIncidents: number;
  urgentLoads: HomeUrgentLoad[];
  /** `null` when the caller lacks the `finance` permission or data is unavailable. */
  monthFinance: HomeMonthFinance | null;
};

export type LogisticsHomeOptions = {
  /** Whether the active staff member holds the `finance` permission. */
  canViewFinance: boolean;
  /** Restrict counts to loads/trips owned by this staff profile, if provided. */
  responsibleId?: string | null;
  /** Clock override for tests. */
  now?: Date;
};

type CountResult = { count: number | null; error: unknown };

function safeCount(result: CountResult): number {
  if (result.error) return 0;
  return result.count ?? 0;
}

/** First day of the month in `YYYY-MM-01` format (UTC), as used by finance RPCs. */
export function monthStart(now: Date): string {
  const y = now.getUTCFullYear();
  const m = String(now.getUTCMonth() + 1).padStart(2, "0");
  return `${y}-${m}-01`;
}

function toNumber(value: unknown): number {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string") {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return 0;
}

/** Normalizes the `logistics_finance_summary` RPC payload (row or single-element array). */
export function parseMonthFinance(data: unknown): HomeMonthFinance | null {
  const row = Array.isArray(data) ? data[0] : data;
  if (!row || typeof row !== "object") return null;
  const record = row as Record<string, unknown>;
  return {
    income: toNumber(record.invoiced_income ?? record.income),
    margin: toNumber(record.gross_margin ?? record.margin),
  };
}

async function fetchMonthFinance(
  supabase: SupabaseClient,
  now: Date,
): Promise<HomeMonthFinance | null> {
  const { data, error } = await supabase.rpc("logistics_finance_summary", {
    p_month: monthStart(now),
  });
  if (error) return null;
  return parseMonthFinance(data);
}

async function fetchUrgentLoads(
  supabase: SupabaseClient,
  now: Date,
  responsibleId: string | null,
): Promise<HomeUrgentLoad[]> {
  const limit = new Date(now.getTime() + URGENT_WINDOW_HOURS * 60 * 60 * 1000);
  let query = supabase
    .from("loads")
    .select("id, status, origin_label, destination_label, pickup_at, responsible_id")
    .in("status", [...LOAD_STATUS_TO_QUOTE, ...LOAD_STATUS_AWAITING_CLIENT, ...LOAD_STATUS_OPEN_FOR_OFFERS])
    .not("pickup_at", "is", null)
    .lte("pickup_at", limit.toISOString())
    .order("pickup_at", { ascending: true })
    .limit(URGENT_LOADS_LIMIT);
  if (responsibleId) query = query.eq("responsible_id", responsibleId);

  const { data, error } = await query;
  if (error || !data) return [];

  return (data as Array<Record<string, unknown>>).map((row) => ({
    id: String(row.id),
    status: String(row.status),
    origin: (row.origin_label as string | null) ?? null,
    destination: (row.destination_label as string | null) ?? null,
    pickupAt: (row.pickup_at as string | null) ?? null,
    responsibleId: (row.responsible_id as string | null) ?? null,
  }));
}

export async function getLogisticsHome(
  supabase: SupabaseClient,
  options: LogisticsHomeOptions,
): Promise<LogisticsHome> {
  const now = options.now ?? new Date();
  const responsibleId = options.responsibleId ?? null;

  const loadsCount = (statuses: readonly string[]) => {
    let query = supabase
      .from("loads")
      .select("id", { count: "exact", head: true })
      .in("status", [...statuses]);
    if (responsibleId) query = query.eq("responsible_id", responsibleId);
    return query;
  };

  const tripsQuery = supabase
    .from("trips")
    .select("id", { count: "exact", head: true })
    .in("status", [...TRIP_STATUS_ACTIVE]);

  const offersQuery = supabase
    .from("offers")
    .select("id", { count: "exact", head: true })
    .in("status", [...OFFER_STATUS_PENDING]);

  const incidentsQuery = supabase
    .from("incidents")
    .select("id", { count: "exact", head: true })
    .in("status", [...INCIDENT_STATUS_OPEN]);

  const [toQuote, awaitingClient, offers, trips, incidents, urgentLoads, monthFinance] =
    await Promise.all([
      loadsCount(LOAD_STATUS_TO_QUOTE),
      loadsCount(LOAD_STATUS_AWAITING_CLIENT),
      offersQuery,
      tripsQuery,
      incidentsQuery,
      fetchUrgentLoads(supabase, now, responsibleId),
      options.canViewFinance ? fetchMonthFinance(supabase, now) : Promise.resolve(null),
    ]);

  return {
    loadsToQuote: safeCount(toQuote),
    quotesAwaitingClient: safeCount(awaitingClient),
    pendingOffers: safeCount(offers),
    activeTrips: safeCount(trips),
    openIncidents: safeCount(incidents),
    urgentLoads,
    monthFinance: options.canViewFinance ? monthFinance : null,
  };
}