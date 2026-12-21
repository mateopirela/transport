import { randomUUID } from 'node:crypto';

/**
 * E2E seed for client-team scenarios.
 *
 * Creates, through the Supabase service-role API (local stack only):
 *  - a client company with a primary admin (all permissions),
 *  - an employee with full access,
 *  - an employee with read-only access,
 *  - a load with a completed trip (to exercise ratings).
 *
 * Reads connection data from environment variables and fails with a clear
 * message when they are missing, so specs can skip gracefully.
 */

export const CLIENT_PERMISSIONS = [
  'publish_loads',
  'accept_quotes',
  'review_trips',
  'view_payments',
  'manage_team',
] as const;

export type ClientPermission = (typeof CLIENT_PERMISSIONS)[number];

export const FULL_ACCESS_PERMISSIONS: readonly ClientPermission[] = CLIENT_PERMISSIONS;
export const READ_ONLY_PERMISSIONS: readonly ClientPermission[] = ['review_trips'];

export interface SeedUser {
  id: string;
  email: string;
  password: string;
  permissions: readonly ClientPermission[];
}

export interface ClientTeamSeed {
  companyId: string;
  admin: SeedUser;
  fullEmployee: SeedUser;
  readOnlyEmployee: SeedUser;
  loadId: string;
  completedTripId: string;
  cleanup: () => Promise<void>;
}

interface SeedConfig {
  url: string;
  serviceRoleKey: string;
}

export function getSeedConfig(env: NodeJS.ProcessEnv = process.env): SeedConfig | null {
  const url = env.SUPABASE_URL ?? env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceRoleKey = env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !serviceRoleKey) return null;
  return { url: url.replace(/\/$/, ''), serviceRoleKey };
}

function requireConfig(): SeedConfig {
  const config = getSeedConfig();
  if (!config) {
    throw new Error(
      'E2E seed requires SUPABASE_URL (or NEXT_PUBLIC_SUPABASE_URL) and SUPABASE_SERVICE_ROLE_KEY.',
    );
  }
  return config;
}

function headers(config: SeedConfig, extra: Record<string, string> = {}): Record<string, string> {
  return {
    apikey: config.serviceRoleKey,
    Authorization: `Bearer ${config.serviceRoleKey}`,
    'Content-Type': 'application/json',
    ...extra,
  };
}

async function insertRow<T extends { id: string }>(
  config: SeedConfig,
  table: string,
  row: Record<string, unknown>,
): Promise<T> {
  const res = await fetch(`${config.url}/rest/v1/${table}`, {
    method: 'POST',
    headers: headers(config, { Prefer: 'return=representation' }),
    body: JSON.stringify(row),
  });
  if (!res.ok) {
    throw new Error(`Seed insert into ${table} failed: ${res.status} ${await res.text()}`);
  }
  const rows = (await res.json()) as T[];
  const first = rows[0];
  if (!first) throw new Error(`Seed insert into ${table} returned no rows`);
  return first;
}

async function deleteRows(config: SeedConfig, table: string, filter: string): Promise<void> {
  const res = await fetch(`${config.url}/rest/v1/${table}?${filter}`, {
    method: 'DELETE',
    headers: headers(config),
  });
  if (!res.ok && res.status !== 404) {
    throw new Error(`Seed cleanup of ${table} failed: ${res.status} ${await res.text()}`);
  }
}

async function createAuthUser(config: SeedConfig, email: string, password: string): Promise<string> {
  const res = await fetch(`${config.url}/auth/v1/admin/users`, {
    method: 'POST',
    headers: headers(config),
    body: JSON.stringify({ email, password, email_confirm: true }),
  });
  if (!res.ok) {
    throw new Error(`Seed auth user creation failed: ${res.status} ${await res.text()}`);
  }
  const body = (await res.json()) as { id: string };
  return body.id;
}

async function deleteAuthUser(config: SeedConfig, userId: string): Promise<void> {
  const res = await fetch(`${config.url}/auth/v1/admin/users/${userId}`, {
    method: 'DELETE',
    headers: headers(config),
  });
  if (!res.ok && res.status !== 404) {
    throw new Error(`Seed auth user deletion failed: ${res.status} ${await res.text()}`);
  }
}

async function createSeedUser(
  config: SeedConfig,
  label: string,
  suffix: string,
  permissions: readonly ClientPermission[],
): Promise<SeedUser> {
  const email = `e2e-${label}-${suffix}@example.test`;
  const password = `E2e-${randomUUID()}`;
  const id = await createAuthUser(config, email, password);
  return { id, email, password, permissions };
}

/**
 * Seeds a client company with an admin, two employees with different
 * permissions, and a load whose trip is already completed.
 */
export async function seedClientTeam(): Promise<ClientTeamSeed> {
  const config = requireConfig();
  const suffix = randomUUID().slice(0, 8);
  const userIds: string[] = [];

  try {
    const admin = await createSeedUser(config, 'admin', suffix, FULL_ACCESS_PERMISSIONS);
    userIds.push(admin.id);
    const fullEmployee = await createSeedUser(config, 'full', suffix, FULL_ACCESS_PERMISSIONS);
    userIds.push(fullEmployee.id);
    const readOnlyEmployee = await createSeedUser(config, 'readonly', suffix, READ_ONLY_PERMISSIONS);
    userIds.push(readOnlyEmployee.id);

    const company = await insertRow<{ id: string }>(config, 'companies', {
      legal_name: `Empresa E2E ${suffix}`,
      kind: 'client',
    });

    const members: Array<[SeedUser, string]> = [
      [admin, 'primary_admin'],
      [fullEmployee, 'employee'],
      [readOnlyEmployee, 'employee'],
    ];
    for (const [user, role] of members) {
      await insertRow<{ id: string }>(config, 'client_members', {
        company_id: company.id,
        user_id: user.id,
        role,
        status: 'active',
        permissions: user.permissions,
      });
    }

    const load = await insertRow<{ id: string }>(config, 'loads', {
      company_id: company.id,
      created_by: admin.id,
      status: 'completed',
      origin: 'Monterrey, NL',
      destination: 'Guadalajara, JAL',
      cargo_description: `Carga E2E ${suffix}`,
    });

    const trip = await insertRow<{ id: string }>(config, 'trips', {
      load_id: load.id,
      status: 'completed',
    });

    const cleanup = async (): Promise<void> => {
      await deleteRows(config, 'trip_ratings', `trip_id=eq.${trip.id}`);
      await deleteRows(config, 'trips', `id=eq.${trip.id}`);
      await deleteRows(config, 'loads', `id=eq.${load.id}`);
      await deleteRows(config, 'client_activity', `company_id=eq.${company.id}`);
      await deleteRows(config, 'client_invitations', `company_id=eq.${company.id}`);
      await deleteRows(config, 'client_members', `company_id=eq.${company.id}`);
      await deleteRows(config, 'companies', `id=eq.${company.id}`);
      for (const id of userIds) await deleteAuthUser(config, id);
    };

    return {
      companyId: company.id,
      admin,
      fullEmployee,
      readOnlyEmployee,
      loadId: load.id,
      completedTripId: trip.id,
      cleanup,
    };
  } catch (error) {
    for (const id of userIds) {
      await deleteAuthUser(config, id).catch(() => undefined);
    }
    throw error;
  }
}