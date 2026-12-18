import "server-only";

import { requireLogisticsOwner } from "@/lib/logistics/context";
import { createClient } from "@/lib/supabase/server";

/**
 * Server-side finance queries for the logistics Finanzas tab.
 *
 * Every query starts with `requireLogisticsOwner()`: finance data is
 * owner-only. The database enforces the same rule through RLS and the
 * `is_logistics_owner()` check inside the RPCs, so this guard is the UI
 * mirror of the database rule, not the only line of defense.
 *
 * All money values are integer cents.
 */

export type FinanceSummary = {
  month: string;
  billedToClientsCents: number;
  paidToCarriersCents: number;
  pendingReceivableCents: number;
  pendingPayableCents: number;
  expensesCents: number;
  uafirCents: number;
};

export type CashFlowPoint = {
  period: string;
  inflowCents: number;
  outflowCents: number;
  netCents: number;
};

export type TripMargin = {
  tripId: string;
  label: string | null;
  tripDate: string | null;
  revenueCents: number;
  costCents: number;
  marginCents: number;
  marginPct: number | null;
};

export type PendingPayments = {
  receivableCents: number;
  payableCents: number;
};

export type LogisticsExpense = {
  id: string;
  category: string;
  amountCents: number;
  date: string;
  tripId: string | null;
  notes: string | null;
};

export type LogisticsBudget = {
  id: string;
  month: string;
  category: string;
  amountCents: number;
};

const MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])(-\d{2})?$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/** Normalizes "YYYY-MM" or "YYYY-MM-DD" to the first day of the month. */
export function normalizeMonth(month: string): string {
  if (!MONTH_RE.test(month)) {
    throw new Error("Invalid month");
  }
  return `${month.slice(0, 7)}-01`;
}

/** Returns the first day of the month and the first day of the next month. */
export function monthRange(month: string): { from: string; to: string } {
  const from = normalizeMonth(month);
  const year = Number(from.slice(0, 4));
  const monthIndex = Number(from.slice(5, 7));
  const nextYear = monthIndex === 12 ? year + 1 : year;
  const nextMonth = monthIndex === 12 ? 1 : monthIndex + 1;
  const to = `${String(nextYear).padStart(4, "0")}-${String(nextMonth).padStart(2, "0")}-01`;
  return { from, to };
}

function assertDate(value: string): string {
  if (!DATE_RE.test(value)) {
    throw new Error("Invalid date");
  }
  return value;
}

function num(value: unknown): number {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim() !== "") {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : 0;
  }
  return 0;
}

