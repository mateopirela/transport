import 'server-only';

import {
  canInLogisticsFinance,
  canOpenLogisticsTab,
  logisticsNavTabs,
  normalizeLogisticsPermissions,
  type LogisticsNavTab,
  type LogisticsPermission,
  type LogisticsTab,
} from '@transport/shared';
import { notFound, redirect } from 'next/navigation';
import { cache } from 'react';

import { requireAccess } from '../session';
import { createClient } from '../supabase/server';
import type { ViewerDetails } from '../viewer';
import { BUILT_LOGISTICS_TABS, LOGISTICS_TAB_PATHS } from './tabs';

/** What the signed-in account of Logística may open (L1, L2). */
export interface LogisticsAccess {
  /** The principal (JP, role `logistics`): everything, and Equipo alone. */
  principal: boolean;
  /** An employee whose row is active; false for a deactivated one. */
  active: boolean;
  permissions: readonly LogisticsPermission[];
  tabs: readonly LogisticsNavTab[];
}

/**
 * The tabs and permissions of the caller, read as the caller (RLS: an employee
 * reads only their own rows, and only with the second factor). This decides
 * what the bar draws and which routes open; the data itself is Postgres'
 * (is_logistics, has_logistics_permission), never this.
 */
export const getLogisticsAccess = cache(
  async (viewer: Pick<ViewerDetails, 'userId' | 'role'>): Promise<LogisticsAccess> => {
    if (viewer.role === 'logistics') {
      return {
        principal: true,
        active: true,
        permissions: [],
        tabs: logisticsNavTabs({ principal: true, permissions: [] }, BUILT_LOGISTICS_TABS),
      };
    }
    const none: LogisticsAccess = { principal: false, active: false, permissions: [], tabs: [] };
    if (viewer.role !== 'logistics_employee') return none;
    const supabase = await createClient();
    if (!supabase) return none;
    const [staff, held] = await Promise.all([
      supabase.from('logistics_staff').select('active').eq('user_id', viewer.userId).maybeSingle(),
      supabase.from('logistics_permissions').select('perm').eq('user_id', viewer.userId),
    ]);
    const active = staff.data?.active === true;
    // A deactivated employee holds no permission (the RPC deletes them); an
    // inactive flag wins anyway, so a stale row never opens a tab.
    const permissions = active
      ? normalizeLogisticsPermissions((held.data ?? []).map((row) => row.perm))
      : [];
    return {
      principal: false,
      active,
      permissions,
      tabs: logisticsNavTabs({ principal: false, permissions }, BUILT_LOGISTICS_TABS),
    };
  },
);

/**
 * Access check of a screen of /logistica: the account must be Logística's
 * (second factor included) and hold a key of one of `tabs`. Otherwise it goes
 * to the first tab it does have, or the page is not found; the data is still
 * Postgres' either way.
 */
export async function requireLogisticsTab(
  pathname: string,
  tabs: readonly LogisticsTab[],
): Promise<{ viewer: ViewerDetails; access: LogisticsAccess }> {
  const viewer = await requireAccess(pathname);
  const access = await getLogisticsAccess(viewer);
  const allowed =
    access.active &&
    tabs.some((tab) =>
      canOpenLogisticsTab(tab, { principal: access.principal, permissions: access.permissions }),
    );
  if (!allowed) {
    const first = access.tabs[0];
    const target = first ? LOGISTICS_TAB_PATHS[first.tab] : null;
    if (target && target !== pathname) redirect(target);
    notFound();
  }
  return { viewer, access };
}

/** The screen of a tab that has no block yet: only the principal opens it. */
export async function requireSoonTab(pathname: string, tab: LogisticsTab): Promise<ViewerDetails> {
  const { viewer, access } = await requireLogisticsTab(pathname, [tab]);
  if (!access.principal) notFound();
  return viewer;
}

/**
 * Whether the account holds one permission: the principal always, an active
 * employee only with the key. Mirrors has_logistics_permission in Postgres,
 * which is what actually protects the data; this only shapes what is drawn.
 */
export function hasLogisticsPermission(
  access: Pick<LogisticsAccess, 'principal' | 'permissions'> & { active?: boolean },
  permission: LogisticsPermission,
): boolean {
  if (access.active === false) return false;
  return access.principal || access.permissions.includes(permission);
}

/**
 * Function-level guard for server actions and pages: the account must be
 * Logística's (second factor included) and hold at least one of `permissions`
 * (the principal holds all). Otherwise the page is not found; Postgres still
 * rejects the call on its own.
 */
export async function requireLogisticsPermission(
  pathname: string,
  permissions: readonly LogisticsPermission[],
): Promise<{ viewer: ViewerDetails; access: LogisticsAccess }> {
  const viewer = await requireAccess(pathname);
  const access = await getLogisticsAccess(viewer);
  if (!permissions.some((permission) => hasLogisticsPermission(access, permission))) {
    notFound();
  }
  return { viewer, access };
}

/** Whether the account reads the loads: the principal, or an employee with `loads.view` (L4). */
export function canReadLoads(access: Pick<LogisticsAccess, 'principal' | 'permissions'>): boolean {
  return access.principal || access.permissions.includes('loads.view');
}

/** Whether the account reads the Directorio: the principal, or an employee with `directory.view` (L8). */
export function canViewDirectory(
  access: Pick<LogisticsAccess, 'principal' | 'permissions'>,
): boolean {
  return access.principal || access.permissions.includes('directory.view');
}

/** Whether the account reviews documents and companies: the principal, or an employee with `directory.verify` (L9). */
export function canVerifyDirectory(
  access: Pick<LogisticsAccess, 'principal' | 'permissions'>,
): boolean {
  return access.principal || access.permissions.includes('directory.verify');
}

/** Whether the account invites clients and carriers: the principal, or an employee with `directory.invite` (L9). */
export function canInviteToDirectory(
  access: Pick<LogisticsAccess, 'principal' | 'permissions'>,
): boolean {
  return access.principal || access.permissions.includes('directory.invite');
}

/** What the account may do in Finanzas (M1b); Postgres asks the same in every function. */
export function financeAccess(access: Pick<LogisticsAccess, 'principal' | 'permissions'>): {
  view: boolean;
  record: boolean;
  expenses: boolean;
  authorize: boolean;
} {
  return {
    view: canInLogisticsFinance(access, 'finance.view'),
    record: canInLogisticsFinance(access, 'finance.record'),
    expenses: canInLogisticsFinance(access, 'finance.expenses'),
    authorize: canInLogisticsFinance(access, 'finance.authorize'),
  };
}
