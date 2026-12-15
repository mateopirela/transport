import {
  AdminGetUserCommand,
  CognitoIdentityProviderClient,
} from '@aws-sdk/client-cognito-identity-provider';
import { PHONE_LOGIN_CLAIM } from '../../../../packages/shared/src/phone-verification.ts';
import {
  APP_EMAIL_CLAIM,
  APP_PHONE_CLAIM,
  APP_USER_ID_ATTRIBUTE,
  APP_USER_ID_CLAIM,
  isUuid,
} from './claims.js';
import { createPhoneLoginMover, type PhoneLoginMover } from './phone-login.js';
import { secretLoader } from './supabase.js';

/**
 * Pre token generation trigger, event version 2 (AWS7, docs/plan-aws.md §3.1).
 *
 * Adds to the access token what PostgREST and the compatibility layer of
 * AWS5 read:
 *   - `role` = `authenticated`: PostgREST switches to that database role.
 *     Never the role of the platform (client, Gerente, admin…), which keeps
 *     coming from the tables as today.
 *   - `app_user_id`: the platform user id auth.uid() returns. Migrated
 *     accounts keep their Supabase uuid (custom:app_user_id); accounts
 *     created in Cognito use their `sub`, which is also a random uuid.
 *   - `aal`: `aal2` only for a token from a sign-in (not a refresh) of an
 *     account whose only MFA method is TOTP (with SMS MFA also on, the
 *     sign-in may have used SMS). is_admin() demands it (D46). The event
 *     does not say whether this sign-in passed the second factor, so the
 *     trigger asks Cognito for the account's MFA settings: with TOTP on,
 *     Cognito asks for the code on every sign-in (the pool keeps no
 *     remembered devices), so such a sign-in passed it. A refresh
 *     (TokenGeneration_RefreshTokens) asks for no code and its event carries
 *     nothing about the session (no auth_time or origin_jti), so a refresh
 *     token issued before TOTP was turned on cannot be told apart: refreshed
 *     tokens are always `aal1`, and the staff sign in again with the code
 *     when their access token (1 hour) expires.
 *   - `app_email` and `app_phone` (AWS12): the account's email and phone,
 *     each only when Cognito verified it. public.cognito_sync_account
 *     (infra/postgres/compat/09_cognito_accounts.sql) writes them into
 *     auth.users, so Postgres learns of a new account and of a confirmed
 *     phone from claims Cognito signed, never from what the app sends.
 *
 * Before that, an operator without an email whose verified phone is another
 * one starts signing in with it (X7, phone-login.ts): `app_email` is then the
 * new one. When another account has it, `app_phone_login` = `taken` says so to
 * the apps, only for their message.
 *
 * Any doubt fails closed: no valid id means no token, and a failed lookup
 * means `aal1`.
 */

export interface PreTokenGenerationV2Event {
  version: string;
  triggerSource: string;
  region: string;
  userPoolId: string;
  userName: string;
  callerContext: { awsSdkVersion?: string; clientId: string };
  request: {
    userAttributes: Record<string, string>;
    scopes?: string[];
    groupConfiguration?: unknown;
    clientMetadata?: Record<string, string>;
  };
  response: {
    claimsAndScopeOverrideDetails?: {
      idTokenGeneration?: { claimsToAddOrOverride?: Record<string, unknown> };
      accessTokenGeneration?: { claimsToAddOrOverride?: Record<string, unknown> };
    } | null;
  };
}

/** The MFA methods turned on for an account (AdminGetUser UserMFASettingList). */
export type MfaSettingsLookup = (
  userPoolId: string,
  userName: string,
) => Promise<readonly string[]>;

/** The platform user id of the account, or an error: never a token without one. */
export function platformUserId(attributes: Record<string, string>): string {
  const migrated = attributes[APP_USER_ID_ATTRIBUTE];
  const id = migrated !== undefined && migrated !== '' ? migrated : attributes.sub;
  if (!isUuid(id)) throw new Error('The account has no valid platform user id');
  return id.toLowerCase();
}

const E164 = /^\+[1-9]\d{7,14}$/u;

/** The email and phone Cognito verified, as claims of the access token (AWS12). */
export function verifiedContact(attributes: Record<string, string>): Record<string, string> {
  const claims: Record<string, string> = {};
  const email = attributes.email?.trim().toLowerCase();
  if (attributes.email_verified === 'true' && email && /^[^\s@]+@[^\s@]+$/u.test(email)) {
    claims[APP_EMAIL_CLAIM] = email;
  }
  const phone = attributes.phone_number?.trim();
  if (attributes.phone_number_verified === 'true' && phone && E164.test(phone)) {
    claims[APP_PHONE_CLAIM] = phone;
  }
  return claims;
}

/**
 * Token sources that come from a sign-in where Cognito asked for the TOTP
 * code of an account that has it on. Refreshes, new-password challenges and
 * device sign-ins are always aal1.
 */
export const AAL2_SOURCES: ReadonlySet<string> = new Set(['TokenGeneration_Authentication']);

export function createPreTokenHandler(
  lookupMfa: MfaSettingsLookup,
  movePhoneLogin: PhoneLoginMover = async () => ({ status: 'unchanged' }),
) {
  return async (event: PreTokenGenerationV2Event): Promise<PreTokenGenerationV2Event> => {
    const appUserId = platformUserId(event.request.userAttributes);

    let aal: 'aal1' | 'aal2' = 'aal1';
    if (AAL2_SOURCES.has(event.triggerSource)) {
      try {
        const methods = await lookupMfa(event.userPoolId, event.userName);
        // TOTP must be the only method: with SMS MFA also on, the sign-in may
        // have answered an SMS code instead, and the event does not say which.
        if (methods.includes('SOFTWARE_TOKEN_MFA') && methods.length === 1) aal = 'aal2';
      } catch (error) {
        // Only the error name: never the event (it carries the user's attributes).
        console.error('MFA settings lookup failed; issuing aal1', (error as Error).name);
      }
    }

    const { userAttributes } = event.request;
    const login = await movePhoneLogin({
      userPoolId: event.userPoolId,
      username: event.userName,
      userId: appUserId,
      attributes: userAttributes,
    });
    const contact = verifiedContact(
      login.status === 'moved' ? { ...userAttributes, email: login.email } : userAttributes,
    );

    event.response = {
      claimsAndScopeOverrideDetails: {
        idTokenGeneration: { claimsToAddOrOverride: { [APP_USER_ID_CLAIM]: appUserId } },
        accessTokenGeneration: {
          claimsToAddOrOverride: {
            role: 'authenticated',
            [APP_USER_ID_CLAIM]: appUserId,
            aal,
            ...contact,
            ...(login.status === 'taken' ? { [PHONE_LOGIN_CLAIM]: 'taken' } : {}),
          },
        },
      },
    };
    return event;
  };
}

const client = new CognitoIdentityProviderClient({});

export const handler = createPreTokenHandler(
  async (userPoolId, userName) => {
    const user = await client.send(
      new AdminGetUserCommand({ UserPoolId: userPoolId, Username: userName }),
    );
    return user.UserMFASettingList ?? [];
  },
  createPhoneLoginMover({
    client,
    fetch: (...args) => fetch(...args),
    loadConfig: secretLoader(process.env.SUPABASE_SECRET_ARN),
  }),
);
