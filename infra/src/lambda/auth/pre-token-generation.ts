import {
  AdminGetUserCommand,
  CognitoIdentityProviderClient,
} from '@aws-sdk/client-cognito-identity-provider';
import { APP_USER_ID_ATTRIBUTE, APP_USER_ID_CLAIM, isUuid } from './claims.js';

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
 *   - `aal`: `aal2` only when the account has TOTP turned on. is_admin()
 *     demands it (D46). The event does not say whether this sign-in passed
 *     the second factor, so the trigger asks Cognito for the account's MFA
 *     settings: with TOTP on, Cognito asks for the code on every sign-in
 *     (the pool keeps no remembered devices), so a sign-in of that account
 *     always passed it. A refresh (TokenGeneration_RefreshTokens) does not
 *     ask for the code, so a refresh token issued before TOTP was turned on
 *     would also get aal2: enrolling therefore ends with GlobalSignOut,
 *     which revokes every earlier refresh token of the account
 *     (verifyTotpEnrollment in packages/shared/src/auth/cognito.ts); if that
 *     sign-out fails, TOTP is turned off again. Only refresh tokens from a
 *     sign-in with the code are left. The event carries nothing about the
 *     session being refreshed (no auth_time or origin_jti), so this trigger
 *     cannot tell the sessions apart itself.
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

export function createPreTokenHandler(lookupMfa: MfaSettingsLookup) {
  return async (event: PreTokenGenerationV2Event): Promise<PreTokenGenerationV2Event> => {
    const appUserId = platformUserId(event.request.userAttributes);

    let aal: 'aal1' | 'aal2' = 'aal1';
    try {
      const methods = await lookupMfa(event.userPoolId, event.userName);
      if (methods.includes('SOFTWARE_TOKEN_MFA')) aal = 'aal2';
    } catch (error) {
      // Only the error name: never the event (it carries the user's attributes).
      console.error('MFA settings lookup failed; issuing aal1', (error as Error).name);
    }

    event.response = {
      claimsAndScopeOverrideDetails: {
        idTokenGeneration: { claimsToAddOrOverride: { [APP_USER_ID_CLAIM]: appUserId } },
        accessTokenGeneration: {
          claimsToAddOrOverride: { role: 'authenticated', [APP_USER_ID_CLAIM]: appUserId, aal },
        },
      },
    };
    return event;
  };
}

const client = new CognitoIdentityProviderClient({});

export const handler = createPreTokenHandler(async (userPoolId, userName) => {
  const user = await client.send(
    new AdminGetUserCommand({ UserPoolId: userPoolId, Username: userName }),
  );
  return user.UserMFASettingList ?? [];
});
