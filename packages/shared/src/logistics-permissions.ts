/**
 * Catálogo de permisos de empleado de Logística.
 *
 * Fuente única para web y base de datos: las claves de aquí son las mismas que
 * se guardan en `logistics_employee_permissions.permission_key` y las que
 * recibe `has_logistics_permission(key)`. La seguridad real vive en la BD
 * (RLS y RPC); este módulo solo describe el catálogo, valida entradas y
 * calcula permisos efectivos de forma pura (sin I/O).
 */

export const LOGISTICS_PERMISSION_KEYS = [
  'finance_view',
  'finance_register',
  'finance_export',
  'directory',
  'verification',
  'loads',
  'trips',
  'team',
  'settings',
] as const;

export type LogisticsPermissionKey = (typeof LOGISTICS_PERMISSION_KEYS)[number];

/** Dependencias: tener la clave exige tener también las listadas. */
export const LOGISTICS_PERMISSION_DEPENDENCIES: Readonly<
  Record<LogisticsPermissionKey, readonly LogisticsPermissionKey[]>
> = {
  finance_view: [],
  finance_register: ['finance_view'],
  finance_export: ['finance_view'],
  directory: [],
  verification: [],
  loads: [],
  trips: [],
  team: [],
  settings: [],
};

/** Roles con plantilla de permisos. El dueño (JP) siempre tiene todo. */
export const LOGISTICS_TEMPLATE_ROLES = ['owner', 'manager', 'coordinator', 'operator'] as const;

export type LogisticsTemplateRole = (typeof LOGISTICS_TEMPLATE_ROLES)[number];

/** Plantillas rápidas por rol. */
export const LOGISTICS_ROLE_TEMPLATES: Readonly<
  Record<LogisticsTemplateRole, readonly LogisticsPermissionKey[]>
> = {
  owner: LOGISTICS_PERMISSION_KEYS,
  manager: [
    'finance_view',
    'finance_register',
    'finance_export',
    'directory',
    'verification',
    'loads',
    'trips',
  ],
  coordinator: ['directory', 'verification', 'loads', 'trips'],
  operator: ['trips'],
};

export function isLogisticsPermissionKey(value: unknown): value is LogisticsPermissionKey {
  return (
    typeof value === 'string' && (LOGISTICS_PERMISSION_KEYS as readonly string[]).includes(value)
  );
}

/** Agrega las dependencias faltantes, elimina duplicados y ordena según el catálogo. */
export function normalizeLogisticsPermissions(
  keys: readonly LogisticsPermissionKey[],
): LogisticsPermissionKey[] {
  const result = new Set<LogisticsPermissionKey>();
  const visit = (key: LogisticsPermissionKey): void => {
    if (result.has(key)) return;
    result.add(key);
    for (const dep of LOGISTICS_PERMISSION_DEPENDENCIES[key]) visit(dep);
  };
  for (const key of keys) visit(key);
  return LOGISTICS_PERMISSION_KEYS.filter((key) => result.has(key));
}

export type LogisticsPermissionValidation =
  | { ok: true; keys: LogisticsPermissionKey[] }
  | { ok: false; unknown: string[] };

/** Valida una lista de claves: rechaza las desconocidas y las reporta en orden. */
export function validateLogisticsPermissions(
  input: readonly unknown[],
): LogisticsPermissionValidation {
  const unknown: string[] = [];
  const valid: LogisticsPermissionKey[] = [];
  for (const item of input) {
    if (isLogisticsPermissionKey(item)) valid.push(item);
    else unknown.push(typeof item === 'string' ? item : String(item));
  }
  if (unknown.length > 0) return { ok: false, unknown };
  return { ok: true, keys: normalizeLogisticsPermissions(valid) };
}

/**
 * Permisos efectivos: el dueño tiene todo; el resto, lo concedido con sus
 * dependencias. Las claves desconocidas se ignoran.
 */
export function getEffectiveLogisticsPermissions(params: {
  isOwner: boolean;
  granted: readonly string[];
}): LogisticsPermissionKey[] {
  if (params.isOwner) return [...LOGISTICS_PERMISSION_KEYS];
  return normalizeLogisticsPermissions(params.granted.filter(isLogisticsPermissionKey));
}

/** Consulta pura de un permiso sobre el conjunto efectivo. */
export function hasLogisticsPermissionKey(
  params: { isOwner: boolean; granted: readonly string[] },
  key: LogisticsPermissionKey,
): boolean {
  return getEffectiveLogisticsPermissions(params).includes(key);
}

// ---------------------------------------------------------------------------
// Compatibility exports used by existing modules (copy/logistics.ts,
// logistics-notices.ts, schemas/logistics-team.ts). These keep the original
// names of the pre-existing dotted permission keys and the seven tabs.
// ---------------------------------------------------------------------------

/** The seven tabs of /logistica. */
export type LogisticsTab =
  | 'home'
  | 'loads'
  | 'trips'
  | 'directory'
  | 'finance'
  | 'team'
  | 'notifications';

/** Dotted permission keys stored by the existing team screens. */
export const LOGISTICS_PERMISSIONS = [
  'loads.view',
  'trips.view',
  'directory.view',
  'directory.verify',
  'directory.invite',
  'finance.view',
  'finance.record',
  'finance.expenses',
  'finance.authorize',
] as const;

/** A dotted permission key as the existing screens and notices name it. */
export type LogisticsPermission = string;

export function isLogisticsPermission(value: unknown): value is LogisticsPermission {
  return (
    typeof value === 'string' && (LOGISTICS_PERMISSIONS as readonly string[]).includes(value)
  );
}
