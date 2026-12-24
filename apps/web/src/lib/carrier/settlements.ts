import { createClient } from '@/lib/supabase/server';

export type ExpenseCategory = 'fuel' | 'tolls' | 'per_diem' | 'maintenance' | 'other';

export type SettlementStatus = 'draft' | 'issued' | 'paid';

export type TripExpense = {
  id: string;
  tripId: string;
  category: ExpenseCategory;
  amountCents: number;
  note: string | null;
  createdAt: string;
};

export type TripSettlementLine = {
  id: string;
  kind: string;
  label: string;
  amountCents: number;
};

export type TripSettlement = {
  id: string;
  tripId: string;
  status: SettlementStatus;
  incomeCents: number;
  expensesCents: number;
  operatorPayCents: number;
  issuedAt: string | null;
  paidAt: string | null;
  lines: TripSettlementLine[];
};

export type TripProfitRow = {
  tripId: string;
  incomeCents: number;
  expensesCents: number;
  profitCents: number;
  settlementStatus: SettlementStatus | null;
};

export type TripProfitSummary = {
  rows: TripProfitRow[];
  totals: {
    incomeCents: number;
    expensesCents: number;
    profitCents: number;
  };
};

export type SettlementListItem = {
  id: string;
  tripId: string;
  status: SettlementStatus;
  incomeCents: number;
  expensesCents: number;
  operatorPayCents: number;
  issuedAt: string | null;
  paidAt: string | null;
};

type QueryError = { message: string } | null;

type LooseQuery = PromiseLike<{ data: unknown; error: QueryError }> & {
  select: (columns: string) => LooseQuery;
  eq: (column: string, value: unknown) => LooseQuery;
  order: (column: string, options?: { ascending?: boolean }) => LooseQuery;
  limit: (count: number) => LooseQuery;
  maybeSingle: () => PromiseLike<{ data: unknown; error: QueryError }>;
};

// The RPCs and tables of this block may not be in the generated types yet,
// so the client is accessed through a minimal structural interface.
type LooseClient = {
  from: (table: string) => LooseQuery;
  rpc: (
    fn: string,
    args?: Record<string, unknown>,
  ) => PromiseLike<{ data: unknown; error: QueryError }>;
};

async function getClient(): Promise<LooseClient> {
  const supabase = await createClient();
  return supabase as unknown as LooseClient;
}

type Row = Record<string, unknown>;

function num(value: unknown): number {
  const n = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(n) ? n : 0;
}

function str(value: unknown): string {
  return typeof value === 'string' ? value : String(value ?? '');
}

function strOrNull(value: unknown): string | null {
  return value === null || value === undefined ? null : String(value);
}

function asRows(data: unknown): Row[] {
  return Array.isArray(data) ? (data as Row[]) : [];
}

function mapExpense(row: Row): TripExpense {
  return {
    id: str(row.id),
    tripId: str(row.trip_id),
    category: str(row.category) as ExpenseCategory,
    amountCents: num(row.amount_cents),
    note: strOrNull(row.note),
    createdAt: str(row.created_at),
  };
}

function mapLine(row: Row): TripSettlementLine {
  return {
    id: str(row.id),
    kind: str(row.kind),
    label: str(row.label),
    amountCents: num(row.amount_cents),
  };
}

function mapSettlementBase(row: Row): SettlementListItem {
  return {
    id: str(row.id),
    tripId: str(row.trip_id),
    status: str(row.status) as SettlementStatus,
    incomeCents: num(row.income_cents),
    expensesCents: num(row.expenses_cents),
    operatorPayCents: num(row.operator_pay_cents),
    issuedAt: strOrNull(row.issued_at),
    paidAt: strOrNull(row.paid_at),
  };
}

const SETTLEMENT_COLUMNS =
  'id, trip_id, status, income_cents, expenses_cents, operator_pay_cents, issued_at, paid_at';

/**
 * Profit per trip (income - expenses) for a period, with period totals.
 * Dates are ISO dates (YYYY-MM-DD).
 */
export async function getTripProfitSummary(from: string, to: string): Promise<TripProfitSummary> {
  const supabase = await getClient();
  const { data, error } = await supabase.rpc('carrier_trip_profit_summary', {
    p_from: from,
    p_to: to,
  });
  if (error) {
    throw new Error(`carrier_trip_profit_summary failed: ${error.message}`);
  }

  const rows: TripProfitRow[] = asRows(data).map((row) => {
    const incomeCents = num(row.income_cents);
    const expensesCents = num(row.expenses_cents);
    return {
      tripId: str(row.trip_id),
      incomeCents,
      expensesCents,
      profitCents:
        row.profit_cents === undefined || row.profit_cents === null
          ? incomeCents - expensesCents
          : num(row.profit_cents),
      settlementStatus: row.settlement_status ? (str(row.settlement_status) as SettlementStatus) : null,
    };
  });

  const totals = rows.reduce(
    (acc, row) => ({
      incomeCents: acc.incomeCents + row.incomeCents,
      expensesCents: acc.expensesCents + row.expensesCents,
      profitCents: acc.profitCents + row.profitCents,
    }),
    { incomeCents: 0, expensesCents: 0, profitCents: 0 },
  );

  return { rows, totals };
}

/** Expenses recorded for a trip, oldest first. RLS limits this to the owning company. */
export async function getTripExpenses(tripId: string): Promise<TripExpense[]> {
  const supabase = await getClient();
  const { data, error } = await supabase
    .from('trip_expenses')
    .select('id, trip_id, category, amount_cents, note, created_at')
    .eq('trip_id', tripId)
    .order('created_at', { ascending: true });
  if (error) {
    throw new Error(`trip_expenses query failed: ${error.message}`);
  }
  return asRows(data).map(mapExpense);
}

/** The settlement of a trip with its operator-visible lines, or null if none exists yet. */
export async function getTripSettlement(tripId: string): Promise<TripSettlement | null> {
  const supabase = await getClient();
  const { data, error } = await supabase
    .from('trip_settlements')
    .select(SETTLEMENT_COLUMNS)
    .eq('trip_id', tripId)
    .maybeSingle();
  if (error) {
    throw new Error(`trip_settlements query failed: ${error.message}`);
  }
  if (!data) return null;

  const base = mapSettlementBase(data as Row);

  const { data: lineData, error: lineError } = await supabase
    .from('trip_settlement_lines')
    .select('id, kind, label, amount_cents')
    .eq('settlement_id', base.id)
    .order('created_at', { ascending: true });
  if (lineError) {
    throw new Error(`trip_settlement_lines query failed: ${lineError.message}`);
  }

  return { ...base, lines: asRows(lineData).map(mapLine) };
}

/** The owner's settlements, most recent first, optionally filtered by status. */
export async function listCarrierSettlements(
  options: { status?: SettlementStatus; limit?: number } = {},
): Promise<SettlementListItem[]> {
  const supabase = await getClient();
  let query = supabase
    .from('trip_settlements')
    .select(SETTLEMENT_COLUMNS)
    .order('created_at', { ascending: false })
    .limit(options.limit ?? 50);
  if (options.status) {
    query = query.eq('status', options.status);
  }
  const { data, error } = await query;
  if (error) {
    throw new Error(`trip_settlements list failed: ${error.message}`);
  }
  return asRows(data).map(mapSettlementBase);
}