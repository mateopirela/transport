import 'server-only';

import { notFound } from 'next/navigation';

import { requireAccess } from '../session';
import { createClient } from '../supabase/server';

export const LOGISTICS_PERMISSIONS = ['loads', 'trips', 'directory', 'finance', 'team'] as const;

export type LogisticsPermission = (typeof LOGISTICS_PERMISSIONS)[number];

/** The active Logística employee: primary flag, effective permissions and rate/margin limits. */
export type LogisticsStaff = {
  profileId: string;
  isPrimary: boolean;
  permissions: Record<LogisticsPermission, boolean>;
  /** Max rate change (percent) the employee may apply on their own; null = no limit set. */
  maxRateChangePct: number | null;
  /** Minimum margin (percent) the employee may leave on a quote; null = no limit set. */
  minMarginPct: number | null;
};

function toNumber(value: unknown): number | null {
  if (value === null || value === undefined) return null;
  const n = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(n) ? n : null;
}

/** Reads the `permissions` jsonb (object of booleans or list of names). The primary profile gets everything. */
function parsePermissions(raw: unknown, isPrimary: boolean): Record<LogisticsPermission, boolean> {
  const result = {} as Record<LogisticsPermission, boolean>;
  for (const perm of LOGISTICS_PERMISSIONS) {
    let granted = false;
    if (Array.isArray(raw)) granted = raw.includes(perm);
    else if (raw && typeof raw === 'object') {
      granted = (raw as Record<string, unknown>)[perm] === true;
    }
    result[perm] = isPrimary || granted;
  }
  // Managing the team is exclusive to the primary profile.
  result.team = isPrimary;
  return result;
}

/** True when the employee holds the permission (the primary profile holds all). */
export function staffHasPermission(staff: LogisticsStaff, perm: LogisticsPermission): boolean {
  return staff.isPrimary ? true : staff.permissions[perm];
}

/**
 * Logística's client for one of its screens (access checked; the data, by RLS and the RPCs).
 * A profile without an active `logistics_staff` row (e.g. deactivated) is kept out.
 */
export async function logisticsContext(pathname: string) {
  const viewer = await requireAccess(pathname);
  const supabase = await createClient();
  if (!supabase) notFound();

  const { data: userData } = await supabase.auth.getUser();
  const userId = userData.user?.id;
  if (!userId) notFound();

  const { data } = await supabase
    .from('logistics_staff')
    .select('*')
    .eq('profile_id', userId)
    .maybeSingle();
  const row = data as Record<string, unknown> | null;
  if (!row || row.active !== true) notFound();

  const isPrimary = row.is_primary === true;
  const staff: LogisticsStaff = {
    profileId: userId,
    isPrimary,
    permissions: parsePermissions(row.permissions, isPrimary),
    maxRateChangePct: toNumber(row.max_rate_change_pct),
    minMarginPct: toNumber(row.min_margin_pct),
  };

  return { supabase, viewer, staff };
}

/** Same context, but 404 unless the active employee holds `perm` (the database enforces it again). */
export async function requireLogisticsPermission(
  perm: LogisticsPermission,
  pathname = '/logistica',
) {
  const ctx = await logisticsContext(pathname);
  if (!staffHasPermission(ctx.staff, perm)) notFound();
  return ctx;
}
