import { z } from 'zod';

/**
 * Logistics permissions: pure logic shared by the web app and server actions.
 *
 * The database is the source of truth (see the `logistics_member_permissions`
 * migration). This module mirrors the key list so the UI can build the nav and
 * the permission matrix, and so server actions can validate payloads before
 * calling the RPC.
 *
 * Rules:
 * - The owner (main logistics profile) always has every permission. Owner
 *   permissions are derived, never stored.
 * - `tab:finanzas` and `tab:equipo` are owner-only and can never be granted.
 * - A function-level key only takes effect when its parent tab is also granted.
 */

/** Tab-level keys: one per logistics tab. */
export const LOGISTICS_TAB_PERMISSION_KEYS = [
  'tab:cargas',
  'tab:viajes',
  'tab:notificaciones',
  'tab:finanzas',
  'tab:equipo',
] as const;

/** Function-level keys: finer-grained actions inside a tab. */
export const LOGISTICS_FUNCTION_PERMISSION_KEYS = [
  'fn:cargas.create',
  'fn:cargas.assign',
  'fn:viajes.manage',
  'fn:viajes.update_status',
  'fn:notificaciones.send',
] as const;

export const LOGISTICS_PERMISSION_KEYS = [
  ...LOGISTICS_TAB_PERMISSION_KEYS,
  ...LOGISTICS_FUNCTION_PERMISSION_KEYS,
] as const;

export type LogisticsTabPermissionKey = (typeof LOGISTICS_TAB_PERMISSION_KEYS)[number];
export type LogisticsFunctionPermissionKey = (typeof LOGISTICS_FUNCTION_PERMISSION_KEYS)[number];
export type LogisticsPermissionKey = (typeof LOGISTICS_PERMISSION_KEYS)[number];

/** Keys that only the owner holds. They can never be granted to employees. */
export const OWNER_ONLY_PERMISSION_KEYS = [
  'tab:finanzas',
  'tab:equipo',
] as const satisfies readonly LogisticsPermissionKey[];

export type OwnerOnlyPermissionKey = (typeof OWNER_ONLY_PERMISSION_KEYS)[number];
export type GrantablePermissionKey = Exclude<LogisticsPermissionKey, OwnerOnlyPermissionKey>;

const OWNER_ONLY_SET: ReadonlySet<string> = new Set(OWNER_ONLY_PERMISSION_KEYS);
const ALL_KEYS_SET: ReadonlySet<string> = new Set(LOGISTICS_PERMISSION_KEYS);

export const GRANTABLE_PERMISSION_KEYS: readonly GrantablePermissionKey[] =
  LOGISTICS_PERMISSION_KEYS.filter((key): key is GrantablePermissionKey => !OWNER_ONLY_SET.has(key));

/** A tab and the function-level keys that belong to it. */
export interface LogisticsPermissionGroup {
  tab: LogisticsTabPermissionKey;
  functions: readonly LogisticsFunctionPermissionKey[];
  ownerOnly: boolean;
}

/** Permission keys grouped by tab, in nav order. */
export const LOGISTICS_PERMISSION_GROUPS: readonly LogisticsPermissionGroup[] = [
  {
    tab: 'tab:cargas',
    functions: ['fn:cargas.create', 'fn:cargas.assign'],
    ownerOnly: false,
  },
  {
    tab: 'tab:viajes',
    functions: ['fn:viajes.manage', 'fn:viajes.update_status'],
    ownerOnly: false,
  },
  {
    tab: 'tab:notificaciones',
    functions: ['fn:notificaciones.send'],
    ownerOnly: false,
  },
  { tab: 'tab:finanzas', functions: [], ownerOnly: true },
  { tab: 'tab:equipo', functions: [], ownerOnly: true },
];

/**
 * Default permissions for a newly added employee: read access to the
 * operational tabs only, with no function-level actions.
 */
export const DEFAULT_EMPLOYEE_PERMISSIONS: readonly GrantablePermissionKey[] = [
  'tab:cargas',
  'tab:viajes',
];

