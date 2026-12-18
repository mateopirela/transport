import 'server-only';

import { canUse, type LogisticsFeature } from '@transport/shared';
import { notFound } from 'next/navigation';

import { requireAccess } from '../session';
import { createClient } from '../supabase/server';

/** Effective Logística access of the signed-in user (computed from the DB, enforced again by RLS/RPCs). */
export interface LogisticsAccess {
  /** Jefe de Patio / lead (JP): the only one who sees finance and team, authorizes payments, sets margins. */
  isLead: boolean;
  /** False when the account was deactivated; an inactive user gets nothing. */
  active: boolean;
  /** Features granted to an employee (empty for an inactive user; the lead has all by role). */
  features: LogisticsFeature[];
}

/** Logística's client for one of its screens (access checked; the data, by RLS and the RPCs). */
export async function logisticsContext(pathname: string) {
  const viewer = await requireAccess(pathname);
  const supabase = await createClient();
  if (!supabase) notFound();

  const { data: userData } = await supabase.auth.getUser();
  const userId = userData.user?.id;

  const [leadResult, profileResult, permissionsResult] = await Promise.all([
    supabase.rpc('is_logistics_lead'),
    userId
      ? supabase.from('profiles').select('is_active').eq('id', userId).maybeSingle()
      : Promise.resolve({ data: null }),
    userId
      ? supabase.from('logistics_staff_permissions').select('feature').eq('user_id', userId)
      : Promise.resolve({ data: null }),
  ]);

  const profile = profileResult.data as { is_active?: boolean | null } | null;
  const active = profile?.is_active !== false && userId !== undefined;
  // The DB helpers already return false for inactive users; this is a second, explicit guard.
  const isLead = active && leadResult.data === true;
  const rows = (permissionsResult.data ?? []) as { feature: string }[];
  const features = active ? rows.map((row) => row.feature as LogisticsFeature) : [];

  const access: LogisticsAccess = { isLead, active, features };
  return { supabase, viewer, access };
}

/** Whether the effective access allows a feature (lead: all; employee: only what was granted). */
export function hasLogisticsFeature(access: LogisticsAccess, feature: LogisticsFeature): boolean {
  if (!access.active) return false;
  if (access.isLead) return true;
  return canUse(access.features, feature);
}

/**
 * Guard for pages and server actions: 404 when the user is inactive or lacks the feature.
 * The RPCs and RLS re-check the permission; this only avoids rendering or calling what is denied.
 */
export async function requireLogisticsFeature(
  feature: LogisticsFeature,
  pathname = '/logistica',
) {
  const context = await logisticsContext(pathname);
  if (!hasLogisticsFeature(context.access, feature)) notFound();
  return context;
}
