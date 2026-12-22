// Permissions of the employees of Logística (L1, docs/plan-logistica.md §1.1).
// The principal (JP) gives them one by one; Postgres decides with
// has_logistics_permission(perm) (logistics_permission_keys holds the same
// list: 99_logistics_team checks it). Nothing here authorizes anything: it
// names the keys, groups them by tab and checks what a form sends.

/** The seven tabs of /logistica, and no other (L-D1). */
export const LOGISTICS_TABS = [
  'home',
  'loads',
  'trips',
  'directory',
  'finance',
  'team',
  'notifications',
] as const;
export type LogisticsTab = (typeof LOGISTICS_TABS)[number];

/**
 * Every key the principal may give an employee, with the tab it belongs to.
 * `margin.view` is the proposal of §1.2 (off unless the principal grants it).
 */
export const LOGISTICS_PERMISSION_TABS = {
  'home.view': 'home',
  'loads.view': 'loads',
  'loads.quote': 'loads',
  'loads.edit_rate': 'loads',
  'loads.publish': 'loads',
  'offers.respond': 'loads',
  'loads.cancel': 'loads',
  'loads.assign': 'loads',
  'margin.view': 'loads',
  'trips.view': 'trips',
  'trips.cancel': 'trips',
  'trips.chats': 'trips',
  'trips.coverage': 'trips',
  'directory.view': 'directory',
  'directory.verify': 'directory',
  'directory.invite': 'directory',
  'notifications.view': 'notifications',
} as const satisfies Record<string, LogisticsTab>;

export type LogisticsPermission = keyof typeof LOGISTICS_PERMISSION_TABS;

export const LOGISTICS_PERMISSIONS = Object.keys(LOGISTICS_PERMISSION_TABS) as [
  LogisticsPermission,
  ...LogisticsPermission[],
];

/**
 * What only the principal does and no key delegates: administering the team,
 * inviting employees, Finanzas, authorizing payments and approving a margin
 * below the minimum (§1.1). The Equipo and Finanzas tabs are his.
 */
export const PRINCIPAL_ONLY_TABS = ['finance', 'team'] as const satisfies readonly LogisticsTab[];

export function isLogisticsPermission(value: unknown): value is LogisticsPermission {
  return typeof value === 'string' && Object.hasOwn(LOGISTICS_PERMISSION_TABS, value);
}

/** The keys of one tab, in the order of the list. */
export function permissionsOfTab(tab: LogisticsTab): LogisticsPermission[] {
  return LOGISTICS_PERMISSIONS.filter((perm) => LOGISTICS_PERMISSION_TABS[perm] === tab);
}

/**
 * Whether an employee with these permissions may open a tab. The principal
 * opens all seven; an employee, never Finanzas or Equipo, and each of the
 * others only with a key of that tab (Viajes, with `trips.view`; Notificaciones also shows only the
 * notices of what they can see, L13).
 */
export function canOpenLogisticsTab(
  tab: LogisticsTab,
  who: { principal: boolean; permissions: readonly string[] },
): boolean {
  if (who.principal) return true;
  if ((PRINCIPAL_ONLY_TABS as readonly LogisticsTab[]).includes(tab)) return false;
  // Cancelling and the chat of a trip act on a trip the employee can read (L7):
  // `trips.cancel` or `trips.chats` alone would open a tab whose data they
  // cannot read, so Viajes asks for `trips.view`.
  if (tab === 'trips') return who.permissions.includes('trips.view');
  return who.permissions.some(
    (perm) => isLogisticsPermission(perm) && LOGISTICS_PERMISSION_TABS[perm] === tab,
  );
}

/** The tabs of /logistica one account sees, in the order of the bar. */
export function visibleLogisticsTabs(who: {
  principal: boolean;
  permissions: readonly string[];
}): LogisticsTab[] {
  return LOGISTICS_TABS.filter((tab) => canOpenLogisticsTab(tab, who));
}

/** Keeps the known keys of a list, once each, in the order of the list of keys. */
export function normalizeLogisticsPermissions(perms: readonly string[]): LogisticsPermission[] {
  const held = new Set(perms);
  return LOGISTICS_PERMISSIONS.filter((perm) => held.has(perm));
}

/** One tab of the bar of /logistica as an account sees it. */
export interface LogisticsNavTab {
  tab: LogisticsTab;
  /** Its block is not built yet: it shows "Próximamente", and only to the principal. */
  soon: boolean;
}

/**
 * The tabs the bar of /logistica draws for an account (L2): the ones it may
 * open, in the order of the bar. `built` lists the tabs whose screen exists.
 * The principal sees the others as "soon"; an employee does not see them at
 * all, so no link leads to an empty page. Hiding is a courtesy: the server
 * refuses the route and Postgres decides what the data is.
 */
export function logisticsNavTabs(
  who: { principal: boolean; permissions: readonly string[] },
  built: readonly LogisticsTab[],
): LogisticsNavTab[] {
  return visibleLogisticsTabs(who)
    .map((tab) => ({ tab, soon: !built.includes(tab) }))
    .filter((entry) => who.principal || !entry.soon);
}
