'use server';

import { createHash, randomBytes } from 'node:crypto';
import { headers } from 'next/headers';
import { revalidatePath } from 'next/cache';
import { LOGISTICS_PERMISSIONS, type LogisticsPermission } from '@transport/shared';
import { createClient } from '@/lib/supabase/server';
import { requireLogisticsPermission } from './context';

const TEAM_PATH = '/logistica/equipo';
const DEFAULT_INVITATION_DAYS = 7;
const MAX_INVITATION_DAYS = 30;
const ACTION_LOG_LIMIT = 100;

export type ActionResult<T = null> = { ok: true; data: T } | { ok: false; error: string };

export type LogisticsPermissionMap = Partial<Record<LogisticsPermission, boolean>>;

export type LogisticsLimitsInput = {
  /** Maximum absolute rate change the employee may apply, in MXN. null = no limit. */
  maxRateDelta: number | null;
  /** Minimum gross margin percentage the employee may leave on a quote. null = no limit. */
  minMarginPct: number | null;
};

export type LogisticsEmployee = {
  id: string;
  profile_id: string;
  is_primary: boolean;
  active: boolean;
  permissions: LogisticsPermissionMap;
  max_rate_delta: number | null;
  min_margin_pct: number | null;
  created_at: string;
  profile: { full_name: string | null; email: string | null } | null;
};

export type LogisticsInvitation = {
  id: string;
  email: string;
  full_name: string;
  expires_at: string;
  used_at: string | null;
  revoked_at: string | null;
  created_at: string;
};

export type LogisticsActionLogEntry = {
  id: string;
  actor_id: string | null;
  action: string;
  entity_type: string | null;
  entity_id: string | null;
  detail: Record<string, unknown> | null;
  created_at: string;
  actor: { full_name: string | null } | null;
};

export type InviteEmployeeInput = {
  fullName: string;
  email: string;
  phone: string;
  permissions: LogisticsPermissionMap;
  limits?: LogisticsLimitsInput;
  expiresInDays?: number;
};

export type InviteEmployeeResult = {
  invitationId: string;
  link: string;
  expiresAt: string;
};

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function fail(error: string): { ok: false; error: string } {
  return { ok: false, error };
}

function normalizePermissions(input: LogisticsPermissionMap): Record<string, boolean> {
  const result: Record<string, boolean> = {};
  for (const perm of LOGISTICS_PERMISSIONS) {
    result[perm] = input[perm] === true;
  }
  return result;
}

function validateLimits(limits: LogisticsLimitsInput | undefined): string | null {
  if (!limits) return null;
  const { maxRateDelta, minMarginPct } = limits;
  if (maxRateDelta !== null && (!Number.isFinite(maxRateDelta) || maxRateDelta < 0)) {
    return 'invalid_rate_limit';
  }
  if (
    minMarginPct !== null &&
    (!Number.isFinite(minMarginPct) || minMarginPct < 0 || minMarginPct > 100)
  ) {
    return 'invalid_margin_limit';
  }
  return null;
}

async function resolveOrigin(): Promise<string> {
  const configured = process.env.NEXT_PUBLIC_APP_URL;
  if (configured) return configured.replace(/\/+$/, '');
  const h = await headers();
  const host = h.get('x-forwarded-host') ?? h.get('host');
  if (!host) return 'http://localhost:3000';
  const proto = h.get('x-forwarded-proto') ?? (host.startsWith('localhost') ? 'http' : 'https');
  return `${proto}://${host}`;
}

/** Active (and deactivated) staff of the logistics team. Visible to the primary profile. */
export async function listEmployees(options?: {
  includeInactive?: boolean;
}): Promise<LogisticsEmployee[]> {
  await requireLogisticsPermission('team');
  const supabase = await createClient();
  let query = supabase
    .from('logistics_staff')
    .select(
      'id, profile_id, is_primary, active, permissions, max_rate_delta, min_margin_pct, created_at, profile:profiles(full_name, email)',
    )
    .order('is_primary', { ascending: false })
    .order('created_at', { ascending: true });
  if (!options?.includeInactive) {
    query = query.eq('active', true);
  }
  const { data, error } = await query;
  if (error) throw new Error(error.message);
  return (data ?? []) as unknown as LogisticsEmployee[];
}

