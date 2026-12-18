import type { SupabaseClient } from '@supabase/supabase-js';

/**
 * Finance queries for the logistics lead (JP) only.
 *
 * Every query runs under the caller's session, so RLS on the finance tables
 * (receivables, payables, margin_settings, margin_override_requests,
 * trip_costs) is the real gate: any non-JP user gets zero rows. Pages and
 * server actions must still call `requireLogisticsFeature` before using these
 * helpers so the UI fails fast with a proper message.
 *
 * Write operations (authorize payment, margins, overrides, costs) live in
 * `finance-actions.ts` and go through RPCs. This module is read-only.
 */

export type FinanceClient = SupabaseClient;

export type SettlementStatus = 'pending' | 'overdue' | 'paid';

export type ReceivableRow = {
  id: string;
  trip_id: string | null;
  client_id: string | null;
  amount_cents: number;
  due_date: string | null;
  paid_at: string | null;
  status: SettlementStatus;
};

export type PayableRow = {
  id: string;
  trip_id: string | null;
  carrier_id: string | null;
  amount_cents: number;
  due_date: string | null;
  paid_at: string | null;
  authorized_by: string | null;
  authorized_at: string | null;
  status: SettlementStatus;
};

export type MarginSettingRow = {
  id: string;
  client_id: string | null;
  route_id: string | null;
  min_margin_pct: number;
  updated_at: string | null;
};

export type MarginOverrideStatus = 'pending' | 'approved' | 'rejected';

export type MarginOverrideRequestRow = {
  id: string;
  offer_id: string | null;
  trip_id: string | null;
  requested_by: string | null;
  margin_pct: number;
  min_margin_pct: number;
  reason: string | null;
  status: MarginOverrideStatus;
  resolved_by: string | null;
  resolved_at: string | null;
  created_at: string | null;
};

export type TripCostRow = {
  id: string;
  trip_id: string;
  category: string | null;
  amount_cents: number;
  created_at: string | null;
};

export type SettlementFilters = {
  status?: SettlementStatus;
  /** Client id for receivables, carrier id for payables. */
  counterpartyId?: string;
  tripId?: string;
  dueFrom?: string;
  dueTo?: string;
  limit?: number;
  offset?: number;
};

export type SettlementTotals = {
  pending_cents: number;
  overdue_cents: number;
  paid_cents: number;
  total_cents: number;
};

export type CounterpartyTotals = SettlementTotals & {
  counterparty_id: string | null;
};

export type TripFinanceSummary = {
  trip_id: string;
  revenue_cents: number;
  costs_cents: number;
  payables_cents: number;
  profit_cents: number;
  margin_pct: number | null;
  costs: TripCostRow[];
  receivables: ReceivableRow[];
  payables: PayableRow[];
};

const DEFAULT_LIMIT = 50;
const MAX_LIMIT = 200;

function clampLimit(limit: number | undefined): number {
  if (limit === undefined || !Number.isFinite(limit)) return DEFAULT_LIMIT;
  return Math.min(Math.max(Math.trunc(limit), 1), MAX_LIMIT);
}

function clampOffset(offset: number | undefined): number {
  if (offset === undefined || !Number.isFinite(offset)) return 0;
  return Math.max(Math.trunc(offset), 0);
}

function fail(context: string, error: { message: string }): never {
  throw new Error(`${context}: ${error.message}`);
}

/** Emptied totals accumulator. */
function emptyTotals(): SettlementTotals {
  return { pending_cents: 0, overdue_cents: 0, paid_cents: 0, total_cents: 0 };
}

/**
 * Effective status of a settlement row. A row without payment whose due date
 * has passed is overdue even if the stored status was not refreshed yet.
 */
export function effectiveStatus(
  row: { status: SettlementStatus; paid_at: string | null; due_date: string | null },
  now: Date = new Date(),
): SettlementStatus {
  if (row.paid_at || row.status === 'paid') return 'paid';
  if (row.due_date) {
    const due = new Date(`${row.due_date.slice(0, 10)}T23:59:59.999Z`);
    if (!Number.isNaN(due.getTime()) && due.getTime() < now.getTime()) return 'overdue';
  }
  return row.status === 'overdue' ? 'overdue' : 'pending';
}

function addToTotals(
  totals: SettlementTotals,
  status: SettlementStatus,
  amountCents: number,
): void {
  if (status === 'paid') totals.paid_cents += amountCents;
  else if (status === 'overdue') totals.overdue_cents += amountCents;
  else totals.pending_cents += amountCents;
  totals.total_cents += amountCents;
}

