'use server'

import { revalidatePath } from 'next/cache'

import { createClient } from '@/lib/supabase/server'

/**
 * Server actions for Logística (owner profile JP and authorised employees):
 * quote the client, publish the load once the quote is accepted, and answer
 * carrier offers (accept / reject / counteroffer).
 *
 * The permission check here is a fast-fail only. The authoritative checks and
 * the state transitions live in the SECURITY DEFINER RPCs
 * (logistics_send_quote, logistics_publish_load, ...), which are the only way
 * to change quote/load state. Error codes are returned instead of text so the
 * UI maps them to copy in packages/shared/src/copy/.
 */

export type QuoteActionErrorCode =
  | 'unauthenticated'
  | 'forbidden'
  | 'invalid_input'
  | 'invalid_amount'
  | 'quote_not_accepted'
  | 'invalid_state'
  | 'not_found'
  | 'unknown'

export type QuoteActionResult = { ok: true } | { ok: false; error: QuoteActionErrorCode }

type RpcError = { message: string; code?: string } | null
type RpcClient = {
  rpc: (fn: string, args: Record<string, unknown>) => Promise<{ data: unknown; error: RpcError }>
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const MAX_CENTS = 100_000_000_00 // MXN 100M, sanity bound
const MAX_NOTE_LENGTH = 1000

function readString(formData: FormData, key: string): string {
  const value = formData.get(key)
  return typeof value === 'string' ? value.trim() : ''
}

function readUuid(formData: FormData, key: string): string | null {
  const value = readString(formData, key)
  return UUID_RE.test(value) ? value : null
}

/** Parses a decimal MXN amount ("1234.50") into integer cents. Returns null if invalid. */
function parseCents(raw: string, { allowEmpty }: { allowEmpty: boolean }): number | null {
  const normalized = raw.replace(/,/g, '').trim()
  if (normalized === '') return allowEmpty ? 0 : null
  if (!/^\d+(\.\d{1,2})?$/.test(normalized)) return null
  const cents = Math.round(Number(normalized) * 100)
  if (!Number.isSafeInteger(cents) || cents > MAX_CENTS) return null
  return cents
}

function mapRpcError(error: NonNullable<RpcError>): QuoteActionErrorCode {
  const message = error.message.toLowerCase()
  if (message.includes('not_authenticated')) return 'unauthenticated'
  if (message.includes('forbidden') || error.code === '42501') return 'forbidden'
  if (message.includes('quote_not_accepted')) return 'quote_not_accepted'
  if (message.includes('invalid_amount')) return 'invalid_amount'
  if (message.includes('invalid_state') || message.includes('invalid_transition')) {
    return 'invalid_state'
  }
  if (message.includes('not_found') || error.code === 'P0002') return 'not_found'
  return 'unknown'
}

type Authorised = { ok: true; client: RpcClient } | { ok: false; error: QuoteActionErrorCode }

async function requireLogistics(): Promise<Authorised> {
  const supabase = await createClient()
  const { data, error } = await supabase.auth.getUser()
  if (error || !data.user) return { ok: false, error: 'unauthenticated' }

  const client = supabase as unknown as RpcClient
  const check = await client.rpc('is_logistics_user', {})
  if (check.error) return { ok: false, error: 'forbidden' }
  if (check.data !== true) return { ok: false, error: 'forbidden' }

  return { ok: true, client }
}

async function runTransition(
  fn: string,
  args: Record<string, unknown>,
  paths: string[],
): Promise<QuoteActionResult> {
  const auth = await requireLogistics()
  if (!auth.ok) return auth

  const { error } = await auth.client.rpc(fn, args)
  if (error) return { ok: false, error: mapRpcError(error) }

  for (const path of paths) revalidatePath(path)
  return { ok: true }
}

function loadPaths(loadId: string): string[] {
  return [`/logistica/cargas/${loadId}`, `/cliente/cargas/${loadId}`]
}

/**
 * Sends a new quote version to the client (or modifies a previous one: the RPC
 * supersedes the earlier version). Amount excludes VAT; tolls are itemised.
 */
export async function sendQuoteAction(formData: FormData): Promise<QuoteActionResult> {
  const loadId = readUuid(formData, 'load_id')
  if (!loadId) return { ok: false, error: 'invalid_input' }

  const amountCents = parseCents(readString(formData, 'amount'), { allowEmpty: false })
  if (amountCents === null || amountCents <= 0) return { ok: false, error: 'invalid_amount' }

  const tollsCents = parseCents(readString(formData, 'tolls'), { allowEmpty: true })
  if (tollsCents === null) return { ok: false, error: 'invalid_amount' }

  const note = readString(formData, 'note')
  if (note.length > MAX_NOTE_LENGTH) return { ok: false, error: 'invalid_input' }

  return runTransition(
    'logistics_send_quote',
    {
      p_load_id: loadId,
      p_amount_cents: amountCents,
      p_tolls_cents: tollsCents,
      p_note: note === '' ? null : note,
    },
    loadPaths(loadId),
  )
}

/** Publishes the load to compatible carriers. Only valid after the client accepted the quote. */
export async function publishLoadAction(formData: FormData): Promise<QuoteActionResult> {
  const loadId = readUuid(formData, 'load_id')
  if (!loadId) return { ok: false, error: 'invalid_input' }

  return runTransition('logistics_publish_load', { p_load_id: loadId }, [
    ...loadPaths(loadId),
    '/transportista/cargas',
  ])
}

/** Accepts a carrier offer (carrier negotiates only with Logística). */
export async function acceptCarrierOfferAction(formData: FormData): Promise<QuoteActionResult> {
  const loadId = readUuid(formData, 'load_id')
  const negotiationId = readUuid(formData, 'negotiation_id')
  if (!loadId || !negotiationId) return { ok: false, error: 'invalid_input' }

  return runTransition('logistics_accept_carrier_offer', { p_negotiation_id: negotiationId }, [
    `/logistica/cargas/${loadId}`,
    '/transportista/cargas',
  ])
}

/** Rejects a carrier offer. */
export async function rejectCarrierOfferAction(formData: FormData): Promise<QuoteActionResult> {
  const loadId = readUuid(formData, 'load_id')
  const negotiationId = readUuid(formData, 'negotiation_id')
  if (!loadId || !negotiationId) return { ok: false, error: 'invalid_input' }

  return runTransition('logistics_reject_carrier_offer', { p_negotiation_id: negotiationId }, [
    `/logistica/cargas/${loadId}`,
    '/transportista/cargas',
  ])
}

/** Answers a carrier offer with a counteroffer from Logística. */
export async function counterCarrierOfferAction(formData: FormData): Promise<QuoteActionResult> {
  const loadId = readUuid(formData, 'load_id')
  const negotiationId = readUuid(formData, 'negotiation_id')
  if (!loadId || !negotiationId) return { ok: false, error: 'invalid_input' }

  const amountCents = parseCents(readString(formData, 'amount'), { allowEmpty: false })
  if (amountCents === null || amountCents <= 0) return { ok: false, error: 'invalid_amount' }

  return runTransition(
    'logistics_counter_carrier_offer',
    { p_negotiation_id: negotiationId, p_amount_cents: amountCents },
    [`/logistica/cargas/${loadId}`, '/transportista/cargas'],
  )
}