import {
  AdminGetUserCommand,
  AdminUpdateUserAttributesCommand,
  ListUsersCommand,
  type CognitoIdentityProviderClient,
} from '@aws-sdk/client-cognito-identity-provider';
import { pendingPhoneLogin } from '../../../../packages/shared/src/phone-verification.ts';
import { APP_USER_ID_ATTRIBUTE, isUuid } from './claims.js';
import { findSupabaseUserByEmail, type SupabaseAuthConfig } from './supabase.js';

/**
 * The sign-in of an operator without an email follows their phone (X7).
 *
 * In Cognito they sign in with the synthetic email of their phone
 * (`528112345678@tel.transport.invalid`). Once Cognito verified another phone
 * of theirs (VerifyUserAttribute with the code of the SMS), the next token of
 * the account finds the two out of step and the pre token trigger changes the
 * email, with one AdminUpdateUserAttributes: before it the old number signs
 * in, after it the new one does, and never neither. A change that failed is
 * tried again with every token, so nothing has to remember it.
 *
 * The proof is `phone_number_verified` in the event Cognito itself sends. The
 * pool keeps the old phone until the new one is verified (keepOriginal), so a
 * phone somebody only typed never gets here.
 *
 * `preferred_username` is set to the platform user id in the same call. No
 * app client may write it and, unlike custom:app_user_id, it can be searched.
 * It tells that an account already left the number Supabase still has for it:
 * Migrate user must not bring that number back, and Pre sign-up must let its
 * next owner in.
 *
 * Nothing here logs a phone, an email or an id.
 */
export const MOVED_LOGIN_ATTRIBUTE = 'preferred_username';

type CognitoSend = Pick<CognitoIdentityProviderClient, 'send'>;

const nameOf = (error: unknown) => (error instanceof Error ? error.name : 'Error');
const TAKEN = new Set(['AliasExistsException', 'UsernameExistsException']);

/**
 * Cognito's username of the account with this platform id whose sign-in
 * changed to another phone, or null when it never did.
 */
export async function findMovedLogin(
  client: CognitoSend,
  userPoolId: string,
  userId: string,
  abortSignal: AbortSignal,
): Promise<string | null> {
  // The id goes inside a filter expression: only a uuid, never anything else.
  if (!isUuid(userId)) throw new Error('not a platform user id');
  const id = userId.toLowerCase();
  const { Users: users = [] } = await client.send(
    new ListUsersCommand({
      UserPoolId: userPoolId,
      Filter: `${MOVED_LOGIN_ATTRIBUTE} = "${id}"`,
    }),
    { abortSignal },
  );
  const own = users.find((user) =>
    user.Attributes?.some((a) => a.Name === APP_USER_ID_ATTRIBUTE && a.Value?.toLowerCase() === id),
  );
  return own?.Username ?? null;
}

export interface PhoneLoginAccount {
  userPoolId: string;
  /** Cognito's username (the event's `userName`). */
  username: string;
  /** The platform user id. */
  userId: string;
  /** The attributes Cognito sent in the event. */
  attributes: Readonly<Record<string, string>>;
}

export type PhoneLoginResult =
  | { status: 'unchanged' }
  | { status: 'moved'; email: string }
  /** Another account signs in with that phone. */
  | { status: 'taken' }
  /** It could not be checked or changed now: the next token tries again. */
  | { status: 'pending' };

export interface PhoneLoginDeps {
  client: CognitoSend;
  /** null while there is no Supabase to look at. */
  loadConfig: () => Promise<SupabaseAuthConfig | null>;
  fetch: typeof fetch;
  /** For all of it: Cognito waits 5 seconds for the trigger, and gives no token after that. */
  timeoutMs?: number;
}

export function createPhoneLoginMover(deps: PhoneLoginDeps) {
  const { client } = deps;
  const timeoutMs = deps.timeoutMs ?? 2500;

  async function move(
    { userPoolId, username, userId }: PhoneLoginAccount,
    target: string,
    abortSignal: AbortSignal,
  ): Promise<PhoneLoginResult> {
    // An operator who has not moved from Supabase yet has no account here.
    const config = await deps.loadConfig();
    if (config) {
      const other = await findSupabaseUserByEmail(config, target, deps.fetch, timeoutMs);
      if (other) {
        const id = typeof other.id === 'string' ? other.id.toLowerCase() : '';
        if (id !== userId && !(await findMovedLogin(client, userPoolId, id, abortSignal))) {
          return { status: 'taken' };
        }
      }
    }
    // Asked first because Cognito may hand an email over to the last account
    // that verified it instead of refusing.
    try {
      const holder = await client.send(
        new AdminGetUserCommand({ UserPoolId: userPoolId, Username: target }),
        { abortSignal },
      );
      if (holder.Username !== username) return { status: 'taken' };
    } catch (error) {
      if (nameOf(error) !== 'UserNotFoundException') throw error;
    }
    abortSignal.throwIfAborted();
    await client.send(
      new AdminUpdateUserAttributesCommand({
        UserPoolId: userPoolId,
        Username: username,
        UserAttributes: [
          { Name: 'email', Value: target },
          // Nobody can verify it (no mail gets there): without this it would
          // not work to sign in.
          { Name: 'email_verified', Value: 'true' },
          { Name: MOVED_LOGIN_ATTRIBUTE, Value: userId },
        ],
      }),
      { abortSignal },
    );
    return { status: 'moved', email: target };
  }

  /** Never throws and never takes longer than `timeoutMs`: a token is always issued. */
  return async (account: PhoneLoginAccount): Promise<PhoneLoginResult> => {
    const { attributes } = account;
    const target =
      attributes.email_verified === 'true' && attributes.phone_number_verified === 'true'
        ? pendingPhoneLogin(attributes.email?.trim(), attributes.phone_number)
        : null;
    if (!target) return { status: 'unchanged' };
    const signal = AbortSignal.timeout(timeoutMs);
    const late = new Promise<never>((_resolve, reject) => {
      signal.addEventListener('abort', () => reject(signal.reason as Error), { once: true });
    });
    try {
      return await Promise.race([move(account, target, signal), late]);
    } catch (error) {
      if (TAKEN.has(nameOf(error))) return { status: 'taken' };
      console.error('The sign-in could not follow the phone', nameOf(error));
      return { status: 'pending' };
    }
  };
}

export type PhoneLoginMover = ReturnType<typeof createPhoneLoginMover>;
