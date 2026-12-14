import { GetSecretValueCommand, SecretsManagerClient } from '@aws-sdk/client-secrets-manager';
import { APP_USER_ID_ATTRIBUTE, isUuid } from './claims.js';

/**
 * Migrate user trigger (AWS7, docs/plan-aws.md §3 and §7, "Contraseñas").
 *
 * Supabase does not export password hashes Cognito can read, so each account
 * moves the first time its owner signs in to Cognito with the password they
 * already have: Cognito calls this function, which checks the email (or
 * phone) and password against Supabase Auth's token endpoint and, if they
 * are right, answers with the account's attributes and its Supabase uuid
 * (custom:app_user_id). Cognito then creates the account with that password.
 * Nothing is migrated in bulk.
 *
 * Refused, so the person keeps using Supabase or an administrator steps in:
 *   - a wrong password, or any answer of Supabase other than a session;
 *   - the forgot-password flow (there is no password to check);
 *   - accounts with a second factor (the admin and Logística, D46): Cognito
 *     would create them without TOTP and whoever knows the password could
 *     enroll their own. They are moved by hand (docs/release.md §7.6).
 *
 * The password, the tokens and the event are never logged.
 */

export interface MigrateUserEvent {
  version?: string;
  triggerSource: string;
  region?: string;
  userPoolId?: string;
  userName: string;
  callerContext?: { clientId?: string };
  request: {
    password?: string;
    validationData?: Record<string, string>;
    clientMetadata?: Record<string, string>;
  };
  response: {
    userAttributes?: Record<string, string>;
    finalUserStatus?: 'CONFIRMED' | 'RESET_REQUIRED';
    messageAction?: 'SUPPRESS' | 'RESEND';
    desiredDeliveryMediums?: string[];
    forceAliasCreation?: boolean;
    enableSMSMFA?: boolean;
  };
}

/** Supabase project of the accounts (URL and the public anon key). */
export interface SupabaseAuthConfig {
  url: string;
  anonKey: string;
}

export interface MigrateUserDeps {
  /** null while the secret has no values (the trigger then refuses everyone). */
  loadConfig: () => Promise<SupabaseAuthConfig | null>;
  fetch: typeof fetch;
  /** Cognito waits 5 seconds for a trigger; Supabase gets less than that. */
  timeoutMs?: number;
}

/**
 * The password policy of new passwords (packages/shared/src/schemas/password.ts,
 * the same rule as supabase/config.toml): 8 to 72 characters with a letter and
 * a digit. Cognito does not apply its own policy to migrated passwords.
 */
export function meetsPasswordPolicy(password: string): boolean {
  return (
    password.length >= 8 && password.length <= 72 && /\p{L}/u.test(password) && /\d/u.test(password)
  );
}

/** Synthetic email of a phone-only operator (packages/shared/src/phone.ts). */
const PHONE_AUTH_EMAIL_DOMAIN = 'tel.transport.invalid';
const E164 = /^\+[1-9]\d{7,14}$/u;
const EMAIL = /^[^\s@]+@[^\s@]+$/u;

interface SupabaseUser {
  id?: unknown;
  email?: unknown;
  phone?: unknown;
  email_confirmed_at?: unknown;
  phone_confirmed_at?: unknown;
  factors?: unknown;
}

interface SupabaseSession {
  access_token?: unknown;
  user?: SupabaseUser;
}

/** What the sign-in field holds: an email (lowercased) or an E.164 phone. */
export function loginOf(userName: string): { email: string } | { phone: string } | null {
  const value = userName.trim();
  if (E164.test(value)) return { phone: value };
  if (EMAIL.test(value)) return { email: value.toLowerCase() };
  return null;
}

function hasVerifiedFactor(user: SupabaseUser): boolean {
  return (
    Array.isArray(user.factors) &&
    user.factors.some((f) => (f as { status?: unknown } | null)?.status === 'verified')
  );
}

const confirmed = (value: unknown): boolean => typeof value === 'string' && value !== '';

/** Supabase keeps phones without the plus sign. */
function e164(phone: unknown): string | null {
  if (typeof phone !== 'string' || phone === '') return null;
  const value = phone.startsWith('+') ? phone : `+${phone}`;
  return E164.test(value) ? value : null;
}

