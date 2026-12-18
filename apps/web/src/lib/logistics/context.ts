import 'server-only';

import { notFound, redirect } from 'next/navigation';

import {
  canAccess,
  LOGISTICS_PERMISSION_KEYS,
  type LogisticsPermissionKey,
} from '@transport/shared';

import { requireAccess } from '../session';
import { createClient } from '../supabase/server';

const KNOWN_KEYS: readonly string[] = LOGISTICS_PERMISSION_KEYS;

/**
 * Logística's client for one of its screens (access checked; the data, by RLS and the RPCs).
 *
 * Also loads the member's effective permissions: the owner (main profile) is derived by the
 * `is_logistics_owner()` RPC and has everything; other members only have their stored grants.
 * Fails closed: if either lookup errors, the member gets no permissions and is not the owner.
 */
export async function logisticsContext(pathname: string) {
  const viewer = await requireAccess(pathname);
  const supabase = await createClient();
  if (!supabase) notFound();

  const [ownerRes, grantsRes] = await Promise.all([
    supabase.rpc('is_logistics_owner'),
    // RLS limits the rows to the caller's own grants.
    supabase.from('logistics_member_permissions').select('permission'),
  ]);

  const isOwner = !ownerRes.error && ownerRes.data === true;
  const permissions: LogisticsPermissionKey[] = grantsRes.error
    ? []
    : (grantsRes.data ?? [])
        .map((row) => String(row.permission))
        .filter((key): key is LogisticsPermissionKey => KNOWN_KEYS.includes(key));

  return {
    supabase,
    viewer,
    isOwner,
    permissions,
    /** Whether the member can use `key` (the owner-only rules are applied by `canAccess`). */
    can: (key: LogisticsPermissionKey) => canAccess(permissions, key, isOwner),
  };
}

export type LogisticsContext = Awaited<ReturnType<typeof logisticsContext>>;

/**
 * Guard for a screen, action or query that needs a permission. Owner-only keys (finanzas,
 * equipo) answer 404 so they are not discoverable; any other missing grant goes back to the
 * Logística dashboard.
 */
export async function requireLogisticsPermission(
  pathname: string,
  key: LogisticsPermissionKey,
): Promise<LogisticsContext> {
  const ctx = await logisticsContext(pathname);
  if (ctx.can(key)) return ctx;
  // Owner-only keys can never be granted, so no non-owner can ever pass them.
  if (!canAccess([key], key, false)) notFound();
  redirect('/logistica');
}

/** Guard for owner-only areas (Finanzas, Equipo): anyone else gets a 404. */
export async function requireLogisticsOwner(pathname: string): Promise<LogisticsContext> {
  const ctx = await logisticsContext(pathname);
  if (!ctx.isOwner) notFound();
  return ctx;
}
