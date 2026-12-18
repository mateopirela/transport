'use server'

import { revalidatePath } from 'next/cache'

import { requireLogisticsPermission } from '@/lib/logistics/context'
import { createClient } from '@/lib/supabase/server'

/**
 * Finance queries and server actions for the Logística control center.
 *
 * Every entry point re-checks the `finance` permission; RLS and the RPCs
 * enforce it again in the database. Confidential margin data never leaves
 * this module unless the caller holds that permission.
 */

export type FinanceFilters = {
  /** Month in `YYYY-MM` format. Takes precedence over `year`. */
  month?: string | null
  /** Four-digit year. Used when `month` is not set. */
  year?: number | null
  clientId?: string | null
  expenseType?: string | null
}

export type FinanceActionResult =
  | { ok: true; id?: string }
  | { ok: false; error: 'invalid_input' | 'rpc_failed'; message?: string }

export type FinanceQueryResult<T> =
  | { ok: true; data: T }
  | { ok: false; error: 'invalid_input' | 'rpc_failed'; message?: string }

export type FinanceSummaryRow = Record<string, unknown> & { month: string }
export type BudgetVsActualRow = Record<string, unknown> & { month: string }
export type TripProfitabilityRow = Record<string, unknown>

export type ExpenseInput = {
  expenseType: string
  amount: number
  month: string
  /** `accrued` = devengado, `paid` = pagado (base de caja). */
  status: 'accrued' | 'paid'
  description?: string | null
  paidAt?: string | null
}

export type RecurringCostInput = {
  expenseType: string
  amount: number
  startMonth: string
  endMonth?: string | null
  description?: string | null
}

export type BudgetLineInput = {
  expenseType: string
  amount: number
}

export type BudgetInput = {
  /** Present when editing an existing budget. */
  budgetId?: string | null
  month: string
  lines: BudgetLineInput[]
}

type RpcResponse = { data: unknown; error: { message: string } | null }
type LooseRpcClient = {
  rpc: (fn: string, args?: Record<string, unknown>) => PromiseLike<RpcResponse>
}

const MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/
const MAX_AMOUNT = 1_000_000_000

function isValidMonth(value: unknown): value is string {
  return typeof value === 'string' && MONTH_RE.test(value)
}

function monthToDate(month: string): string {
  return `${month}-01`
}

function isValidAmount(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 && value < MAX_AMOUNT
}

function roundMoney(value: number): number {
  return Math.round(value * 100) / 100
}

function cleanText(value: string | null | undefined, max: number): string | null {
  if (typeof value !== 'string') return null
  const trimmed = value.trim()
  return trimmed.length === 0 ? null : trimmed.slice(0, max)
}

function isValidExpenseType(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0 && value.trim().length <= 60
}

async function getClient(): Promise<LooseRpcClient> {
  const supabase = await createClient()
  return supabase as unknown as LooseRpcClient
}

/** Resolves the filters to the list of months (as `YYYY-MM-01`) to query. */
function resolveMonths(filters: FinanceFilters): string[] | null {
  if (filters.month) {
    return isValidMonth(filters.month) ? [monthToDate(filters.month)] : null
  }
  if (filters.year != null) {
    const year = filters.year
    if (!Number.isInteger(year) || year < 2000 || year > 2100) return null
    return Array.from({ length: 12 }, (_, i) => `${year}-${String(i + 1).padStart(2, '0')}-01`)
  }
  const now = new Date()
  const current = `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, '0')}-01`
  return [current]
}

function validateOptionalFilters(filters: FinanceFilters): boolean {
  if (filters.clientId && !UUID_RE.test(filters.clientId)) return false
  if (filters.expenseType && !isValidExpenseType(filters.expenseType)) return false
  return true
}

async function queryByMonths<T extends { month: string }>(
  fn: string,
  filters: FinanceFilters,
): Promise<FinanceQueryResult<T[]>> {
  await requireLogisticsPermission('finance')

  const months = resolveMonths(filters)
  if (!months || !validateOptionalFilters(filters)) {
    return { ok: false, error: 'invalid_input' }
  }

  const client = await getClient()
  const responses = await Promise.all(
    months.map((month) =>
      client.rpc(fn, {
        p_month: month,
        p_client_id: filters.clientId ?? null,
        p_expense_type: filters.expenseType?.trim() || null,
      }),
    ),
  )

  const rows: T[] = []
  for (let i = 0; i < responses.length; i += 1) {
    const response = responses[i]!
    if (response.error) {
      return { ok: false, error: 'rpc_failed', message: response.error.message }
    }
    const payload = response.data
    if (Array.isArray(payload)) {
      for (const item of payload) rows.push(item as T)
    } else if (payload && typeof payload === 'object') {
      rows.push({ month: months[i]!, ...(payload as object) } as T)
    }
  }
  return { ok: true, data: rows }
}