/** The Cognito attributes of a Supabase account. */
export function attributesOf(
  login: { email: string } | { phone: string },
  user: SupabaseUser,
): Record<string, string> {
  if (!isUuid(user.id)) throw new Error('Supabase returned an account without a valid id');
  const attributes: Record<string, string> = { [APP_USER_ID_ATTRIBUTE]: user.id.toLowerCase() };

  const email = typeof user.email === 'string' ? user.email.toLowerCase() : '';
  if ('email' in login) {
    // The username Cognito received must become the account's email.
    if (email !== login.email) throw new Error('Supabase returned another account');
    attributes.email = email;
    // Supabase only signs in confirmed emails; the synthetic one of an
    // operator is marked verified too, so it keeps working as a username.
    attributes.email_verified = 'true';
  } else if (email !== '' && confirmed(user.email_confirmed_at)) {
    attributes.email = email;
    attributes.email_verified = 'true';
  }

  const phone = e164(user.phone);
  if ('phone' in login) {
    if (phone !== login.phone) throw new Error('Supabase returned another account');
    attributes.phone_number = phone;
    attributes.phone_number_verified = confirmed(user.phone_confirmed_at) ? 'true' : 'false';
  } else if (phone && confirmed(user.phone_confirmed_at)) {
    attributes.phone_number = phone;
    attributes.phone_number_verified = 'true';
  }
  return attributes;
}

/**
 * Whether Cognito can send this account a reset code: a real verified email
 * or a verified phone. Without one, a weak password is kept (CONFIRMED) so
 * the person is not locked out; with one, they must set a new password.
 */
function canReset(attributes: Record<string, string>): boolean {
  const realEmail =
    attributes.email_verified === 'true' &&
    !String(attributes.email).endsWith(`@${PHONE_AUTH_EMAIL_DOMAIN}`);
  return realEmail || attributes.phone_number_verified === 'true';
}

export function createMigrateUserHandler(deps: MigrateUserDeps) {
  const timeoutMs = deps.timeoutMs ?? 3500;

  return async (event: MigrateUserEvent): Promise<MigrateUserEvent> => {
    if (event.triggerSource !== 'UserMigration_Authentication') {
      throw new Error('Accounts move to Cognito only at sign-in');
    }
    const password = event.request.password;
    const login = loginOf(event.userName);
    if (!password || !login) throw new Error('Bad credentials');

    const config = await deps.loadConfig();
    if (!config) throw new Error('Migration is not configured');

    const base = config.url.replace(/\/+$/u, '');
    let session: SupabaseSession;
    try {
      const response = await deps.fetch(`${base}/auth/v1/token?grant_type=password`, {
        method: 'POST',
        headers: { apikey: config.anonKey, 'content-type': 'application/json' },
        body: JSON.stringify({ ...login, password }),
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (!response.ok) throw new Error(`status ${response.status}`);
      session = (await response.json()) as SupabaseSession;
    } catch (error) {
      // The reason stays out of Cognito's answer (no account enumeration).
      console.warn('Supabase did not accept the sign-in', (error as Error).name);
      throw new Error('Bad credentials', { cause: error });
    }

    const user = session.user;
    if (!user) throw new Error('Bad credentials');
    if (typeof session.access_token === 'string') {
      // The check opened a Supabase session nobody uses: close it, best effort.
      await deps
        .fetch(`${base}/auth/v1/logout?scope=local`, {
          method: 'POST',
          headers: { apikey: config.anonKey, authorization: `Bearer ${session.access_token}` },
          signal: AbortSignal.timeout(1000),
        })
        .catch(() => undefined);
    }
    if (hasVerifiedFactor(user)) {
      throw new Error('Accounts with a second factor are moved by an administrator');
    }

    const attributes = attributesOf(login, user);
    event.response.userAttributes = attributes;
    event.response.finalUserStatus =
      meetsPasswordPolicy(password) || !canReset(attributes) ? 'CONFIRMED' : 'RESET_REQUIRED';
    event.response.messageAction = 'SUPPRESS';
    event.response.forceAliasCreation = false;
    return event;
  };
}

const secrets = new SecretsManagerClient({});
let cached: Promise<SupabaseAuthConfig | null> | undefined;

/** The values of the secret, or null while it has none ("not configured"). */
export function parseSupabaseSecret(value: string | undefined): SupabaseAuthConfig | null {
  if (!value) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(value);
  } catch {
    return null;
  }
  const { url, anonKey } = (parsed ?? {}) as { url?: unknown; anonKey?: unknown };
  if (typeof url !== 'string' || typeof anonKey !== 'string' || anonKey === '') return null;
  // Only HTTPS: the password travels in this request.
  if (!/^https:\/\/[^/\s]+/u.test(url)) return null;
  return { url, anonKey };
}

export const handler = createMigrateUserHandler({
  fetch: (...args) => fetch(...args),
  loadConfig: () => {
    cached ??= secrets
      .send(new GetSecretValueCommand({ SecretId: process.env.SUPABASE_SECRET_ARN }))
      .then((s) => {
        const config = parseSupabaseSecret(s.SecretString);
        // Not cached until it has values: filling the secret takes effect at once.
        if (!config) cached = undefined;
        return config;
      })
      .catch((error: unknown) => {
        cached = undefined;
        console.error('Could not read the Supabase secret', (error as Error).name);
        return null;
      });
    return cached;
  },
});
