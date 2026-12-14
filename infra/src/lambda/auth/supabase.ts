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

/** Accounts per page of Auth's admin API, and pages read before giving up. */
const LOOKUP_PAGE_SIZE = 100;
const LOOKUP_MAX_PAGES = 10;

/**
 * The Supabase account with exactly this email (lowercase), or null when
 * there is none. Auth's admin API filters by a substring of the email
 * (`filter`, a LIKE where `_` and `%` match anything), so it can answer with
 * more accounts than the one wanted, and the exact address is picked here.
 * Every page is read until one comes back short, all within `timeoutMs`
 * (the trigger's budget): an exact match on a later page is never missed.
 * Any failure throws, and so do more pages than LOOKUP_MAX_PAGES: the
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
  const signal = AbortSignal.timeout(timeoutMs);
  for (let page = 1; page <= LOOKUP_MAX_PAGES; page += 1) {
    const query = new URLSearchParams({
      filter: wanted,
      page: String(page),
      per_page: String(LOOKUP_PAGE_SIZE),
    });
    let response: Response;
    try {
      response = await fetchImpl(`${base}/auth/v1/admin/users?${query.toString()}`, {
        method: 'GET',
        headers: {
          apikey: config.serviceRoleKey,
          authorization: `Bearer ${config.serviceRoleKey}`,
        },
        signal,
      });
    } catch (error) {
      throw new SupabaseLookupError('Supabase is unreachable', { cause: error });
    }
    if (!response.ok) throw new SupabaseLookupError(`Supabase answered ${response.status}`);
    const body = (await response.json().catch(() => null)) as { users?: unknown } | null;
    if (!body || !Array.isArray(body.users)) throw new SupabaseLookupError('Unexpected answer');
    const users = body.users as SupabaseUser[];
    const match = users.find(
      (user) => typeof user.email === 'string' && user.email.toLowerCase() === wanted,
    );
    if (match) return match;
    if (users.length < LOOKUP_PAGE_SIZE) return null;
  }
  throw new SupabaseLookupError('Too many partial matches');
}

const secrets = new SecretsManagerClient({});

/** How long a warm Lambda keeps the values it read (see secretLoader). */
export const SECRET_TTL_MS = 5 * 60 * 1000;

/**
 * A loader of the secret for a trigger. Values are kept for SECRET_TTL_MS so
 * the secret is not fetched on every invocation, and then read again: when
 * the secret is emptied at the shutdown of Supabase (runbook §7), every warm
 * Lambda stops looking at Supabase within that time, and none keeps a key
 * that was revoked. An empty secret or a failed read is never kept.
 */
export function secretLoader(
  secretArn: string | undefined,
  options: {
    read?: () => Promise<string | undefined>;
    now?: () => number;
    ttlMs?: number;
  } = {},
): () => Promise<SupabaseAuthConfig | null> {
  const read =
    options.read ??
    (async () =>
      (await secrets.send(new GetSecretValueCommand({ SecretId: secretArn }))).SecretString);
  const now = options.now ?? Date.now;
  const ttlMs = options.ttlMs ?? SECRET_TTL_MS;
  let cached: Promise<SupabaseAuthConfig | null> | undefined;
  let readAt = 0;
  return () => {
    if (cached && now() - readAt >= ttlMs) cached = undefined;
    if (!cached) {
      readAt = now();
      cached = read()
        .then((value) => {
          const config = parseSupabaseSecret(value);
          if (!config) cached = undefined;
          return config;
        })
        .catch((error: unknown) => {
          cached = undefined;
          console.error('Could not read the Supabase secret', (error as Error).name);
          throw error;
        });
    }
    return cached;
  };
}