/** Monthly financial summary (ingresos, costos, UAFIR, CxC, CxP, flujo, vencidos). */
export async function getFinanceSummary(
  filters: FinanceFilters = {},
): Promise<FinanceQueryResult<FinanceSummaryRow[]>> {
  return queryByMonths<FinanceSummaryRow>('logistics_finance_summary', filters)
}

/** Presupuesto vs Real por mes y tipo de gasto. */
export async function getBudgetVsActual(
  filters: FinanceFilters = {},
): Promise<FinanceQueryResult<BudgetVsActualRow[]>> {
  return queryByMonths<BudgetVsActualRow>('logistics_budget_vs_actual', filters)
}

/**
 * Rentabilidad por viaje. Reads the per-trip gross margin rows included in
 * the monthly summary so the accrual basis stays consistent with the panel.
 */
export async function getTripProfitability(
  filters: FinanceFilters = {},
): Promise<FinanceQueryResult<TripProfitabilityRow[]>> {
  const summary = await getFinanceSummary(filters)
  if (!summary.ok) return summary

  const trips: TripProfitabilityRow[] = []
  for (const row of summary.data) {
    const perTrip = (row as Record<string, unknown>).trips
    if (Array.isArray(perTrip)) {
      for (const trip of perTrip) {
        if (trip && typeof trip === 'object') {
          trips.push({ month: row.month, ...(trip as Record<string, unknown>) })
        }
      }
    }
  }
  return { ok: true, data: trips }
}

async function runAction(fn: string, args: Record<string, unknown>): Promise<FinanceActionResult> {
  const client = await getClient()
  const { data, error } = await client.rpc(fn, args)
  if (error) {
    return { ok: false, error: 'rpc_failed', message: error.message }
  }
  revalidatePath('/logistica/finanzas')
  return { ok: true, id: typeof data === 'string' ? data : undefined }
}

/** Registers an expense (devengado or pagado). */
export async function addExpense(input: ExpenseInput): Promise<FinanceActionResult> {
  await requireLogisticsPermission('finance')

  if (
    !isValidExpenseType(input.expenseType) ||
    !isValidAmount(input.amount) ||
    !isValidMonth(input.month) ||
    (input.status !== 'accrued' && input.status !== 'paid') ||
    (input.paidAt != null && input.paidAt !== '' && !DATE_RE.test(input.paidAt))
  ) {
    return { ok: false, error: 'invalid_input' }
  }

  return runAction('add_logistics_expense', {
    p_expense_type: input.expenseType.trim(),
    p_amount: roundMoney(input.amount),
    p_month: monthToDate(input.month),
    p_status: input.status,
    p_description: cleanText(input.description, 500),
    p_paid_at: input.status === 'paid' ? input.paidAt || null : null,
  })
}

/** Registers a recurring fixed cost. */
export async function addRecurringCost(input: RecurringCostInput): Promise<FinanceActionResult> {
  await requireLogisticsPermission('finance')

  if (
    !isValidExpenseType(input.expenseType) ||
    !isValidAmount(input.amount) ||
    !isValidMonth(input.startMonth) ||
    (input.endMonth != null && input.endMonth !== '' && !isValidMonth(input.endMonth))
  ) {
    return { ok: false, error: 'invalid_input' }
  }
  if (input.endMonth && input.endMonth < input.startMonth) {
    return { ok: false, error: 'invalid_input' }
  }

  return runAction('add_logistics_recurring_cost', {
    p_expense_type: input.expenseType.trim(),
    p_amount: roundMoney(input.amount),
    p_start_month: monthToDate(input.startMonth),
    p_end_month: input.endMonth ? monthToDate(input.endMonth) : null,
    p_description: cleanText(input.description, 500),
  })
}

/** Creates or edits the monthly budget with one line per expense type. */
export async function saveBudget(input: BudgetInput): Promise<FinanceActionResult> {
  await requireLogisticsPermission('finance')

  if (!isValidMonth(input.month)) return { ok: false, error: 'invalid_input' }
  if (input.budgetId && !UUID_RE.test(input.budgetId)) {
    return { ok: false, error: 'invalid_input' }
  }
  if (!Array.isArray(input.lines) || input.lines.length === 0 || input.lines.length > 100) {
    return { ok: false, error: 'invalid_input' }
  }

  const seen = new Set<string>()
  const lines: { expense_type: string; amount: number }[] = []
  for (const line of input.lines) {
    if (!isValidExpenseType(line.expenseType)) return { ok: false, error: 'invalid_input' }
    if (typeof line.amount !== 'number' || !Number.isFinite(line.amount)) {
      return { ok: false, error: 'invalid_input' }
    }
    if (line.amount < 0 || line.amount >= MAX_AMOUNT) {
      return { ok: false, error: 'invalid_input' }
    }
    const type = line.expenseType.trim()
    if (seen.has(type)) return { ok: false, error: 'invalid_input' }
    seen.add(type)
    lines.push({ expense_type: type, amount: roundMoney(line.amount) })
  }

  return runAction('upsert_logistics_budget', {
    p_budget_id: input.budgetId ?? null,
    p_month: monthToDate(input.month),
    p_lines: lines,
  })
}