function numOrNull(value: unknown): number | null {
  if (value === null || value === undefined) return null;
  const parsed = num(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function str(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function strOrNull(value: unknown): string | null {
  return typeof value === "string" ? value : null;
}

type Row = Record<string, unknown>;

function firstRow(data: unknown): Row | null {
  if (Array.isArray(data)) {
    return (data[0] as Row | undefined) ?? null;
  }
  if (data && typeof data === "object") {
    return data as Row;
  }
  return null;
}

function rows(data: unknown): Row[] {
  return Array.isArray(data) ? (data as Row[]) : [];
}

function toSummary(month: string, row: Row | null): FinanceSummary {
  return {
    month,
    billedToClientsCents: num(row?.billed_to_clients_cents),
    paidToCarriersCents: num(row?.paid_to_carriers_cents),
    pendingReceivableCents: num(row?.pending_receivable_cents),
    pendingPayableCents: num(row?.pending_payable_cents),
    expensesCents: num(row?.expenses_cents),
    uafirCents: num(row?.uafir_cents),
  };
}

type RpcClient = {
  rpc: (
    fn: string,
    args: Record<string, unknown>,
  ) => PromiseLike<{ data: unknown; error: { message: string } | null }>;
};

async function callRpc(
  fn: string,
  args: Record<string, unknown>,
): Promise<unknown> {
  const supabase = await createClient();
  const { data, error } = await (supabase as unknown as RpcClient).rpc(
    fn,
    args,
  );
  if (error) {
    throw new Error(`${fn} failed: ${error.message}`);
  }
  return data;
}

/** KPI summary for a month: billed, paid, pending and UAFIR. */
export async function getFinanceSummary(month: string): Promise<FinanceSummary> {
  await requireLogisticsOwner();
  const normalized = normalizeMonth(month);
  const data = await callRpc("logistics_finance_summary", {
    p_month: normalized,
  });
  return toSummary(normalized, firstRow(data));
}

/** Cash-flow series between two dates (from inclusive, to exclusive). */
export async function getCashFlow(
  from: string,
  to: string,
): Promise<CashFlowPoint[]> {
  await requireLogisticsOwner();
  const data = await callRpc("logistics_cash_flow", {
    p_from: assertDate(from),
    p_to: assertDate(to),
  });
  return rows(data).map((row) => {
    const inflowCents = num(row.inflow_cents);
    const outflowCents = num(row.outflow_cents);
    return {
      period: str(row.period),
      inflowCents,
      outflowCents,
      netCents:
        row.net_cents === undefined
          ? inflowCents - outflowCents
          : num(row.net_cents),
    };
  });
}

/** Per-trip margins between two dates (from inclusive, to exclusive). */
export async function getTripMargins(
  from: string,
  to: string,
): Promise<TripMargin[]> {
  await requireLogisticsOwner();
  const data = await callRpc("logistics_trip_margins", {
    p_from: assertDate(from),
    p_to: assertDate(to),
  });
  return rows(data).map((row) => {
    const revenueCents = num(row.revenue_cents);
    const costCents = num(row.cost_cents);
    const marginCents =
      row.margin_cents === undefined
        ? revenueCents - costCents
        : num(row.margin_cents);
    return {
      tripId: str(row.trip_id),
      label: strOrNull(row.label),
      tripDate: strOrNull(row.trip_date),
      revenueCents,
      costCents,
      marginCents,
      marginPct:
        row.margin_pct !== undefined
          ? numOrNull(row.margin_pct)
          : revenueCents > 0
            ? Math.round((marginCents / revenueCents) * 10000) / 100
            : null,
    };
  });
}

/**
 * Pending receivable (clients owe us) and payable (we owe carriers),
 * taken from the same ledger-backed summary so both always agree.
 */
export async function getPendingPayments(
  month: string,
): Promise<PendingPayments> {
  await requireLogisticsOwner();
  const normalized = normalizeMonth(month);
  const data = await callRpc("logistics_finance_summary", {
    p_month: normalized,
  });
  const summary = toSummary(normalized, firstRow(data));
  return {
    receivableCents: summary.pendingReceivableCents,
    payableCents: summary.pendingPayableCents,
  };
}

/** Expenses for a month, newest first. */
export async function listExpenses(month: string): Promise<LogisticsExpense[]> {
  await requireLogisticsOwner();
  const { from, to } = monthRange(month);
  const supabase = await createClient();
  const { data, error } = await (
    supabase as unknown as {
      from: (table: string) => {
        select: (columns: string) => {
          gte: (
            column: string,
            value: string,
          ) => {
            lt: (
              column: string,
              value: string,
            ) => {
              order: (
                column: string,
                options: { ascending: boolean },
              ) => PromiseLike<{
                data: unknown;
                error: { message: string } | null;
              }>;
            };
          };
        };
      };
    }
  )
    .from("logistics_expenses")
    .select("id, category, amount_cents, date, trip_id, notes")
    .gte("date", from)
    .lt("date", to)
    .order("date", { ascending: false });

  if (error) {
    throw new Error(`listExpenses failed: ${error.message}`);
  }
  return rows(data).map((row) => ({
    id: str(row.id),
    category: str(row.category),
    amountCents: num(row.amount_cents),
    date: str(row.date),
    tripId: strOrNull(row.trip_id),
    notes: strOrNull(row.notes),
  }));
}

/** Budgets for a month. */
export async function listBudgets(month: string): Promise<LogisticsBudget[]> {
  await requireLogisticsOwner();
  const normalized = normalizeMonth(month);
  const supabase = await createClient();
  const { data, error } = await (
    supabase as unknown as {
      from: (table: string) => {
        select: (columns: string) => {
          eq: (
            column: string,
            value: string,
          ) => {
            order: (
              column: string,
              options: { ascending: boolean },
            ) => PromiseLike<{
              data: unknown;
              error: { message: string } | null;
            }>;
          };
        };
      };
    }
  )
    .from("logistics_budgets")
    .select("id, month, category, amount_cents")
    .eq("month", normalized)
    .order("category", { ascending: true });

  if (error) {
    throw new Error(`listBudgets failed: ${error.message}`);
  }
  return rows(data).map((row) => ({
    id: str(row.id),
    month: str(row.month),
    category: str(row.category),
    amountCents: num(row.amount_cents),
  }));
}