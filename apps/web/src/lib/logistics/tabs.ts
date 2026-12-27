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
