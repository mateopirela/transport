import { createClient } from "@/lib/supabase/server";

export interface BudgetRow {
  id: string;
  period: string;
  category: string;
  amount: number;
  created_by: string | null;
}

export interface BudgetExecutionRow {
  period: string;
  category: string;
  actual_amount: number;
}

export interface BudgetLine {
  period: string;
  category: string;
  budget: number;
  actual: number;
  /** actual - budget. Positive means the budget was exceeded. */
  deviation: number;
  /** actual / budget as a percentage, or null when the budget is 0. */
  executionPct: number | null;
}

export interface BudgetFilters {
  /** First day of the period (YYYY-MM-DD), inclusive. */
  from?: string;
  /** First day of the period (YYYY-MM-DD), inclusive. */
  to?: string;
  category?: string;
}

interface QueryResult<T> {
  data: T[] | null;
  error: { message: string } | null;
}

interface BudgetQuery extends PromiseLike<QueryResult<BudgetRow>> {
  select(columns: string): BudgetQuery;
  eq(column: string, value: string): BudgetQuery;
  gte(column: string, value: string): BudgetQuery;
  lte(column: string, value: string): BudgetQuery;
  order(column: string, options?: { ascending: boolean }): BudgetQuery;
}

interface LooseClient {
  from(table: string): BudgetQuery;
  rpc(
    fn: string,
    args: Record<string, string | null>,
  ): PromiseLike<QueryResult<BudgetExecutionRow>>;
}

function roundCents(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

function toNumber(value: unknown): number {
  const n = typeof value === "number" ? value : Number(value);
  return Number.isFinite(n) ? n : 0;
}

function lineKey(period: string, category: string): string {
  return `${period}|${category}`;
}

/**
 * Pure helper: merges budgets with actual amounts per period and category.
 * Categories with actuals but no budget are included with budget 0.
 */
export function buildBudgetLines(
  budgets: readonly BudgetRow[],
  actuals: readonly BudgetExecutionRow[],
): BudgetLine[] {
  const map = new Map<string, { period: string; category: string; budget: number; actual: number }>();

  for (const b of budgets) {
    const key = lineKey(b.period, b.category);
    const current = map.get(key) ?? {
      period: b.period,
      category: b.category,
      budget: 0,
      actual: 0,
    };
    current.budget = roundCents(current.budget + toNumber(b.amount));
    map.set(key, current);
  }

  for (const a of actuals) {
    const key = lineKey(a.period, a.category);
    const current = map.get(key) ?? {
      period: a.period,
      category: a.category,
      budget: 0,
      actual: 0,
    };
    current.actual = roundCents(current.actual + toNumber(a.actual_amount));
    map.set(key, current);
  }

  return [...map.values()]
    .map((line) => ({
      ...line,
      deviation: roundCents(line.actual - line.budget),
      executionPct:
        line.budget > 0 ? roundCents((line.actual / line.budget) * 100) : null,
    }))
    .sort((a, b) =>
      a.period === b.period
        ? a.category.localeCompare(b.category)
        : a.period.localeCompare(b.period),
    );
}

/** Lists budgets by period and category. RLS restricts access to finance permission holders. */
export async function listBudgets(
  filters: BudgetFilters = {},
): Promise<BudgetRow[]> {
  const supabase = (await createClient()) as unknown as LooseClient;

  let query = supabase
    .from("finance_budgets")
    .select("id, period, category, amount, created_by")
    .order("period", { ascending: false });

  if (filters.from) query = query.gte("period", filters.from);
  if (filters.to) query = query.lte("period", filters.to);
  if (filters.category) query = query.eq("category", filters.category);

  const { data, error } = await query;
  if (error) throw new Error(error.message);

  return (data ?? []).map((row) => ({
    ...row,
    amount: toNumber(row.amount),
  }));
}

/** Real execution (actual amounts) per period and category from the summary RPC. */
export async function getBudgetExecution(
  filters: BudgetFilters = {},
): Promise<BudgetExecutionRow[]> {
  const supabase = (await createClient()) as unknown as LooseClient;

  const { data, error } = await supabase.rpc("finance_budget_execution", {
    p_from: filters.from ?? null,
    p_to: filters.to ?? null,
  });
  if (error) throw new Error(error.message);

  return (data ?? [])
    .filter((row) => !filters.category || row.category === filters.category)
    .map((row) => ({
      ...row,
      actual_amount: toNumber(row.actual_amount),
    }));
}

/** Budgets together with their real execution and deviation. */
export async function getBudgetVsActual(
  filters: BudgetFilters = {},
): Promise<BudgetLine[]> {
  const [budgets, actuals] = await Promise.all([
    listBudgets(filters),
    getBudgetExecution(filters),
  ]);
  return buildBudgetLines(budgets, actuals);
}