/** Totals for a list of receivables or payables. */
export function summarizeSettlements(
  rows: ReadonlyArray<{
    status: SettlementStatus;
    paid_at: string | null;
    due_date: string | null;
    amount_cents: number;
  }>,
  now: Date = new Date(),
): SettlementTotals {
  const totals = emptyTotals();
  for (const row of rows) addToTotals(totals, effectiveStatus(row, now), row.amount_cents);
  return totals;
}

/** Totals grouped by client (receivables) or carrier (payables). */
export function groupTotalsByCounterparty(
  rows: ReadonlyArray<
    | (ReceivableRow & { client_id: string | null })
    | (PayableRow & { carrier_id: string | null })
  >,
  now: Date = new Date(),
): CounterpartyTotals[] {
  const groups = new Map<string | null, SettlementTotals>();
  for (const row of rows) {
    const key = 'client_id' in row ? row.client_id : row.carrier_id;
    const totals = groups.get(key) ?? emptyTotals();
    addToTotals(totals, effectiveStatus(row, now), row.amount_cents);
    groups.set(key, totals);
  }
  return Array.from(groups.entries()).map(([counterparty_id, totals]) => ({
    counterparty_id,
    ...totals,
  }));
}

/** Receivables (cobranza) with optional filters, ordered by due date. */
export async function listReceivables(
  supabase: FinanceClient,
  filters: SettlementFilters = {},
): Promise<ReceivableRow[]> {
  const limit = clampLimit(filters.limit);
  const offset = clampOffset(filters.offset);
  let query = supabase
    .from('receivables')
    .select('id, trip_id, client_id, amount_cents, due_date, paid_at, status')
    .order('due_date', { ascending: true, nullsFirst: false })
    .range(offset, offset + limit - 1);

  if (filters.status) query = query.eq('status', filters.status);
  if (filters.counterpartyId) query = query.eq('client_id', filters.counterpartyId);
  if (filters.tripId) query = query.eq('trip_id', filters.tripId);
  if (filters.dueFrom) query = query.gte('due_date', filters.dueFrom);
  if (filters.dueTo) query = query.lte('due_date', filters.dueTo);

  const { data, error } = await query;
  if (error) fail('listReceivables', error);
  return (data ?? []) as ReceivableRow[];
}

/** Payables to carriers with optional filters, ordered by due date. */
export async function listPayables(
  supabase: FinanceClient,
  filters: SettlementFilters = {},
): Promise<PayableRow[]> {
  const limit = clampLimit(filters.limit);
  const offset = clampOffset(filters.offset);
  let query = supabase
    .from('payables')
    .select(
      'id, trip_id, carrier_id, amount_cents, due_date, paid_at, authorized_by, authorized_at, status',
    )
    .order('due_date', { ascending: true, nullsFirst: false })
    .range(offset, offset + limit - 1);

  if (filters.status) query = query.eq('status', filters.status);
  if (filters.counterpartyId) query = query.eq('carrier_id', filters.counterpartyId);
  if (filters.tripId) query = query.eq('trip_id', filters.tripId);
  if (filters.dueFrom) query = query.gte('due_date', filters.dueFrom);
  if (filters.dueTo) query = query.lte('due_date', filters.dueTo);

  const { data, error } = await query;
  if (error) fail('listPayables', error);
  return (data ?? []) as PayableRow[];
}

/** Payments waiting for the JP's authorization (unpaid and not yet authorized). */
export async function listPaymentsToAuthorize(
  supabase: FinanceClient,
  options: { limit?: number; offset?: number } = {},
): Promise<PayableRow[]> {
  const limit = clampLimit(options.limit);
  const offset = clampOffset(options.offset);
  const { data, error } = await supabase
    .from('payables')
    .select(
      'id, trip_id, carrier_id, amount_cents, due_date, paid_at, authorized_by, authorized_at, status',
    )
    .is('authorized_at', null)
    .is('paid_at', null)
    .order('due_date', { ascending: true, nullsFirst: false })
    .range(offset, offset + limit - 1);
  if (error) fail('listPaymentsToAuthorize', error);
  return (data ?? []) as PayableRow[];
}

/** Global minimum margin plus per-client / per-route overrides. */
export async function listMarginSettings(supabase: FinanceClient): Promise<MarginSettingRow[]> {
  const { data, error } = await supabase
    .from('margin_settings')
    .select('id, client_id, route_id, min_margin_pct, updated_at')
    .order('updated_at', { ascending: false, nullsFirst: false });
  if (error) fail('listMarginSettings', error);
  return (data ?? []) as MarginSettingRow[];
}

