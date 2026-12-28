// Permissions of the employees of a client company (N8, N-D8). The company's
// main administrator gives them one by one; Postgres decides with
// client_allows(perm) and auth_client_company_id(perms)
// (client_permission_keys holds the same list: 132_client_team checks it).
// Nothing here authorizes anything: it names the keys, groups them and says
// what a screen shows.

/** The groups of the form, in the order of the bar of /cliente. */
export const CLIENT_PERMISSION_GROUPS = ['loads', 'trips', 'payments', 'company'] as const;
export type ClientPermissionGroup = (typeof CLIENT_PERMISSION_GROUPS)[number];

interface PermissionSpec {
  group: ClientPermissionGroup;
  /** The permission this one needs; the RPCs add it on their own. */
  requires?: string;
}

const SPECS = {
  'loads.view': { group: 'loads' },
  'loads.send': { group: 'loads', requires: 'loads.view' },
  'quotes.respond': { group: 'loads', requires: 'loads.view' },
  'trips.view': { group: 'trips' },
  'trips.manage': { group: 'trips', requires: 'trips.view' },
  'payments.view': { group: 'payments' },
  'company.manage': { group: 'company' },
  'team.manage': { group: 'company' },
} as const satisfies Record<string, PermissionSpec>;

export type ClientPermission = keyof typeof SPECS;

export const CLIENT_PERMISSIONS = Object.keys(SPECS) as [ClientPermission, ...ClientPermission[]];

/** What an account of a client may do: its main administrator, everything. */
export interface ClientAccess {
  principal: boolean;
  /** False once deactivated: the account opens nothing. */
  active: boolean;
  permissions: readonly ClientPermission[];
}

export function clientPermissionsOfGroup(group: ClientPermissionGroup): ClientPermission[] {
  return CLIENT_PERMISSIONS.filter((perm) => SPECS[perm].group === group);
}

/** The permission `perm` needs, or null. */
export function requiredClientPermission(perm: ClientPermission): ClientPermission | null {
  const spec: PermissionSpec = SPECS[perm];
  return (spec.requires as ClientPermission | undefined) ?? null;
}

/** The known keys of a list, once each, in order, with the ones they need (client_permission_set). */
export function normalizeClientPermissions(perms: readonly string[]): ClientPermission[] {
  const held = new Set<string>(perms);
  for (const perm of CLIENT_PERMISSIONS) {
    const required = held.has(perm) ? requiredClientPermission(perm) : null;
    if (required) held.add(required);
  }
  return CLIENT_PERMISSIONS.filter((perm) => held.has(perm));
}

/** The list after ticking or clearing one: ticking adds what it needs, clearing takes what needs it. */
export function toggleClientPermission(
  perms: readonly string[],
  perm: ClientPermission,
  on: boolean,
): ClientPermission[] {
  if (on) return normalizeClientPermissions([...perms, perm]);
  return normalizeClientPermissions(
    CLIENT_PERMISSIONS.filter(
      (held) => perms.includes(held) && held !== perm && requiredClientPermission(held) !== perm,
    ),
  );
}

/** Whether the account may do any of `perms`. */
export function clientCan(
  access: ClientAccess | null | undefined,
  ...perms: ClientPermission[]
): boolean {
  if (!access?.active) return false;
  return access.principal || perms.some((perm) => access.permissions.includes(perm));
}

/**
 * Whether the account may give (or take) this permission: the main
 * administrator, any; an employee with `team.manage`, only the ones they hold
 * and never `team.manage` (assert_client_may_grant).
 */
export function canGrantClientPermission(access: ClientAccess, perm: ClientPermission): boolean {
  if (access.principal) return true;
  return clientCan(access, 'team.manage') && perm !== 'team.manage' && clientCan(access, perm);
}

/**
 * Whether the account may change this member (lock_client_employee): never the
 * main administrator nor oneself, and somebody else with `team.manage` only
 * by the main administrator.
 */
export function canChangeClientMember(
  access: ClientAccess,
  viewerId: string,
  member: { userId: string; principal: boolean; permissions: readonly string[] },
): boolean {
  if (member.principal || member.userId === viewerId) return false;
  if (access.principal) return true;
  return clientCan(access, 'team.manage') && !member.permissions.includes('team.manage');
}

/** The events of client_team_history. */
export const CLIENT_TEAM_EVENTS = [
  'invited',
  'invitation_revoked',
  'joined',
  'permissions_changed',
  'deactivated',
  'reactivated',
  // N9: the administration changed hands, by its owner or by the platform.
  'admin_transferred',
  'admin_recovered',
  'recovery_invited',
  'load_sent',
  // N10: a load already sent, changed.
  'load_corrected',
  'quote_approved',
  'quote_rejected',
  'load_cancelled',
] as const;
export type ClientTeamEvent = (typeof CLIENT_TEAM_EVENTS)[number];

export function isClientTeamEvent(value: string): value is ClientTeamEvent {
  return (CLIENT_TEAM_EVENTS as readonly string[]).includes(value);
}

/** What changed between two sets of permissions, in the order of the list. */
export function clientPermissionChanges(
  before: readonly string[] | null,
  after: readonly string[] | null,
): { added: ClientPermission[]; removed: ClientPermission[] } {
  return {
    added: CLIENT_PERMISSIONS.filter((p) => after?.includes(p) && !before?.includes(p)),
    removed: CLIENT_PERMISSIONS.filter((p) => before?.includes(p) && !after?.includes(p)),
  };
}
