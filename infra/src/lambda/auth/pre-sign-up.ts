import { CognitoIdentityProviderClient } from '@aws-sdk/client-cognito-identity-provider';
import { isPhoneAuthEmail } from '../../../../packages/shared/src/phone.ts';
import {
  INVITED_OPERATOR_FLOW,
  INVITED_OPERATOR_METADATA_KEY,
} from '../../../functions/edge/invited-operator.ts';
import { ACCOUNT_IN_SUPABASE } from './account-in-supabase.js';
import { findMovedLogin } from './phone-login.js';
import { findSupabaseUserByEmail, secretLoader, type SupabaseAuthConfig } from './supabase.js';

/**
 * Pre sign-up trigger (AWS12, docs/runbook-corte-aws.md §9).
 *
 * An account that still lives only in Supabase moves to Cognito the first
 * time its owner signs in (Migrate user, AWS7) or asks to recover the
 * password. If someone registered in Cognito with that email first, the
 * migration would find a second account with the same email and fail, and
 * the platform would have two accounts for one person. So a sign-up with an
 * email Supabase has is refused with ACCOUNT_IN_SUPABASE: the apps tell the
 * person to sign in (or recover the password) with the account they have.
 *
 *   - Self sign-ups (PreSignUp_SignUp) are checked, and the operators that
 *     redeem-invitation creates (AWS22: PreSignUp_AdminCreateUser with its
 *     mark in the client metadata, which needs AWS credentials to send).
 *     Other accounts an administrator creates (the staff in runbook §2
 *     step 6) pass: they are made on purpose.
 *   - An invited operator may take a number Supabase still has when its
 *     account already signs in here with another one (X7): numbers are
 *     recycled.
 *   - Nobody signs up with the synthetic email of a phone (AWS22): those
 *     accounts come only from an invitation, and one made by a stranger
 *     would hold the phone of a future operator.
 *   - While the secret has no values (before it is filled, or after it is
 *     emptied when Supabase is shut down, runbook §7) there is no Supabase
 *     to look at, and sign-ups pass.
 *   - With values but no service role key, or with Supabase unreachable or
 *     answering an error, the sign-up is refused (fail closed): letting it
 *     through could create the duplicate this trigger exists to prevent.
 *
 * Cognito returns the thrown message to the app as
 * UserLambdaValidationException ("PreSignUp failed with error …"). The
 * event, the email and the keys are never logged.
 */

export { ACCOUNT_IN_SUPABASE } from './account-in-supabase.js';

export interface PreSignUpEvent {
  version?: string;
  triggerSource: string;
  userPoolId?: string;
  userName: string;
  request: {
    userAttributes: Record<string, string>;
    validationData?: Record<string, string> | null;
    clientMetadata?: Record<string, string>;
  };
  response: {
    autoConfirmUser?: boolean;
    autoVerifyEmail?: boolean;
    autoVerifyPhone?: boolean;
  };
}

/** The check could not be made: the apps show a generic error and the person retries. */
export const SIGN_UP_UNAVAILABLE = 'SIGN_UP_UNAVAILABLE';

export interface PreSignUpDeps {
  loadConfig: () => Promise<SupabaseAuthConfig | null>;
  fetch: typeof fetch;
  /** Whether the account with this platform id changed its phone sign-in here (X7). */
  hasMovedLogin: (userPoolId: string, userId: string) => Promise<boolean>;
  /** Cognito waits 5 seconds for a trigger. */
  timeoutMs?: number;
}

export function createPreSignUpHandler(deps: PreSignUpDeps) {
  const timeoutMs = deps.timeoutMs ?? 3500;

  return async (event: PreSignUpEvent): Promise<PreSignUpEvent> => {
    const selfSignUp = event.triggerSource === 'PreSignUp_SignUp';
    const invitedOperator =
      event.triggerSource === 'PreSignUp_AdminCreateUser' &&
      event.request.clientMetadata?.[INVITED_OPERATOR_METADATA_KEY] === INVITED_OPERATOR_FLOW;
    if (!selfSignUp && !invitedOperator) return event;

    const email = (event.request.userAttributes.email ?? event.userName).trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+$/u.test(email)) throw new Error(SIGN_UP_UNAVAILABLE);
    if (selfSignUp && [email, event.userName.trim()].some(isPhoneAuthEmail)) {
      throw new Error(SIGN_UP_UNAVAILABLE);
    }

    let config: SupabaseAuthConfig | null;
    try {
      config = await deps.loadConfig();
    } catch {
      throw new Error(SIGN_UP_UNAVAILABLE);
    }
    if (!config) return event;

    try {
      const existing = await findSupabaseUserByEmail(config, email, deps.fetch, timeoutMs);
      if (existing) {
        const left =
          invitedOperator &&
          isPhoneAuthEmail(email) &&
          event.userPoolId !== undefined &&
          typeof existing.id === 'string' &&
          (await deps.hasMovedLogin(event.userPoolId, existing.id));
        if (!left) throw new Error(ACCOUNT_IN_SUPABASE);
      }
    } catch (error) {
      if ((error as Error).message === ACCOUNT_IN_SUPABASE) throw error;
      console.warn('The account lookup failed', (error as Error).name);
      throw new Error(SIGN_UP_UNAVAILABLE, { cause: error });
    }
    // Nothing is confirmed here: Cognito sends the email code as usual.
    return event;
  };
}

const cognito = new CognitoIdentityProviderClient({});

export const handler = createPreSignUpHandler({
  hasMovedLogin: async (userPoolId, userId) =>
    (await findMovedLogin(cognito, userPoolId, userId, AbortSignal.timeout(1000))) !== null,
  fetch: (...args) => fetch(...args),
  loadConfig: secretLoader(process.env.SUPABASE_SECRET_ARN),
});