/** The global minimum margin (row without client or route), or null if unset. */
export async function getGlobalMinMarginPct(supabase: FinanceClient): Promise<number | null> {
  const { data, error } = await supabase
    .from('margin_settings')
    .select('min_margin_pct')
    .is('client_id', null)
    .is('route_id', null)
    .maybeSingle();
  if (error) fail('getGlobalMinMarginPct', error);
  const value = (data as { min_margin_pct: number | null } | null)?.min_margin_pct;
  return value ?? null;
}

/** Margin override requests, newest first, optionally filtered by status. */
export async function listMarginOverrideRequests(
  supabase: FinanceClient,
  filters: { status?: MarginOverrideStatus; limit?: number; offset?: number } = {},
): Promise<MarginOverrideRequestRow[]> {
  const limit = clampLimit(filters.limit);
  const offset = clampOffset(filters.offset);
  let query = supabase
    .from('margin_override_requests')
    .select(
      'id, offer_id, trip_id, requested_by, margin_pct, min_margin_pct, reason, status, resolved_by, resolved_at, created_at',
    )
    .order('created_at', { ascending: false, nullsFirst: false })
    .range(offset, offset + limit - 1);
  if (filters.status) query = query.eq('status', filters.status);

  const { data, error } = await query;
  if (error) fail('listMarginOverrideRequests', error);
  return (data ?? []) as MarginOverrideRequestRow[];
}

/** Number of override requests waiting for the JP (for Inicio and Notificaciones). */
export async function countPendingMarginOverrides(supabase: FinanceClient): Promise<number> {
  const { count, error } = await supabase
    .from('margin_override_requests')
    .select('id', { count: 'exact', head: true })
    .eq('status', 'pending');
  if (error) fail('countPendingMarginOverrides', error);
  return count ?? 0;
}

/** Final costs registered for a trip. */
export async function listTripCosts(
  supabase: FinanceClient,
  tripId: string,
): Promise<TripCostRow[]> {
  const { data, error } = await supabase
    .from('trip_costs')
    .select('id, trip_id, category, amount_cents, created_at')
    .eq('trip_id', tripId)
    .order('created_at', { ascending: true, nullsFirst: false });
  if (error) fail('listTripCosts', error);
  return (data ?? []) as TripCostRow[];
}

/**
 * Per-trip finance summary: revenue (receivables), costs, carrier payables
 * and resulting profit and margin. Returns zeros when the caller has no
 * access, since RLS hides the rows.
 */
export async function getTripFinanceSummary(
  supabase: FinanceClient,
  tripId: string,
): Promise<TripFinanceSummary> {
  const [costs, receivables, payables] = await Promise.all([
    listTripCosts(supabase, tripId),
    listReceivables(supabase, { tripId, limit: MAX_LIMIT }),
    listPayables(supabase, { tripId, limit: MAX_LIMIT }),
  ]);

  const sum = (values: number[]) => values.reduce((acc, v) => acc + v, 0);
  const revenue_cents = sum(receivables.map((r) => r.amount_cents));
  const costs_cents = sum(costs.map((c) => c.amount_cents));
  const payables_cents = sum(payables.map((p) => p.amount_cents));
  const totalCost = costs_cents > 0 ? costs_cents : payables_cents;
  const profit_cents = revenue_cents - totalCost;
  const margin_pct =
    revenue_cents > 0 ? Math.round((profit_cents / revenue_cents) * 10000) / 100 : null;

  return {
    trip_id: tripId,
    revenue_cents,
    costs_cents,
    payables_cents,
    profit_cents,
    margin_pct,
    costs,
    receivables,
    payables,
  };
}

/** Overall dashboard numbers for the Finanzas tab. */
export async function getFinanceOverview(
  supabase: FinanceClient,
  now: Date = new Date(),
): Promise<{
  receivables: SettlementTotals;
  payables: SettlementTotals;
  pendingAuthorizations: number;
  pendingOverrides: number;
}> {
  const [receivables, payables, toAuthorize, pendingOverrides] = await Promise.all([
    listReceivables(supabase, { limit: MAX_LIMIT }),
    listPayables(supabase, { limit: MAX_LIMIT }),
    listPaymentsToAuthorize(supabase, { limit: MAX_LIMIT }),
    countPendingMarginOverrides(supabase),
  ]);

  return {
    receivables: summarizeSettlements(receivables, now),
    payables: summarizeSettlements(payables, now),
    pendingAuthorizations: toAuthorize.length,
    pendingOverrides,
  };
}