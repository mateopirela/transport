import { supabase } from './supabase';

export type OperatorSettlementStatus = 'issued' | 'paid';

export interface OperatorSettlementLine {
  id: string;
  kind: string;
  label: string;
  amountCents: number;
}

/**
 * Operator-facing settlement. It intentionally contains only the operator's own
 * payout data: never income, margin or company expenses.
 */
export interface OperatorSettlement {
  tripId: string;
  status: OperatorSettlementStatus;
  payoutCents: number;
  lines: OperatorSettlementLine[];
  issuedAt: string | null;
  paidAt: string | null;
}

export interface TripProfitRow {
  tripId: string;
  incomeCents: number;
  expensesCents: number;
  profitCents: number;
  settlementStatus: 'draft' | 'issued' | 'paid' | null;
}

interface RpcClient {
  rpc: (
    fn: string,
    args?: Record<string, unknown>,
  ) => PromiseLike<{ data: unknown; error: { message: string } | null }>;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function toInt(value: unknown): number {
  const n = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(n) ? Math.round(n) : 0;
}

function toStringOrNull(value: unknown): string | null {
  return typeof value === 'string' && value.length > 0 ? value : null;
}

function parseLine(raw: unknown, index: number): OperatorSettlementLine | null {
  if (!isRecord(raw)) return null;
  return {
    id: typeof raw.id === 'string' ? raw.id : String(index),
    kind: typeof raw.kind === 'string' ? raw.kind : 'other',
    label: typeof raw.label === 'string' ? raw.label : '',
    amountCents: toInt(raw.amount_cents),
  };
}

/**
 * Parses the RPC payload. Returns null while the settlement is not issued
 * (draft or nonexistent). Any extra field is dropped on purpose.
 */
export function parseOperatorSettlement(
  tripId: string,
  data: unknown,
): OperatorSettlement | null {
  const row = Array.isArray(data) ? data[0] : data;
  if (!isRecord(row)) return null;

  const status = row.status;
  if (status !== 'issued' && status !== 'paid') return null;

  const rawLines = Array.isArray(row.lines) ? row.lines : [];
  const lines = rawLines
    .map((line, index) => parseLine(line, index))
    .filter((line): line is OperatorSettlementLine => line !== null);

  return {
    tripId,
    status,
    payoutCents: toInt(row.operator_pay_cents),
    lines,
    issuedAt: toStringOrNull(row.issued_at),
    paidAt: toStringOrNull(row.paid_at),
  };
}

export async function fetchOperatorSettlement(
  tripId: string,
  client: RpcClient = supabase as unknown as RpcClient,
): Promise<OperatorSettlement | null> {
  const { data, error } = await client.rpc('operator_trip_settlement', {
    p_trip_id: tripId,
  });
  if (error) {
    throw new Error(error.message);
  }
  return parseOperatorSettlement(tripId, data);
}

function parseProfitRow(raw: unknown): TripProfitRow | null {
  if (!isRecord(raw) || typeof raw.trip_id !== 'string') return null;
  const status = raw.settlement_status;
  return {
    tripId: raw.trip_id,
    incomeCents: toInt(raw.income_cents),
    expensesCents: toInt(raw.expenses_cents),
    profitCents: toInt(raw.profit_cents),
    settlementStatus:
      status === 'draft' || status === 'issued' || status === 'paid' ? status : null,
  };
}

/** Manager-only: profit per trip for a period (dates as YYYY-MM-DD). */
export async function fetchTripProfitSummary(
  from: string,
  to: string,
  client: RpcClient = supabase as unknown as RpcClient,
): Promise<TripProfitRow[]> {
  const { data, error } = await client.rpc('carrier_trip_profit_summary', {
    p_from: from,
    p_to: to,
  });
  if (error) {
    throw new Error(error.message);
  }
  if (!Array.isArray(data)) return [];
  return data.map(parseProfitRow).filter((row): row is TripProfitRow => row !== null);
}