/** Invitations that are still redeemable (not used, not revoked, not expired). */
export async function listPendingInvitations(): Promise<LogisticsInvitation[]> {
  await requireLogisticsPermission('team');
  const supabase = await createClient();
  const { data, error } = await supabase
    .from('logistics_invitations')
    .select('id, email, full_name, expires_at, used_at, revoked_at, created_at')
    .is('used_at', null)
    .is('revoked_at', null)
    .gt('expires_at', new Date().toISOString())
    .order('created_at', { ascending: false });
  if (error) throw new Error(error.message);
  return (data ?? []) as unknown as LogisticsInvitation[];
}

/** Audit trail of actions taken by the logistics team, newest first. */
export async function listActionLog(limit = ACTION_LOG_LIMIT): Promise<LogisticsActionLogEntry[]> {
  await requireLogisticsPermission('team');
  const supabase = await createClient();
  const safeLimit = Math.min(Math.max(Math.trunc(limit) || ACTION_LOG_LIMIT, 1), 500);
  const { data, error } = await supabase
    .from('logistics_action_log')
    .select(
      'id, actor_id, action, entity_type, entity_id, detail, created_at, actor:profiles(full_name)',
    )
    .order('created_at', { ascending: false })
    .limit(safeLimit);
  if (error) throw new Error(error.message);
  return (data ?? []) as unknown as LogisticsActionLogEntry[];
}

/**
 * Creates a single-use invitation link with an expiration. Only the SHA-256 hash of the
 * token is stored; the plain token only exists in the returned link.
 */
export async function inviteEmployee(
  input: InviteEmployeeInput,
): Promise<ActionResult<InviteEmployeeResult>> {
  await requireLogisticsPermission('team');

  const fullName = input.fullName.trim();
  const email = input.email.trim().toLowerCase();
  const phone = input.phone.replace(/\D/g, '');

  if (fullName.length < 2) return fail('invalid_name');
  if (!EMAIL_RE.test(email)) return fail('invalid_email');
  if (phone.length !== 10) return fail('invalid_phone');

  const limitsError = validateLimits(input.limits);
  if (limitsError) return fail(limitsError);

  const days = Math.min(
    Math.max(Math.trunc(input.expiresInDays ?? DEFAULT_INVITATION_DAYS) || DEFAULT_INVITATION_DAYS, 1),
    MAX_INVITATION_DAYS,
  );
  const expiresAt = new Date(Date.now() + days * 24 * 60 * 60 * 1000).toISOString();

  const token = randomBytes(32).toString('base64url');
  const tokenHash = createHash('sha256').update(token).digest('hex');

  const supabase = await createClient();
  const { data, error } = await supabase.rpc('invite_logistics_employee', {
    p_full_name: fullName,
    p_email: email,
    p_phone: phone,
    p_token_hash: tokenHash,
    p_expires_at: expiresAt,
    p_permissions: normalizePermissions(input.permissions),
    p_max_rate_delta: input.limits?.maxRateDelta ?? null,
    p_min_margin_pct: input.limits?.minMarginPct ?? null,
  });
  if (error) return fail(error.message);

  const origin = await resolveOrigin();
  revalidatePath(TEAM_PATH);
  return {
    ok: true,
    data: {
      invitationId: String(data),
      link: `${origin}/invitacion/${token}`,
      expiresAt,
    },
  };
}

/** Updates permissions and rate/margin limits of an employee. */
export async function updateEmployeePermissions(
  staffId: string,
  permissions: LogisticsPermissionMap,
  limits?: LogisticsLimitsInput,
): Promise<ActionResult> {
  await requireLogisticsPermission('team');
  if (!staffId) return fail('invalid_employee');

  const limitsError = validateLimits(limits);
  if (limitsError) return fail(limitsError);

  const supabase = await createClient();
  const { error } = await supabase.rpc('set_logistics_permissions', {
    p_staff_id: staffId,
    p_permissions: normalizePermissions(permissions),
    p_max_rate_delta: limits?.maxRateDelta ?? null,
    p_min_margin_pct: limits?.minMarginPct ?? null,
  });
  if (error) return fail(error.message);

  revalidatePath(TEAM_PATH);
  return { ok: true, data: null };
}

/** Deactivates an employee account. The employee immediately loses access. */
export async function deactivateEmployee(staffId: string): Promise<ActionResult> {
  await requireLogisticsPermission('team');
  if (!staffId) return fail('invalid_employee');

  const supabase = await createClient();
  const { error } = await supabase.rpc('deactivate_logistics_employee', {
    p_staff_id: staffId,
  });
  if (error) return fail(error.message);

  revalidatePath(TEAM_PATH);
  return { ok: true, data: null };
}