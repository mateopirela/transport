/**
 * Catálogo puro de pestañas y funciones del perfil Logística.
 *
 * Este módulo es la única fuente de verdad del permiso en TypeScript. Espeja los
 * helpers SQL (`is_logistics_lead()` y `has_logistics_permission(feature)`), y se
 * reutiliza para filtrar la navegación y proteger páginas y server actions.
 * Los textos de UI viven en `copy/logistics.ts`.
 *
 * Reglas:
 * - Exactamente 7 pestañas.
 * - Finanzas y Equipo (y sus funciones) son exclusivas del JP.
 * - Un empleado solo usa lo que el JP le asignó, y nunca funciones exclusivas del JP.
 * - Un usuario inactivo no puede usar nada.
 */

export const LOGISTICS_TABS = [
  'inicio',
  'cargas',
  'viajes',
  'directorio',
  'finanzas',
  'equipo',
  'notificaciones',
] as const;

export type LogisticsTab = (typeof LOGISTICS_TABS)[number];

/** Pestañas que solo puede ver el JP. */
export const LEAD_ONLY_TABS: readonly LogisticsTab[] = ['finanzas', 'equipo'];

export const LOGISTICS_FEATURES = [
  // Inicio
  'home.summary',
  // Cargas
  'loads.view',
  'loads.manage',
  'loads.accept_offer',
  'trucks.view_available',
  // Viajes
  'trips.view',
  'trips.manage',
  'trips.incidents',
  'trips.documents_review',
  'trips.close',
  'trips.view_profit',
  // Directorio
  'directory.view',
  // Finanzas (solo JP)
  'finance.receivables',
  'finance.payables',
  'finance.authorize_payment',
  'finance.margins',
  'finance.reports',
  'finance.budgets',
  // Equipo (solo JP)
  'team.manage_permissions',
  'team.deactivate',
  'team.activity_log',
  // Notificaciones
  'notifications.view',
] as const;

export type LogisticsFeature = (typeof LOGISTICS_FEATURES)[number];

export interface LogisticsFeatureDefinition {
  readonly tab: LogisticsTab;
  /** Si es true, solo el JP puede usarla y nunca se asigna a empleados. */
  readonly leadOnly: boolean;
  /** Si es true, todo usuario activo de Logística la tiene sin asignación. */
  readonly baseline: boolean;
  /** Función que debe estar concedida para que esta tenga sentido. */
  readonly requires?: LogisticsFeature;
}

export const LOGISTICS_FEATURE_DEFINITIONS: Readonly<Record<LogisticsFeature, LogisticsFeatureDefinition>> = {
  'home.summary': { tab: 'inicio', leadOnly: false, baseline: false },

  'loads.view': { tab: 'cargas', leadOnly: false, baseline: false },
  'loads.manage': { tab: 'cargas', leadOnly: false, baseline: false, requires: 'loads.view' },
  'loads.accept_offer': { tab: 'cargas', leadOnly: false, baseline: false, requires: 'loads.view' },
  'trucks.view_available': { tab: 'cargas', leadOnly: false, baseline: false, requires: 'loads.view' },

  'trips.view': { tab: 'viajes', leadOnly: false, baseline: false },
  'trips.manage': { tab: 'viajes', leadOnly: false, baseline: false, requires: 'trips.view' },
  'trips.incidents': { tab: 'viajes', leadOnly: false, baseline: false, requires: 'trips.view' },
  'trips.documents_review': { tab: 'viajes', leadOnly: false, baseline: false, requires: 'trips.view' },
  'trips.close': { tab: 'viajes', leadOnly: false, baseline: false, requires: 'trips.view' },
  'trips.view_profit': { tab: 'viajes', leadOnly: true, baseline: false, requires: 'trips.view' },

  'directory.view': { tab: 'directorio', leadOnly: false, baseline: false },

  'finance.receivables': { tab: 'finanzas', leadOnly: true, baseline: false },
  'finance.payables': { tab: 'finanzas', leadOnly: true, baseline: false },
  'finance.authorize_payment': { tab: 'finanzas', leadOnly: true, baseline: false },
  'finance.margins': { tab: 'finanzas', leadOnly: true, baseline: false },
  'finance.reports': { tab: 'finanzas', leadOnly: true, baseline: false },
  'finance.budgets': { tab: 'finanzas', leadOnly: true, baseline: false },

  'team.manage_permissions': { tab: 'equipo', leadOnly: true, baseline: false },
  'team.deactivate': { tab: 'equipo', leadOnly: true, baseline: false },
  'team.activity_log': { tab: 'equipo', leadOnly: true, baseline: false },

  'notifications.view': { tab: 'notificaciones', leadOnly: false, baseline: true },
};

/** Funciones exclusivas del JP. */
export const LEAD_ONLY_FEATURES: readonly LogisticsFeature[] = LOGISTICS_FEATURES.filter(
  (feature) => LOGISTICS_FEATURE_DEFINITIONS[feature].leadOnly,
);

/** Funciones que el JP puede asignar a un empleado. */
export const ASSIGNABLE_FEATURES: readonly LogisticsFeature[] = LOGISTICS_FEATURES.filter((feature) => {
  const def = LOGISTICS_FEATURE_DEFINITIONS[feature];
  return !def.leadOnly && !def.baseline;
});

/** Funciones de todo usuario activo (p. ej. ver notificaciones). */
export const BASELINE_FEATURES: readonly LogisticsFeature[] = LOGISTICS_FEATURES.filter(
  (feature) => LOGISTICS_FEATURE_DEFINITIONS[feature].baseline,
);

export type LogisticsRole = 'lead' | 'staff';

