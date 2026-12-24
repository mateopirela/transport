import type { LogisticsTab } from '@transport/shared';

import { paths } from '../routing';

/** The route of each of the seven tabs of /logistica (L-D1: no other). */
export const LOGISTICS_TAB_PATHS: Record<LogisticsTab, string> = {
  home: paths.logistics,
  loads: paths.logisticsLoads,
  trips: paths.logisticsTrips,
  directory: paths.logisticsDirectory,
  finance: paths.logisticsFinance,
  team: paths.logisticsTeam,
  notifications: paths.logisticsNotifications,
};

/**
 * The tabs that already have their screen. A block of the wave adds its tab
 * here when it lands (L4 Cargas, L8 Directorio, L11 Finanzas); until then the
 * principal sees it as "Próximamente" and an employee does not see it.
 */
export const BUILT_LOGISTICS_TABS: readonly LogisticsTab[] = [
  'home',
  'loads',
  'trips',
  'finance',
  'directory',
  'team',
  'notifications',
];

/**
 * Permission key that gates each tab for an employee. `null` means the tab is
 * available to every member of the logistics team (home and notifications).
 * The principal (owner) always satisfies every key. The database is the source
 * of truth (`has_logistics_permission`); this map only decides what the
 * navigation shows.
 */
export type LogisticsTabPermissionKey =
  | 'loads.view'
  | 'trips.view'
  | 'directory.view'
  | 'finance.view'
  | 'team.view';

export const LOGISTICS_TAB_PERMISSIONS: Record<LogisticsTab, LogisticsTabPermissionKey | null> = {
  home: null,
  loads: 'loads.view',
  trips: 'trips.view',
  directory: 'directory.view',
  finance: 'finance.view',
  team: 'team.view',
  notifications: null,
};

/** Whether the given effective permissions allow opening a tab. */
export function canAccessLogisticsTab(
  tab: LogisticsTab,
  permissions: ReadonlySet<string> | readonly string[],
  isOwner: boolean,
): boolean {
  if (isOwner) return true;
  const key = LOGISTICS_TAB_PERMISSIONS[tab];
  if (key === null) return true;
  return Array.isArray(permissions)
    ? (permissions as readonly string[]).includes(key)
    : (permissions as ReadonlySet<string>).has(key);
}

/** Built tabs filtered by the effective permissions of the current member. */
export function visibleLogisticsTabs(
  permissions: ReadonlySet<string> | readonly string[],
  isOwner: boolean,
  tabs: readonly LogisticsTab[] = BUILT_LOGISTICS_TABS,
): LogisticsTab[] {
  return tabs.filter((tab) => canAccessLogisticsTab(tab, permissions, isOwner));
}
