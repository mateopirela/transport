import { CognitoIdentityProviderClient } from '@aws-sdk/client-cognito-identity-provider';
import { isPhoneAuthEmail } from '../../../../packages/shared/src/phone.ts';
import { pendingPhoneLogin } from '../../../../packages/shared/src/phone-verification.ts';
import { APP_USER_ID_ATTRIBUTE, isUuid } from './claims.js';
import { findMovedLogin } from './phone-login.js';
import {
  findSupabaseUserByEmail,
  hasVerifiedFactor,
  secretLoader,
  type SupabaseAuthConfig,
  type SupabaseUser,
} from './supabase.js';

export { parseSupabaseSecret, type SupabaseAuthConfig } from './supabase.js';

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
 * Password recovery (AWS12): when someone asks Cognito for a recovery code
 * and their account is still only in Supabase, Cognito calls this function
 * with `UserMigration_ForgotPassword` and no password. The account is looked
 * up with Supabase Auth's admin API (service role key) and created in
 * Cognito with its uuid and its confirmed email; Cognito then sends the
 * recovery code to that email and the person sets a new password. Only an
 * email Supabase confirmed is used: the code must go to the owner.
 *
 * Refused, so the person keeps using Supabase or an administrator steps in:
 *   - a wrong password, or any answer of Supabase other than a session;
 *   - a recovery for an account Supabase does not have, or whose email it
 *     never confirmed, or without the service role key;
 *   - accounts with a second factor (the admin and Logística, D46): Cognito
 *     would create them without TOTP and whoever knows the password could
 *     enroll their own. They are moved by hand (docs/release.md §7.6);
 *   - the old number of an operator without an email who already signs in
 *     here with another one (X7): Supabase still has it with the same
 *     password, and moving it would bring the number back.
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

export interface MigrateUserDeps {
  /** null while the secret has no values (the trigger then refuses everyone). */
  loadConfig: () => Promise<SupabaseAuthConfig | null>;
  fetch: typeof fetch;
  /** Whether the account with this platform id changed its phone sign-in here (X7). */
  hasMovedLogin: (userPoolId: string, userId: string) => Promise<boolean>;
  /** Cognito waits 5 seconds for a trigger; Supabase gets less than that. */
  timeoutMs?: number;
}

const E164 = /^\+[1-9]\d{7,14}$/u;
const EMAIL = /^[^\s@]+@[^\s@]+$/u;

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
  // X7: here a verified phone is what an operator without an email signs in
  // with. Supabase changes that sign-in itself when a code proved the phone,
  // so one that does not match was marked as confirmed without a code.
  const phoneConfirmed =
    confirmed(user.phone_confirmed_at) && pendingPhoneLogin(email, phone) === null;
  if ('phone' in login) {
    if (phone !== login.phone) throw new Error('Supabase returned another account');
    attributes.phone_number = phone;
    attributes.phone_number_verified = phoneConfirmed ? 'true' : 'false';
  } else if (phone && phoneConfirmed) {
    attributes.phone_number = phone;
    attributes.phone_number_verified = 'true';
  }
  return attributes;
}

export function createMigrateUserHandler(deps: MigrateUserDeps) {
  const timeoutMs = deps.timeoutMs ?? 3500;

  async function refuseMovedLogin(event: MigrateUserEvent, user: SupabaseUser): Promise<void> {
    if (typeof user.email !== 'string' || !isPhoneAuthEmail(user.email)) return;
    let moved: boolean;
    try {
      if (!event.userPoolId || typeof user.id !== 'string') throw new Error('Incomplete account');
      moved = await deps.hasMovedLogin(event.userPoolId, user.id);
    } catch (error) {
      console.warn('The phone sign-in could not be checked', (error as Error).name);
      throw new Error('Bad credentials', { cause: error });
    }
    if (moved) throw new Error('Bad credentials');
  }

  async function forgotPassword(event: MigrateUserEvent): Promise<MigrateUserEvent> {
    const login = loginOf(event.userName);
    // Recovery is by email (the forms ask for one).
    if (!login || !('email' in login)) throw new Error('Unknown account');
    const config = await deps.loadConfig();
    if (!config) throw new Error('Migration is not configured');
    let user: SupabaseUser | null;
    try {
      user = await findSupabaseUserByEmail(config, login.email, deps.fetch, timeoutMs);
    } catch (error) {
      console.warn('Supabase lookup failed', (error as Error).name);
      throw new Error('Unknown account', { cause: error });
    }
    // The same answer for every refusal (no account enumeration).
    if (!user || !confirmed(user.email_confirmed_at)) throw new Error('Unknown account');
    if (hasVerifiedFactor(user)) {
      throw new Error('Accounts with a second factor are moved by an administrator');
    }
    await refuseMovedLogin(event, user);
    event.response.userAttributes = attributesOf(login, user);
    event.response.messageAction = 'SUPPRESS';
    event.response.forceAliasCreation = false;
    return event;
  }

  return async (event: MigrateUserEvent): Promise<MigrateUserEvent> => {
    if (event.triggerSource === 'UserMigration_ForgotPassword') return forgotPassword(event);
    if (event.triggerSource !== 'UserMigration_Authentication') {
      throw new Error('Accounts move to Cognito only at sign-in or recovery');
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

    await refuseMovedLogin(event, user);

    const attributes = attributesOf(login, user);
    event.response.userAttributes = attributes;
    // The password Supabase just accepted keeps working, even if it predates
    // the current policy: asking for a new one here would send the person to
    // a recovery flow the apps still run on Supabase until the cutover.
    event.response.finalUserStatus = 'CONFIRMED';
    event.response.messageAction = 'SUPPRESS';
    event.response.forceAliasCreation = false;
    return event;
  };
}

const cognito = new CognitoIdentityProviderClient({});

export const handler = createMigrateUserHandler({
  hasMovedLogin: async (userPoolId, userId) =>
    (await findMovedLogin(cognito, userPoolId, userId, AbortSignal.timeout(1000))) !== null,
  fetch: (...args) => fetch(...args),
  loadConfig: secretLoader(process.env.SUPABASE_SECRET_ARN),
});
