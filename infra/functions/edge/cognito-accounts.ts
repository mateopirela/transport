// The accounts of invited operators in the Cognito user pool (AWS22), for
// supabase/functions/redeem-invitation/cognito-redeem.ts. The admin API with
// the function's own role: six actions, on our pool only
// (INVITED_ACCOUNT_ACTIONS in functions-stack.ts).
//
// Accounts are found by email and, from then on, named by Cognito's own
// username: the pool signs people in with email or phone, so it generates one
// (a uuid) that no other account ever gets. Deleting by it can never reach an
// account that took the same email later.
//
// Nothing here logs. An error carries the operation and Cognito's exception
// name, never its message (it can name the user) nor the request.

import {
  AdminCreateUserCommand,
  AdminDeleteUserCommand,
  AdminDisableUserCommand,
  AdminEnableUserCommand,
  AdminGetUserCommand,
  AdminSetUserPasswordCommand,
  AdminUserGlobalSignOutCommand,
  CognitoIdentityProviderClient,
  type AttributeType,
} from '@aws-sdk/client-cognito-identity-provider';
import {
  AccountError,
  type AccountErrorReason,
  type InvitedAccounts,
} from '../../../supabase/functions/redeem-invitation/cognito-redeem.ts';
import { APP_USER_ID_ATTRIBUTE } from '../../src/lambda/auth/claims.js';
import { ACCOUNT_IN_SUPABASE } from '../../src/lambda/auth/account-in-supabase.js';
import { findMovedLogin } from '../../src/lambda/auth/phone-login.js';
import { INVITED_OPERATOR_FLOW, INVITED_OPERATOR_METADATA_KEY } from './invited-operator.ts';

/** The part of the SDK client this uses (a fake in the tests). */
export type CognitoSend = Pick<CognitoIdentityProviderClient, 'send'>;

/** Cognito's answer; AdminCreateUser also waits for the Pre sign-up trigger. */
const TIMEOUT_MS = 5000;
const CREATE_TIMEOUT_MS = 12_000;

const USER_POOL_ID = /^[a-z]{2}(?:-[a-z]+)+-\d_[A-Za-z0-9]{1,64}$/u;

function nameOf(error: unknown): string {
  return error instanceof Error ? error.name : 'Error';
}

function reasonOf(error: unknown): AccountErrorReason {
  switch (nameOf(error)) {
    case 'UsernameExistsException':
    case 'AliasExistsException':
      return 'exists';
    case 'UserLambdaValidationException':
      return (error as Error).message.includes(ACCOUNT_IN_SUPABASE) ? 'in_supabase' : 'unavailable';
    case 'InvalidPasswordException':
    case 'PasswordHistoryPolicyViolationException':
      return 'password_rejected';
    default:
      return 'unavailable';
  }
}

const attribute = (attributes: AttributeType[] | undefined, name: string) =>
  attributes?.find((a) => a.Name === name)?.Value || undefined;

export function createInvitedAccounts(client: CognitoSend, userPoolId: string): InvitedAccounts {
  async function run<T>(operation: string, call: () => Promise<T>): Promise<T> {
    try {
      return await call();
    } catch (error) {
      throw new AccountError(reasonOf(error), `${operation} failed (${nameOf(error)})`);
    }
  }
  const within = (ms: number) => ({ abortSignal: AbortSignal.timeout(ms) });

  return {
    find: (email) =>
      run('AdminGetUser', async () => {
        let user;
        try {
          user = await client.send(
            new AdminGetUserCommand({ UserPoolId: userPoolId, Username: email }),
            within(TIMEOUT_MS),
          );
        } catch (error) {
          if (nameOf(error) === 'UserNotFoundException') return null;
          throw error;
        }
        // The id of its tokens, as the pre token trigger decides it (AWS7).
        const userId =
          attribute(user.UserAttributes, APP_USER_ID_ATTRIBUTE) ??
          attribute(user.UserAttributes, 'sub');
        if (!user.Username || !userId || !user.UserCreateDate) throw new Error('IncompleteAnswer');
        return {
          username: user.Username,
          userId: userId.toLowerCase(),
          createdAt: user.UserCreateDate.getTime(),
        };
      }),

    findMoved: (userId) =>
      run('ListUsers', () =>
        findMovedLogin(client, userPoolId, userId, AbortSignal.timeout(TIMEOUT_MS)),
      ),

    create: ({ email, userId, fullName, checkSupabase }) =>
      run('AdminCreateUser', async () => {
        const answer = await client.send(
          new AdminCreateUserCommand({
            UserPoolId: userPoolId,
            Username: email,
            // No message and no temporary password: Cognito makes one up and
            // tells nobody, so the account is closed until setPassword.
            MessageAction: 'SUPPRESS',
            UserAttributes: [
              { Name: 'email', Value: email },
              // So the email works to sign in. The synthetic one of a phone
              // receives no mail; any other was confirmed in Supabase.
              { Name: 'email_verified', Value: 'true' },
              { Name: APP_USER_ID_ATTRIBUTE, Value: userId },
              ...(fullName ? [{ Name: 'name', Value: fullName }] : []),
            ],
            ...(checkSupabase
              ? { ClientMetadata: { [INVITED_OPERATOR_METADATA_KEY]: INVITED_OPERATOR_FLOW } }
              : {}),
          }),
          within(CREATE_TIMEOUT_MS),
        );
        if (!answer.User?.Username) throw new Error('IncompleteAnswer');
        return answer.User.Username;
      }),

    setPassword: (username, password) =>
      run('AdminSetUserPassword', async () => {
        await client.send(
          new AdminSetUserPasswordCommand({
            UserPoolId: userPoolId,
            Username: username,
            Password: password,
            Permanent: true,
          }),
          within(TIMEOUT_MS),
        );
      }),

    signOutEverywhere: (username) =>
      run('AdminUserGlobalSignOut', async () => {
        await client.send(
          new AdminUserGlobalSignOutCommand({ UserPoolId: userPoolId, Username: username }),
          within(TIMEOUT_MS),
        );
      }),

    remove: (username) =>
      run('AdminDeleteUser', async () => {
        try {
          await client.send(
            new AdminDeleteUserCommand({ UserPoolId: userPoolId, Username: username }),
            within(TIMEOUT_MS),
          );
        } catch (error) {
          if (nameOf(error) !== 'UserNotFoundException') throw error;
        }
      }),
  };
}