export interface LogisticsPermissions {
  readonly role: LogisticsRole;
  /** false = cuenta desactivada: no puede usar nada. */
  readonly active: boolean;
  /** Funciones concedidas explícitamente (solo aplica a empleados). */
  readonly features: readonly LogisticsFeature[];
}

export function isLogisticsTab(value: unknown): value is LogisticsTab {
  return typeof value === 'string' && (LOGISTICS_TABS as readonly string[]).includes(value);
}

export function isLogisticsFeature(value: unknown): value is LogisticsFeature {
  return typeof value === 'string' && (LOGISTICS_FEATURES as readonly string[]).includes(value);
}

export function isLeadOnlyFeature(feature: LogisticsFeature): boolean {
  return LOGISTICS_FEATURE_DEFINITIONS[feature].leadOnly;
}

export function isLeadOnlyTab(tab: LogisticsTab): boolean {
  return LEAD_ONLY_TABS.includes(tab);
}

export function featureTab(feature: LogisticsFeature): LogisticsTab {
  return LOGISTICS_FEATURE_DEFINITIONS[feature].tab;
}

export function featuresForTab(tab: LogisticsTab): LogisticsFeature[] {
  return LOGISTICS_FEATURES.filter((feature) => LOGISTICS_FEATURE_DEFINITIONS[feature].tab === tab);
}

/**
 * Normaliza una lista de funciones solicitadas para un empleado:
 * descarta valores desconocidos, funciones exclusivas del JP y las de línea base,
 * agrega las dependencias (`requires`) y elimina duplicados.
 * El resultado sigue el orden del catálogo.
 */
export function sanitizeStaffFeatures(requested: readonly unknown[]): LogisticsFeature[] {
  const granted = new Set<LogisticsFeature>();

  for (const value of requested) {
    if (!isLogisticsFeature(value)) continue;
    const def = LOGISTICS_FEATURE_DEFINITIONS[value];
    if (def.leadOnly || def.baseline) continue;
    granted.add(value);
    if (def.requires) {
      granted.add(def.requires);
    }
  }

  return LOGISTICS_FEATURES.filter((feature) => granted.has(feature));
}

/** Indica si la lista contiene funciones que un empleado no puede recibir. */
export function findForbiddenStaffFeatures(requested: readonly unknown[]): unknown[] {
  return requested.filter((value) => !isLogisticsFeature(value) || isLeadOnlyFeature(value));
}

/**
 * Regla central de autorización.
 * - Inactivo: nunca.
 * - JP activo: todo.
 * - Empleado activo: línea base + lo asignado, salvo funciones exclusivas del JP.
 */
export function canUse(permissions: LogisticsPermissions | null | undefined, feature: LogisticsFeature): boolean {
  if (!permissions || !permissions.active) return false;
  if (permissions.role === 'lead') return true;

  const def = LOGISTICS_FEATURE_DEFINITIONS[feature];
  if (def.leadOnly) return false;
  if (def.baseline) return true;
  if (!permissions.features.includes(feature)) return false;
  return def.requires ? canUse(permissions, def.requires) : true;
}

/** Una pestaña es visible si el usuario puede usar al menos una de sus funciones. */
export function canSeeTab(permissions: LogisticsPermissions | null | undefined, tab: LogisticsTab): boolean {
  if (!permissions || !permissions.active) return false;
  if (permissions.role !== 'lead' && isLeadOnlyTab(tab)) return false;
  return featuresForTab(tab).some((feature) => canUse(permissions, feature));
}

/** Pestañas visibles, en el orden del catálogo. */
export function visibleTabs(permissions: LogisticsPermissions | null | undefined): LogisticsTab[] {
  return LOGISTICS_TABS.filter((tab) => canSeeTab(permissions, tab));
}

/** Permisos efectivos (incluye línea base y dependencias) como lista. */
export function effectiveFeatures(permissions: LogisticsPermissions | null | undefined): LogisticsFeature[] {
  return LOGISTICS_FEATURES.filter((feature) => canUse(permissions, feature));
}

export const LOGISTICS_PERMISSION_TEMPLATES = ['only_loads', 'only_trips', 'directory_readonly', 'operations'] as const;

export type LogisticsPermissionTemplate = (typeof LOGISTICS_PERMISSION_TEMPLATES)[number];

const TEMPLATE_FEATURES: Readonly<Record<LogisticsPermissionTemplate, readonly LogisticsFeature[]>> = {
  only_loads: ['loads.view', 'loads.manage', 'loads.accept_offer', 'trucks.view_available'],
  only_trips: ['trips.view', 'trips.manage', 'trips.incidents', 'trips.documents_review', 'trips.close'],
  directory_readonly: ['directory.view'],
  operations: ASSIGNABLE_FEATURES,
};

/** Funciones de una plantilla rápida, ya normalizadas y sin funciones del JP. */
export function templateFeatures(template: LogisticsPermissionTemplate): LogisticsFeature[] {
  return sanitizeStaffFeatures(TEMPLATE_FEATURES[template]);
}

export function isLogisticsPermissionTemplate(value: unknown): value is LogisticsPermissionTemplate {
  return typeof value === 'string' && (LOGISTICS_PERMISSION_TEMPLATES as readonly string[]).includes(value);
}

/** Construye los permisos de un empleado a partir de funciones solicitadas. */
export function buildStaffPermissions(requested: readonly unknown[], active = true): LogisticsPermissions {
  return { role: 'staff', active, features: sanitizeStaffFeatures(requested) };
}

/** Permisos de un JP. */
export function buildLeadPermissions(active = true): LogisticsPermissions {
  return { role: 'lead', active, features: [] };
}

/** Permisos nulos: sin acceso a nada. */
export const NO_LOGISTICS_PERMISSIONS: LogisticsPermissions = {
  role: 'staff',
  active: false,
  features: [],
};