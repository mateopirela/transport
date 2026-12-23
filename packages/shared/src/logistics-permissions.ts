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
  // M1b: seeing Finanzas, recording what was collected and paid, writing the
  // costs, and authorizing a quick pay. The last three need `finance.view`.
  'finance.view': 'finance',
  'finance.record': 'finance',
  'finance.expenses': 'finance',
  'finance.authorize': 'finance',
  'notifications.view': 'notifications',
} as const satisfies Record<string, LogisticsTab>;

export type LogisticsPermission = keyof typeof LOGISTICS_PERMISSION_TABS;

export const LOGISTICS_PERMISSIONS = Object.keys(LOGISTICS_PERMISSION_TABS) as [
  LogisticsPermission,
  ...LogisticsPermission[],
];

/**
 * What only the principal does and no key delegates: administering the team,
 * inviting employees and approving a margin below the minimum (§1.1). The
 * Equipo tab is his.
 */
export const PRINCIPAL_ONLY_TABS = ['team'] as const satisfies readonly LogisticsTab[];

export function isLogisticsPermission(value: unknown): value is LogisticsPermission {
  return typeof value === 'string' && Object.hasOwn(LOGISTICS_PERMISSION_TABS, value);
}

/** The keys of one tab, in the order of the list. */
export function permissionsOfTab(tab: LogisticsTab): LogisticsPermission[] {
  return LOGISTICS_PERMISSIONS.filter((perm) => LOGISTICS_PERMISSION_TABS[perm] === tab);
}

/** The key that opens each tab on its own; the switch of the tab in Equipo gives it (M1b). */
const TAB_VIEW: Partial<Record<LogisticsTab, LogisticsPermission>> = {
  home: 'home.view',
  loads: 'loads.view',
  trips: 'trips.view',
  directory: 'directory.view',
  finance: 'finance.view',
  notifications: 'notifications.view',
};

/** The tabs whose other keys do nothing without the one that opens the tab. */
const NEEDS_VIEW: Partial<Record<LogisticsTab, LogisticsPermission>> = {
  trips: 'trips.view',
  finance: 'finance.view',
};

/**
 * Whether an employee with these permissions may open a tab. The principal
 * opens all seven; an employee, never Equipo, and each of the others only with
 * a key of that tab (Viajes and Finanzas, with their `view`; Notificaciones
 * also shows only the notices of what they can see, L13).
 */
export function canOpenLogisticsTab(
  tab: LogisticsTab,
  who: { principal: boolean; permissions: readonly string[] },
): boolean {
  if (who.principal) return true;
  if ((PRINCIPAL_ONLY_TABS as readonly LogisticsTab[]).includes(tab)) return false;
  // Cancelling and the chat of a trip act on a trip the employee can read (L7):
  // `trips.cancel` or `trips.chats` alone would open a tab whose data they
  // cannot read, so Viajes asks for `trips.view`. The same in Finanzas (M1b).
  const view = NEEDS_VIEW[tab];
  if (view) return who.permissions.includes(view);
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

/**
 * The set after ticking or clearing one key in Equipo (M1b): in Viajes and
 * Finanzas, ticking brings the key that opens the tab, and clearing that one
 * takes the rest of the tab with it.
 */
export function toggleLogisticsPermission(
  perms: readonly string[],
  perm: LogisticsPermission,
  on: boolean,
): LogisticsPermission[] {
  const tab = LOGISTICS_PERMISSION_TABS[perm];
  const view = NEEDS_VIEW[tab];
  if (on) return normalizeLogisticsPermissions([...perms, perm, ...(view ? [view] : [])]);
  if (perm === view) return toggleLogisticsTab(perms, tab, false);
  return normalizeLogisticsPermissions(perms.filter((held) => held !== perm));
}

/**
 * The set after turning a tab on or off for an employee (M1b). There is no
 * list of tabs anywhere: on gives the key that opens it, off takes every key
 * of the tab.
 */
export function toggleLogisticsTab(
  perms: readonly string[],
  tab: LogisticsTab,
  on: boolean,
): LogisticsPermission[] {
  const view = TAB_VIEW[tab];
  if (on) return normalizeLogisticsPermissions(view ? [...perms, view] : perms);
  const ofTab: readonly string[] = permissionsOfTab(tab);
  return normalizeLogisticsPermissions(perms.filter((held) => !ofTab.includes(held)));
}

/** The keys that count: the ones of the tabs the set opens (a key left over in a closed tab does not). */
export function effectiveLogisticsPermissions(perms: readonly string[]): LogisticsPermission[] {
  return normalizeLogisticsPermissions(perms).filter((perm) =>
    canOpenLogisticsTab(LOGISTICS_PERMISSION_TABS[perm], { principal: false, permissions: perms }),
  );
}

export type LogisticsFinancePermission = Extract<LogisticsPermission, `finance.${string}`>;

/**
 * Whether an account may do something in Finanzas (M1b), as
 * logistics_finance_permitted decides it in Postgres: the principal, or an
 * employee with `finance.view` and the key asked for.
 */
export function canInLogisticsFinance(
  who: { principal: boolean; permissions: readonly string[] },
  perm: LogisticsFinancePermission,
): boolean {
  return (
    who.principal || (who.permissions.includes('finance.view') && who.permissions.includes(perm))
  );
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