/** Why a staff account operation was refused or failed. */
export type StaffAccountErrorReason = 'forbidden' | 'unavailable';

export class StaffAccountError extends Error {
  constructor(
    readonly reason: StaffAccountErrorReason,
    message: string,
  ) {
    super(message);
    this.name = 'StaffAccountError';
  }
}

/**
 * Who asks. `isLogisticsLead` must come from the database (is_logistics_lead()
 * evaluated with the caller's own token), never from the request body.
 */
export interface StaffCaller {
  isLogisticsLead: boolean;
}

export interface StaffAccountControl {
  /** Disables the account in Cognito and revokes every session it has. */
  deactivate(caller: StaffCaller, username: string): Promise<void>;
  /** Lets the account sign in again (it starts with no sessions). */
  reactivate(caller: StaffCaller, username: string): Promise<void>;
  /** Revokes every session without disabling the account. */
  signOutEverywhere(caller: StaffCaller, username: string): Promise<void>;
}

/**
 * The deactivation of a logistics employee on the AWS side. Only a lead can
 * call it. The account is disabled first, so no new tokens can be issued, and
 * then every refresh token is revoked; the database state (RLS) already
 * rejects the user at once. A missing account counts as done: there is
 * nothing left to close.
 *
 * The function's role needs cognito-idp:AdminDisableUser and AdminEnableUser
 * on our pool, next to the actions of INVITED_ACCOUNT_ACTIONS.
 */
export function createStaffAccountControl(
  client: CognitoSend,
  userPoolId: string,
): StaffAccountControl {
  const within = (ms: number) => ({ abortSignal: AbortSignal.timeout(ms) });

  function requireLead(caller: StaffCaller): void {
    if (caller.isLogisticsLead !== true) {
      throw new StaffAccountError('forbidden', 'Only a logistics lead can manage staff accounts');
    }
  }

  async function run(operation: string, call: () => Promise<unknown>): Promise<void> {
    try {
      await call();
    } catch (error) {
      if (nameOf(error) === 'UserNotFoundException') return;
      throw new StaffAccountError('unavailable', `${operation} failed (${nameOf(error)})`);
    }
  }

  const signOut = (username: string) =>
    run('AdminUserGlobalSignOut', () =>
      client.send(
        new AdminUserGlobalSignOutCommand({ UserPoolId: userPoolId, Username: username }),
        within(TIMEOUT_MS),
      ),
    );

  return {
    async deactivate(caller, username) {
      requireLead(caller);
      await run('AdminDisableUser', () =>
        client.send(
          new AdminDisableUserCommand({ UserPoolId: userPoolId, Username: username }),
          within(TIMEOUT_MS),
        ),
      );
      await signOut(username);
    },

    async reactivate(caller, username) {
      requireLead(caller);
      await run('AdminEnableUser', () =>
        client.send(
          new AdminEnableUserCommand({ UserPoolId: userPoolId, Username: username }),
          within(TIMEOUT_MS),
        ),
      );
    },

    async signOutEverywhere(caller, username) {
      requireLead(caller);
      await signOut(username);
    },
  };
}

/** From the variable CDK sets (never a secret: runtime.ts); null without it. */
export function staffAccountControlFromEnv(
  env: Readonly<Record<string, string | undefined>>,
  region: string,
): StaffAccountControl | null {
  const userPoolId = env.COGNITO_USER_POOL_ID ?? '';
  if (!USER_POOL_ID.test(userPoolId)) return null;
  return createStaffAccountControl(
    new CognitoIdentityProviderClient({ region, maxAttempts: 2 }),
    userPoolId,
  );
}

/** From the variable CDK sets (never a secret: runtime.ts); null without it. */
export function invitedAccountsFromEnv(
  env: Readonly<Record<string, string | undefined>>,
  region: string,
): InvitedAccounts | null {
  const userPoolId = env.COGNITO_USER_POOL_ID ?? '';
  if (!USER_POOL_ID.test(userPoolId)) return null;
  return createInvitedAccounts(
    new CognitoIdentityProviderClient({ region, maxAttempts: 2 }),
    userPoolId,
  );
}
