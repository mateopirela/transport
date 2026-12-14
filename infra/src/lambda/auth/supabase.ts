import { GetSecretValueCommand, SecretsManagerClient } from '@aws-sdk/client-secrets-manager';

// The Supabase project the Cognito triggers look at until it is shut down
// (AWS7 and AWS12, docs/runbook-corte-aws.md §7): the Migrate user trigger
// checks passwords with the anon key; Pre sign-up and the recovery of
// accounts that have not moved look accounts up with the service role key
// (Auth's admin API). All three live in one secret Mateo fills; none is in
// the repository. Nothing here logs a key, a password or an email.

/** Supabase project of the accounts (URL and keys). */
export interface SupabaseAuthConfig {
  url: string;
  anonKey: string;
  /**
   * The service role key, for GET /auth/v1/admin/users only. Undefined
   * while Mateo has not added it: the triggers that need it then refuse.
   */
  serviceRoleKey?: string;
}

/** A user as Supabase Auth's API returns it (only the fields the triggers read). */
export interface SupabaseUser {
  id?: unknown;
  email?: unknown;
  phone?: unknown;
  email_confirmed_at?: unknown;
  phone_confirmed_at?: unknown;
  factors?: unknown;
}

/** The values of the secret, or null while it has none ("not configured"). */
export function parseSupabaseSecret(value: string | undefined): SupabaseAuthConfig | null {
  if (!value) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(value);
  } catch {
    return null;
  }
  const { url, anonKey, serviceRoleKey } = (parsed ?? {}) as Record<string, unknown>;
  if (typeof url !== 'string' || typeof anonKey !== 'string' || anonKey === '') return null;
  // Only HTTPS: passwords and the service role key travel in these requests.
  if (!/^https:\/\/[^/\s]+/u.test(url)) return null;
  return {
    url,
    anonKey,
    ...(typeof serviceRoleKey === 'string' && serviceRoleKey !== '' ? { serviceRoleKey } : {}),
  };
}

export function hasVerifiedFactor(user: SupabaseUser): boolean {
  return (
    Array.isArray(user.factors) &&
    user.factors.some((f) => (f as { status?: unknown } | null)?.status === 'verified')
  );
}

export class SupabaseLookupError extends Error {
  override readonly name = 'SupabaseLookupError';
}

/**
 * The Supabase account with exactly this email (lowercase), or null when
 * there is none. Auth's admin API filters by a substring of the email
 * (`filter`, case-sensitive LIKE, with `_` and `%` as wildcards), so the
 * answer is narrowed to the exact address here. Any failure throws: the
 * callers fail closed.
 */
export async function findSupabaseUserByEmail(
  config: SupabaseAuthConfig,
  email: string,
  fetchImpl: typeof fetch,
  timeoutMs: number,
): Promise<SupabaseUser | null> {
  if (!config.serviceRoleKey) throw new SupabaseLookupError('No service role key');
  const base = config.url.replace(/\/+$/u, '');
  const wanted = email.trim().toLowerCase();
  const query = new URLSearchParams({ filter: wanted, page: '1', per_page: '50' });
  let response: Response;
  try {
    response = await fetchImpl(`${base}/auth/v1/admin/users?${query.toString()}`, {
      method: 'GET',
      headers: {
        apikey: config.serviceRoleKey,
        authorization: `Bearer ${config.serviceRoleKey}`,
      },
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (error) {
    throw new SupabaseLookupError('Supabase is unreachable', { cause: error });
  }
  if (!response.ok) throw new SupabaseLookupError(`Supabase answered ${response.status}`);
  const body = (await response.json().catch(() => null)) as { users?: unknown } | null;
  if (!body || !Array.isArray(body.users)) throw new SupabaseLookupError('Unexpected answer');
  const matches = (body.users as SupabaseUser[]).filter(
    (user) => typeof user.email === 'string' && user.email.toLowerCase() === wanted,
  );
  return matches[0] ?? null;
}

const secrets = new SecretsManagerClient({});

/**
 * A loader of the secret for a trigger: cached once it has values, so
 * filling the secret takes effect at once and a value read is not fetched
 * on every invocation.
 */
export function secretLoader(
  secretArn: string | undefined,
): () => Promise<SupabaseAuthConfig | null> {
  let cached: Promise<SupabaseAuthConfig | null> | undefined;
  return () => {
    cached ??= secrets
      .send(new GetSecretValueCommand({ SecretId: secretArn }))
      .then((s) => {
        const config = parseSupabaseSecret(s.SecretString);
        if (!config) cached = undefined;
        return config;
      })
      .catch((error: unknown) => {
        cached = undefined;
        console.error('Could not read the Supabase secret', (error as Error).name);
        throw error;
      });
    return cached;
  };
}
