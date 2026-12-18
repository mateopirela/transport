'use server'

import { revalidatePath } from 'next/cache'

import { createClient } from '@/lib/supabase/server'

import { requireLogisticsLead } from './context'

export type TeamActionResult =
  | { ok: true; warning?: string }
  | { ok: false; error: string; code: TeamActionErrorCode }

export type TeamActionErrorCode =
  | 'invalid_input'
  | 'confirmation_required'
  | 'forbidden'
  | 'rpc_failed'

export type PermissionGrant = {
  tab: string
  feature: string
}

const TEAM_PATH = '/logistica/equipo'
const COGNITO_FUNCTION = 'cognito-accounts'

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const KEY_PATTERN = /^[a-z][a-z0-9_.-]{0,63}$/
const MAX_GRANTS = 200

function fail(code: TeamActionErrorCode, error: string): TeamActionResult {
  return { ok: false, code, error }
}

function isUuid(value: unknown): value is string {
  return typeof value === 'string' && UUID_PATTERN.test(value)
}

function normalizeGrants(input: unknown): PermissionGrant[] | null {
  if (!Array.isArray(input) || input.length > MAX_GRANTS) return null
  const seen = new Set<string>()
  const result: PermissionGrant[] = []
  for (const item of input) {
    if (typeof item !== 'object' || item === null) return null
    const { tab, feature } = item as Record<string, unknown>
    if (typeof tab !== 'string' || typeof feature !== 'string') return null
    if (!KEY_PATTERN.test(tab) || !KEY_PATTERN.test(feature)) return null
    const key = `${tab}:${feature}`
    if (seen.has(key)) continue
    seen.add(key)
    result.push({ tab, feature })
  }
  return result
}

function isForbiddenMessage(message: string | undefined): boolean {
  if (!message) return false
  const text = message.toLowerCase()
  return text.includes('forbidden') || text.includes('not allowed') || text.includes('permission')
}

/**
 * Signs the user out of every session (Cognito global sign-out + Supabase),
 * through the Edge Function. Only a lead (JP) can invoke it.
 */
async function revokeSessions(userId: string): Promise<{ ok: boolean }> {
  try {
    const supabase = await createClient()
    const { error } = await supabase.functions.invoke(COGNITO_FUNCTION, {
      body: { operation: 'global_sign_out', userId },
    })
    return { ok: !error }
  } catch {
    return { ok: false }
  }
}

/**
 * Saves the per-tab / per-feature permissions of an employee.
 * Authorization is enforced by the RPC (JP only); the check here is an early guard.
 */
export async function saveStaffPermissions(
  userId: string,
  grants: PermissionGrant[],
): Promise<TeamActionResult> {
  await requireLogisticsLead()

  if (!isUuid(userId)) return fail('invalid_input', 'Empleado no válido.')
  const normalized = normalizeGrants(grants)
  if (!normalized) return fail('invalid_input', 'Los permisos enviados no son válidos.')

  const supabase = await createClient()
  const { error } = await supabase.rpc('set_logistics_permissions', {
    p_user_id: userId,
    p_permissions: normalized,
  })

  if (error) {
    return isForbiddenMessage(error.message)
      ? fail('forbidden', 'No tienes permiso para cambiar permisos.')
      : fail('rpc_failed', 'No se pudieron guardar los permisos.')
  }

  revalidatePath(TEAM_PATH)
  return { ok: true }
}

/**
 * Deactivates an employee: the database state rejects them immediately (RLS),
 * then all of their sessions are closed. Requires explicit confirmation.
 */
export async function deactivateStaff(
  userId: string,
  confirmed: boolean,
): Promise<TeamActionResult> {
  await requireLogisticsLead()

  if (!isUuid(userId)) return fail('invalid_input', 'Empleado no válido.')
  if (confirmed !== true) {
    return fail('confirmation_required', 'Confirma la desactivación para continuar.')
  }

  const supabase = await createClient()
  const { error } = await supabase.rpc('deactivate_logistics_staff', {
    p_user_id: userId,
  })

  if (error) {
    return isForbiddenMessage(error.message)
      ? fail('forbidden', 'No tienes permiso para desactivar empleados.')
      : fail('rpc_failed', 'No se pudo desactivar al empleado.')
  }

  const sessions = await revokeSessions(userId)
  revalidatePath(TEAM_PATH)

  return sessions.ok
    ? { ok: true }
    : {
        ok: true,
        warning:
          'El empleado quedó desactivado, pero no se pudieron cerrar sus sesiones. Intenta cerrarlas de nuevo.',
      }
}

/** Reactivates a previously deactivated employee (permissions start empty). */
export async function reactivateStaff(userId: string, confirmed: boolean): Promise<TeamActionResult> {
  await requireLogisticsLead()

  if (!isUuid(userId)) return fail('invalid_input', 'Empleado no válido.')
  if (confirmed !== true) {
    return fail('confirmation_required', 'Confirma la reactivación para continuar.')
  }

  const supabase = await createClient()
  const { error } = await supabase.rpc('reactivate_logistics_staff', {
    p_user_id: userId,
  })

  if (error) {
    return isForbiddenMessage(error.message)
      ? fail('forbidden', 'No tienes permiso para reactivar empleados.')
      : fail('rpc_failed', 'No se pudo reactivar al empleado.')
  }

  revalidatePath(TEAM_PATH)
  return { ok: true }
}

/** Closes every active session of an employee without deactivating the account. */
export async function closeStaffSessions(
  userId: string,
  confirmed: boolean,
): Promise<TeamActionResult> {
  await requireLogisticsLead()

  if (!isUuid(userId)) return fail('invalid_input', 'Empleado no válido.')
  if (confirmed !== true) {
    return fail('confirmation_required', 'Confirma el cierre de sesiones para continuar.')
  }

  const sessions = await revokeSessions(userId)
  if (!sessions.ok) {
    return fail('rpc_failed', 'No se pudieron cerrar las sesiones del empleado.')
  }

  revalidatePath(TEAM_PATH)
  return { ok: true }
}