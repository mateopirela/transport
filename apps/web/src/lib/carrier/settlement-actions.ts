'use server'

import { revalidatePath } from 'next/cache'

import {
  isExpenseCategory,
  isValidCents,
  type ExpenseCategory,
} from '@transport/shared'
import { settlements as copy } from '@transport/shared/copy'

import { createClient } from '@/lib/supabase/server'

export type SettlementActionResult<T = undefined> =
  | { ok: true; data?: T }
  | { ok: false; error: string }

export type ExpenseInput = {
  expenseId?: string | null
  tripId: string
  category: string
  amountCents: number
  note?: string | null
}

export type SettlementLineInput = {
  kind: string
  label: string
  amountCents: number
}

export type SettlementDraftInput = {
  tripId: string
  incomeCents: number
  lines: SettlementLineInput[]
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const MAX_NOTE_LENGTH = 500
const MAX_LABEL_LENGTH = 120
const LINE_KINDS = ['trip_pay', 'per_diem', 'deduction', 'other'] as const

function isUuid(value: unknown): value is string {
  return typeof value === 'string' && UUID_RE.test(value)
}

function fail(error: string): { ok: false; error: string } {
  return { ok: false, error }
}

type RpcError = { code?: string; message?: string } | null

function mapRpcError(error: NonNullable<RpcError>): string {
  const message = (error.message ?? '').toLowerCase()

  if (error.code === '42501' || message.includes('forbidden') || message.includes('not authorized')) {
    return copy.errors.forbidden
  }
  if (error.code === 'P0002' || message.includes('not found')) {
    return copy.errors.notFound
  }
  if (message.includes('invalid transition') || message.includes('invalid_transition')) {
    return copy.errors.invalidTransition
  }
  if (message.includes('not editable') || message.includes('already issued')) {
    return copy.errors.notEditable
  }
  if (error.code === '22023' || error.code === '23514' || message.includes('invalid')) {
    return copy.errors.invalidAmount
  }
  return copy.errors.generic
}

function revalidateSettlementPaths(tripId?: string) {
  if (tripId) revalidatePath(`/transportista/viajes/${tripId}`)
  revalidatePath('/transportista/cobranza')
}

export async function upsertTripExpenseAction(
  input: ExpenseInput,
): Promise<SettlementActionResult> {
  if (!isUuid(input.tripId)) return fail(copy.errors.notFound)
  if (input.expenseId != null && !isUuid(input.expenseId)) return fail(copy.errors.notFound)
  if (!isExpenseCategory(input.category)) return fail(copy.errors.invalidCategory)
  if (!isValidCents(input.amountCents)) return fail(copy.errors.invalidAmount)

  const note = input.note?.trim() ?? ''
  if (note.length > MAX_NOTE_LENGTH) return fail(copy.errors.noteTooLong)

  const category: ExpenseCategory = input.category

  try {
    const supabase = await createClient()
    const { error } = await supabase.rpc('upsert_trip_expense', {
      p_expense_id: input.expenseId ?? null,
      p_trip_id: input.tripId,
      p_category: category,
      p_amount_cents: input.amountCents,
      p_note: note.length > 0 ? note : null,
    })
    if (error) return fail(mapRpcError(error))
  } catch {
    return fail(copy.errors.generic)
  }

  revalidateSettlementPaths(input.tripId)
  return { ok: true }
}

export async function deleteTripExpenseAction(
  expenseId: string,
  tripId: string,
): Promise<SettlementActionResult> {
  if (!isUuid(expenseId) || !isUuid(tripId)) return fail(copy.errors.notFound)

  try {
    const supabase = await createClient()
    const { error } = await supabase.rpc('delete_trip_expense', {
      p_expense_id: expenseId,
    })
    if (error) return fail(mapRpcError(error))
  } catch {
    return fail(copy.errors.generic)
  }

  revalidateSettlementPaths(tripId)
  return { ok: true }
}

export async function saveTripSettlementDraftAction(
  input: SettlementDraftInput,
): Promise<SettlementActionResult> {
  if (!isUuid(input.tripId)) return fail(copy.errors.notFound)
  if (!isValidCents(input.incomeCents)) return fail(copy.errors.invalidAmount)

  const lines: { kind: string; label: string; amount_cents: number }[] = []
  for (const line of input.lines) {
    const label = line.label.trim()
    if (label.length === 0 || label.length > MAX_LABEL_LENGTH) {
      return fail(copy.errors.invalidLine)
    }
    if (!(LINE_KINDS as readonly string[]).includes(line.kind)) {
      return fail(copy.errors.invalidLine)
    }
    if (!isValidCents(line.amountCents)) return fail(copy.errors.invalidAmount)
    lines.push({ kind: line.kind, label, amount_cents: line.amountCents })
  }

  try {
    const supabase = await createClient()
    const { error } = await supabase.rpc('save_trip_settlement_draft', {
      p_trip_id: input.tripId,
      p_income_cents: input.incomeCents,
      p_lines: lines,
    })
    if (error) return fail(mapRpcError(error))
  } catch {
    return fail(copy.errors.generic)
  }

  revalidateSettlementPaths(input.tripId)
  return { ok: true }
}

export async function issueTripSettlementAction(
  tripId: string,
): Promise<SettlementActionResult> {
  if (!isUuid(tripId)) return fail(copy.errors.notFound)

  try {
    const supabase = await createClient()
    const { error } = await supabase.rpc('issue_trip_settlement', {
      p_trip_id: tripId,
    })
    if (error) return fail(mapRpcError(error))
  } catch {
    return fail(copy.errors.generic)
  }

  revalidateSettlementPaths(tripId)
  return { ok: true }
}

export async function markTripSettlementPaidAction(
  tripId: string,
): Promise<SettlementActionResult> {
  if (!isUuid(tripId)) return fail(copy.errors.notFound)

  try {
    const supabase = await createClient()
    const { error } = await supabase.rpc('mark_trip_settlement_paid', {
      p_trip_id: tripId,
    })
    if (error) return fail(mapRpcError(error))
  } catch {
    return fail(copy.errors.generic)
  }

  revalidateSettlementPaths(tripId)
  return { ok: true }
}