/** Returns the parent tab of a function-level key, or null for tab keys. */
export function parentTabOf(key: LogisticsPermissionKey): LogisticsTabPermissionKey | null {
  if (!key.startsWith('fn:')) return null;
  const tabName = key.slice('fn:'.length).split('.')[0];
  const tab = `tab:${tabName}`;
  return (LOGISTICS_TAB_PERMISSION_KEYS as readonly string[]).includes(tab)
    ? (tab as LogisticsTabPermissionKey)
    : null;
}

export function isLogisticsPermissionKey(value: unknown): value is LogisticsPermissionKey {
  return typeof value === 'string' && ALL_KEYS_SET.has(value);
}

export function isOwnerOnlyPermission(key: string): boolean {
  return OWNER_ONLY_SET.has(key);
}

/** True when the key may be granted to an employee. */
export function isGrantablePermission(key: string): key is GrantablePermissionKey {
  return ALL_KEYS_SET.has(key) && !OWNER_ONLY_SET.has(key);
}

type PermissionSet = readonly string[] | ReadonlySet<string>;

function toSet(permissions: PermissionSet): ReadonlySet<string> {
  return permissions instanceof Set ? permissions : new Set(permissions as readonly string[]);
}

/**
 * Whether a member can use `key`.
 *
 * - The owner can use everything.
 * - Employees need the key explicitly granted; owner-only keys are always
 *   denied for them, even if present in the list (defense in depth).
 * - Function-level keys also require the parent tab.
 */
export function canAccess(
  permissions: PermissionSet,
  key: LogisticsPermissionKey,
  isOwner: boolean,
): boolean {
  if (isOwner) return true;
  if (OWNER_ONLY_SET.has(key)) return false;

  const granted = toSet(permissions);
  if (!granted.has(key)) return false;

  const parent = parentTabOf(key);
  if (parent !== null && !granted.has(parent)) return false;

  return true;
}

/**
 * Normalizes a stored permission list into the effective set for a member:
 * unknown keys and owner-only keys are dropped, function keys without their
 * parent tab are dropped, duplicates are removed. Owners get every key.
 */
export function effectivePermissions(
  permissions: PermissionSet,
  isOwner: boolean,
): LogisticsPermissionKey[] {
  if (isOwner) return [...LOGISTICS_PERMISSION_KEYS];
  const granted = toSet(permissions);
  return LOGISTICS_PERMISSION_KEYS.filter((key) => canAccess(granted, key, false));
}

/** Whether an employee may see any financial data. Owner-only by design. */
export function canSeeFinance(permissions: PermissionSet, isOwner: boolean): boolean {
  return canAccess(permissions, 'tab:finanzas', isOwner);
}

/** Zod schema for a single grantable permission key. */
export const grantablePermissionKeySchema = z.enum(
  GRANTABLE_PERMISSION_KEYS as unknown as [GrantablePermissionKey, ...GrantablePermissionKey[]],
);

/**
 * Payload to update an employee's permissions. Unknown keys and owner-only
 * keys (`tab:finanzas`, `tab:equipo`) are rejected. Duplicates are removed and
 * function keys without their parent tab are rejected at the DB/RPC level and
 * dropped here so the stored set is always consistent.
 */
export const updateLogisticsPermissionsSchema = z.object({
  userId: z.string().uuid(),
  permissions: z
    .array(grantablePermissionKeySchema)
    .max(LOGISTICS_PERMISSION_KEYS.length)
    .transform((keys) => {
      const unique = new Set<GrantablePermissionKey>(keys);
      return GRANTABLE_PERMISSION_KEYS.filter((key) => {
        if (!unique.has(key)) return false;
        const parent = parentTabOf(key);
        return parent === null || unique.has(parent as GrantablePermissionKey);
      });
    }),
});

export type UpdateLogisticsPermissionsInput = z.input<typeof updateLogisticsPermissionsSchema>;
export type UpdateLogisticsPermissionsPayload = z.output<typeof updateLogisticsPermissionsSchema>;