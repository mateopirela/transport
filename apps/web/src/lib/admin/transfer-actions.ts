'use server'

import { revalidatePath } from 'next/cache'

import { createClient } from '@/lib/supabase/server'

/**
 * Server actions for platform Admins reviewing company control transfer
 * requests. Every transition goes through an RPC; the database re-checks that
 * the caller is a platform admin, so these checks are a first line of defense
 * and a way to return friendly error codes. UI texts live in
 * `packages/shared/src/copy/client-team.ts`; the forms map the codes below.
 */

export const APPROVE_CONFIRMATION = 'APROBAR'
export const REJECT_CONFIRMATION = 'RECHAZAR'

const MAX_NOTES_LENGTH = 2000
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export type TransferActionErrorCode =
  | 'unauthenticated'
  | 'forbidden'
  | 'invalid_request'
  | 'confirmation_mismatch'
  | 'notes_required'
  | 'notes_too_long'
  | 'not_found'
  | 'invalid_state'
  | 'unknown'

export type TransferActionResult = { ok: true } | { ok: false; code: TransferActionErrorCode }

type TransferRpcName =
  | 'verify_company_control_transfer'
  | 'approve_company_control_transfer'
  | 'reject_company_control_transfer'

function readString(formData: FormData, key: string): string {
  const value = formData.get(key)
  return typeof value === 'string' ? value.trim() : ''
}

function fail(code: TransferActionErrorCode): TransferActionResult {
  return { ok: false, code }
}

function mapRpcError(message: string | undefined): TransferActionErrorCode {
  const text = (message ?? '').toLowerCase()
  if (text.includes('not_authenticated')) return 'unauthenticated'
  if (text.includes('forbidden') || text.includes('not_platform_admin')) return 'forbidden'
  if (text.includes('not_found')) return 'not_found'
  if (text.includes('invalid_state') || text.includes('invalid_transition')) return 'invalid_state'
  if (text.includes('notes_required')) return 'notes_required'
  return 'unknown'
}

async function runTransition(
  rpc: TransferRpcName,
  requestId: string,
  notes: string,
): Promise<TransferActionResult> {
  const supabase = await createClient()

  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) return fail('unauthenticated')

  const { error } = await supabase.rpc(rpc, {
    p_request_id: requestId,
    p_notes: notes.length > 0 ? notes : null,
  })

  if (error) return fail(mapRpcError(error.message))

  revalidatePath('/admin/transferencias')
  return { ok: true }
}

function parseCommon(formData: FormData): { requestId: string; notes: string } | null {
  const requestId = readString(formData, 'requestId')
  if (!UUID_PATTERN.test(requestId)) return null
  return { requestId, notes: readString(formData, 'notes') }
}

/**
 * Marks the documents (identity, power of attorney, corporate records) as
 * verified after a manual comparison. Does not transfer control yet.
 */
export async function verifyControlTransfer(
  _previous: TransferActionResult | null,
  formData: FormData,
): Promise<TransferActionResult> {
  const common = parseCommon(formData)
  if (!common) return fail('invalid_request')
  if (common.notes.length > MAX_NOTES_LENGTH) return fail('notes_too_long')

  return runTransition('verify_company_control_transfer', common.requestId, common.notes)
}

/**
 * Approves a verified transfer. Requires the Admin to type the confirmation
 * word. The RPC keeps the company, documents and trips, assigns the new
 * primary administrator, and invalidates the previous administrator's sessions.
 */
export async function approveControlTransfer(
  _previous: TransferActionResult | null,
  formData: FormData,
): Promise<TransferActionResult> {
  const common = parseCommon(formData)
  if (!common) return fail('invalid_request')
  if (common.notes.length > MAX_NOTES_LENGTH) return fail('notes_too_long')

  const confirmation = readString(formData, 'confirmation')
  if (confirmation !== APPROVE_CONFIRMATION) return fail('confirmation_mismatch')

  return runTransition('approve_company_control_transfer', common.requestId, common.notes)
}

/**
 * Rejects a transfer request. A reason is required for the audit trail and
 * the Admin must type the confirmation word.
 */
export async function rejectControlTransfer(
  _previous: TransferActionResult | null,
  formData: FormData,
): Promise<TransferActionResult> {
  const common = parseCommon(formData)
  if (!common) return fail('invalid_request')
  if (common.notes.length === 0) return fail('notes_required')
  if (common.notes.length > MAX_NOTES_LENGTH) return fail('notes_too_long')

  const confirmation = readString(formData, 'confirmation')
  if (confirmation !== REJECT_CONFIRMATION) return fail('confirmation_mismatch')

  return runTransition('reject_company_control_transfer', common.requestId, common.notes)
}