/**
 * Lógica pura del equipo de Logística: catálogo de permisos, límites de
 * tarifa/margen y validación del formulario de invitación.
 *
 * Sin dependencias de runtime ni acceso a BD. La autorización real vive en la
 * BD (`has_logistics_permission` y RLS); estas funciones sirven para la UI y
 * para validar entradas antes de llamar a los RPC.
 */

export const LOGISTICS_PERMISSIONS = ['loads', 'trips', 'directory', 'finance', 'team'] as const;

export type LogisticsPermission = (typeof LOGISTICS_PERMISSIONS)[number];

/** Permisos que solo puede tener el perfil principal. */
export const PRIMARY_ONLY_PERMISSIONS: readonly LogisticsPermission[] = ['team'];

export type LogisticsPermissionMap = Partial<Record<LogisticsPermission, boolean>>;

export interface LogisticsStaff {
  is_primary: boolean;
  active: boolean;
  permissions: LogisticsPermissionMap;
  /** Cambio máximo permitido a una tarifa, en puntos porcentuales (absoluto). null = sin autoridad. */
  rate_change_limit_pct: number | null;
  /** Margen mínimo (%) que el empleado puede dejar en una cotización. null = sin autoridad para bajarlo del piso global. */
  min_margin_pct: number | null;
}

export function isLogisticsPermission(value: unknown): value is LogisticsPermission {
  return typeof value === 'string' && (LOGISTICS_PERMISSIONS as readonly string[]).includes(value);
}

/**
 * El perfil principal activo tiene todos los permisos; un empleado activo solo
 * los que se le concedieron explícitamente. Un empleado desactivado no tiene ninguno.
 */
export function hasLogisticsPermission(
  staff: Pick<LogisticsStaff, 'is_primary' | 'active' | 'permissions'> | null | undefined,
  permission: LogisticsPermission,
): boolean {
  if (!staff || !staff.active) return false;
  if (staff.is_primary) return true;
  if (PRIMARY_ONLY_PERMISSIONS.includes(permission)) return false;
  return staff.permissions[permission] === true;
}

/** Lista de permisos efectivos (en el orden del catálogo). */
export function effectivePermissions(
  staff: Pick<LogisticsStaff, 'is_primary' | 'active' | 'permissions'> | null | undefined,
): LogisticsPermission[] {
  return LOGISTICS_PERMISSIONS.filter((p) => hasLogisticsPermission(staff, p));
}

/**
 * Normaliza un mapa de permisos arbitrario: descarta claves desconocidas, valores
 * no booleanos y los permisos exclusivos del perfil principal si no lo es.
 */
export function sanitizePermissions(input: unknown, isPrimary = false): LogisticsPermissionMap {
  const result: LogisticsPermissionMap = {};
  if (typeof input !== 'object' || input === null) return result;
  const record = input as Record<string, unknown>;
  for (const permission of LOGISTICS_PERMISSIONS) {
    if (!isPrimary && PRIMARY_ONLY_PERMISSIONS.includes(permission)) continue;
    if (record[permission] === true) result[permission] = true;
  }
  return result;
}

/**
 * ¿Puede el empleado modificar una tarifa en `deltaPct` puntos porcentuales
 * (positivo o negativo)? El perfil principal no tiene límite. Un empleado sin
 * límite configurado solo puede dejar la tarifa igual.
 */
export function canModifyRate(
  staff: Pick<LogisticsStaff, 'is_primary' | 'active' | 'rate_change_limit_pct'> | null | undefined,
  deltaPct: number,
): boolean {
  if (!staff || !staff.active) return false;
  if (!Number.isFinite(deltaPct)) return false;
  if (staff.is_primary) return true;
  const limit = staff.rate_change_limit_pct;
  if (limit === null || !Number.isFinite(limit) || limit < 0) return deltaPct === 0;
  return Math.abs(deltaPct) <= limit;
}

/**
 * ¿Puede el empleado dejar la cotización con `marginPct` de margen? El perfil
 * principal no tiene piso. Un empleado sin piso configurado no puede dejar
 * márgenes negativos.
 */
export function canSetMargin(
  staff: Pick<LogisticsStaff, 'is_primary' | 'active' | 'min_margin_pct'> | null | undefined,
  marginPct: number,
): boolean {
  if (!staff || !staff.active) return false;
  if (!Number.isFinite(marginPct)) return false;
  if (staff.is_primary) return true;
  const floor = staff.min_margin_pct;
  if (floor === null || !Number.isFinite(floor)) return marginPct >= 0;
  return marginPct >= floor;
}

