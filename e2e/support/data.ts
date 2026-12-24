// Pure helpers of the end-to-end suite (tested in data.test.ts).
import { rfcCheckDigit } from '@transport/shared';

const ALNUM = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ';

/**
 * An RFC of a persona moral (3 letters + YYMMDD + homoclave) with its check
 * digit, which registering a company asks for (D58): different for each `n`
 * in [0, 14256), by the day of the date and the two free characters.
 */
export function testMoralRfc(n: number): string {
  const i = Math.abs(Math.trunc(n)) % (36 * 36 * 11);
  const day = String(1 + Math.floor(i / 1296)).padStart(2, '0');
  const base = `PRU9001${day}${ALNUM.charAt(i % 36)}${ALNUM.charAt(Math.floor(i / 36) % 36)}`;
  return `${base}${rfcCheckDigit(`${base}0`)}`;
}

/**
 * Value of an `<input type="datetime-local">` (YYYY-MM-DDTHH:mm) for an
 * instant, in the time zone the web app uses for loads (America/Mexico_City).
 */
export function toDateTimeLocal(instant: Date, timeZone = 'America/Mexico_City'): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(instant);
  const get = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((part) => part.type === type)?.value ?? '';
  return `${get('year')}-${get('month')}-${get('day')}T${get('hour')}:${get('minute')}`;
}

/** Value of an `<input type="date">` (YYYY-MM-DD) in Mexico City. */
export function toDateInput(instant: Date, timeZone = 'America/Mexico_City'): string {
  return toDateTimeLocal(instant, timeZone).slice(0, 10);
}

/**
 * Path of the sign-up confirmation link in an email body (HTML or text), on
 * any host: the suite opens it on the web app it tests, which may not be the
 * Auth `site_url`. Null when the email has no confirmation link.
 */
export function confirmationPath(body: string): string | null {
  const match =
    /\/auth\/confirm\?token_hash=([A-Za-z0-9_-]+)(?:&amp;|&)type=([a-z_]+)(?:(?:&amp;|&)redirect_to=([^"\s<]*))?/u.exec(
      body,
    );
  if (!match) return null;
  const [, tokenHash, type, redirectTo] = match;
  // The sign-up's emailRedirectTo travels along (G2: back to an invitation
  // link), already URL-encoded by the template.
  const redirect = redirectTo ? `&redirect_to=${decodeEntities(redirectTo)}` : '';
  return `/auth/confirm?token_hash=${tokenHash}&type=${type}${redirect}`;
}

/**
 * The six-digit code of a confirmation or recovery email (S1, D15-E3): the
 * template shows it alone in its own paragraph, so it is the only run of
 * exactly six digits between two tags. Null when the email has none.
 */
export function emailCode(html: string): string | null {
  return />\s*(\d{6})\s*</u.exec(html)?.[1] ?? null;
}

function decodeEntities(value: string): string {
  return value.replace(/&amp;/gu, '&').replace(/&#43;/gu, '+').replace(/&#34;/gu, '"');
}

/** Roles that take part in the full logistics cycle (e2e seed). */
export type CycleRole =
  | 'client'
  | 'employee'
  | 'carrier'
  | 'manager'
  | 'coordinator'
  | 'operator';

export interface CyclePersona {
  role: CycleRole;
  email: string;
  password: string;
  fullName: string;
}

const CYCLE_ROLES: readonly CycleRole[] = [
  'client',
  'employee',
  'carrier',
  'manager',
  'coordinator',
  'operator',
];

const CYCLE_NAMES: Record<CycleRole, string> = {
  client: 'Cliente Ciclo',
  employee: 'Empleado Logística Ciclo',
  carrier: 'Transportista Ciclo',
  manager: 'Gerente Ciclo',
  coordinator: 'Coordinador Ciclo',
  operator: 'Operador Ciclo',
};

/** Password shared by every seeded persona (local/test environments only). */
export const CYCLE_PASSWORD = 'Prueba-E2E-2027!';

/**
 * Personas of the full-cycle scenario, with emails unique to a run so that
 * repeated runs never collide: a client, a Logistics employee with partial
 * permissions, a carrier and its manager, coordinator and operator.
 */
export function cycleSeed(runId: string): Record<CycleRole, CyclePersona> {
  const safe = runId.toLowerCase().replace(/[^a-z0-9]/gu, '') || '0';
  const entries = CYCLE_ROLES.map((role) => {
    const persona: CyclePersona = {
      role,
      email: `e2e-${role}-${safe}@example.test`,
      password: CYCLE_PASSWORD,
      fullName: CYCLE_NAMES[role],
    };
    return [role, persona] as const;
  });
  return Object.fromEntries(entries) as Record<CycleRole, CyclePersona>;
}

/**
 * Permission keys granted to the partial-permission employee, and keys that
 * must stay denied. Keep in sync with the shared Logistics permission catalog.
 */
export const PARTIAL_EMPLOYEE_PERMISSIONS = {
  granted: ['finance_view', 'directory'],
  denied: ['finance_register', 'finance_export', 'verification', 'loads', 'trips', 'team', 'settings'],
} as const;

/** Hours from now, as a Date (test fixtures are relative to the run). */
export function hoursFromNow(hours: number, now = new Date()): Date {
  return new Date(now.getTime() + hours * 3_600_000);
}