/** Valida los límites que el perfil principal captura para un empleado. */
export function validateStaffLimits(input: {
  rate_change_limit_pct: number | null;
  min_margin_pct: number | null;
}): { ok: true } | { ok: false; errors: Partial<Record<'rate_change_limit_pct' | 'min_margin_pct', string>> } {
  const errors: Partial<Record<'rate_change_limit_pct' | 'min_margin_pct', string>> = {};
  const rate = input.rate_change_limit_pct;
  if (rate !== null && (!Number.isFinite(rate) || rate < 0 || rate > 100)) {
    errors.rate_change_limit_pct = 'rate_limit_invalid';
  }
  const margin = input.min_margin_pct;
  if (margin !== null && (!Number.isFinite(margin) || margin < -100 || margin > 100)) {
    errors.min_margin_pct = 'margin_floor_invalid';
  }
  return Object.keys(errors).length === 0 ? { ok: true } : { ok: false, errors };
}

// ---------------------------------------------------------------------------
// Invitaciones
// ---------------------------------------------------------------------------

export interface LogisticsInvitationInput {
  full_name: string;
  email: string;
  phone: string;
  password: string;
}

export type LogisticsInvitationField = keyof LogisticsInvitationInput;

/** Códigos de error; los textos en español viven en `copy/logistics.ts`. */
export type LogisticsInvitationError =
  | 'name_required'
  | 'name_too_short'
  | 'name_too_long'
  | 'email_required'
  | 'email_invalid'
  | 'phone_required'
  | 'phone_invalid'
  | 'password_required'
  | 'password_too_short'
  | 'password_too_weak';

export type LogisticsInvitationResult =
  | { ok: true; data: LogisticsInvitationInput }
  | { ok: false; errors: Partial<Record<LogisticsInvitationField, LogisticsInvitationError>> };

export const INVITATION_NAME_MIN = 2;
export const INVITATION_NAME_MAX = 120;
export const INVITATION_PASSWORD_MIN = 10;

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

/** Normaliza un celular mexicano a 10 dígitos; devuelve null si no es válido. */
function normalizeMxPhone(raw: string): string | null {
  let digits = raw.replace(/[\s().-]/g, '');
  if (digits.startsWith('+')) digits = digits.slice(1);
  if (!/^\d+$/.test(digits)) return null;
  if (digits.length === 12 && digits.startsWith('52')) digits = digits.slice(2);
  else if (digits.length === 13 && digits.startsWith('521')) digits = digits.slice(3);
  return digits.length === 10 ? digits : null;
}

export function validateLogisticsInvitation(
  input: Partial<Record<LogisticsInvitationField, unknown>>,
): LogisticsInvitationResult {
  const errors: Partial<Record<LogisticsInvitationField, LogisticsInvitationError>> = {};

  const fullName = typeof input.full_name === 'string' ? input.full_name.trim().replace(/\s+/g, ' ') : '';
  if (!fullName) errors.full_name = 'name_required';
  else if (fullName.length < INVITATION_NAME_MIN) errors.full_name = 'name_too_short';
  else if (fullName.length > INVITATION_NAME_MAX) errors.full_name = 'name_too_long';

  const email = typeof input.email === 'string' ? input.email.trim().toLowerCase() : '';
  if (!email) errors.email = 'email_required';
  else if (!EMAIL_RE.test(email)) errors.email = 'email_invalid';

  const rawPhone = typeof input.phone === 'string' ? input.phone.trim() : '';
  const phone = rawPhone ? normalizeMxPhone(rawPhone) : null;
  if (!rawPhone) errors.phone = 'phone_required';
  else if (!phone) errors.phone = 'phone_invalid';

  const password = typeof input.password === 'string' ? input.password : '';
  if (!password) errors.password = 'password_required';
  else if (password.length < INVITATION_PASSWORD_MIN) errors.password = 'password_too_short';
  else if (!/[A-Za-z]/.test(password) || !/\d/.test(password)) errors.password = 'password_too_weak';

  if (Object.keys(errors).length > 0) return { ok: false, errors };
  return {
    ok: true,
    data: { full_name: fullName, email, phone: phone as string, password },
  };
}

/** Una invitación es canjeable si no está usada, revocada ni vencida. */
export function isInvitationRedeemable(
  invitation: {
    expires_at: string | Date;
    used_at?: string | Date | null;
    revoked_at?: string | Date | null;
  },
  now: Date = new Date(),
): boolean {
  if (invitation.used_at) return false;
  if (invitation.revoked_at) return false;
  const expires = new Date(invitation.expires_at).getTime();
  if (!Number.isFinite(expires)) return false;
  return expires > now.getTime();
}
