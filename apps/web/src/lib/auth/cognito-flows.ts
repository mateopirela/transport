import 'server-only';

// Steps of the Cognito account flows (AWS12) that the Server Actions of
// actions.ts call after validating their forms. Not Server Actions
// themselves: nothing here is callable from the browser directly.
import {
  authErrors,
  CognitoAuthError,
  encodeSignupMetadata,
  type CodeDelivery,
  type SignupMetadata,
} from '@transport/shared';
import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';

import { authErrorMessage, authFailureState } from '../auth-errors';
import type { FormState } from '../forms';
import { paths, safeNextPath } from '../routing';
import { cognitoAccess } from './cognito';
import {
  COGNITO_COOKIES,
  cookieOptions,
  encodePending,
  RECOVERY_MAX_AGE_SECONDS,
  SIGN_UP_MAX_AGE_SECONDS,
} from './cognito-cookies';

const notConfigured: FormState = { error: authErrors.notConfigured };
const secure = () => process.env.NODE_ENV === 'production';

/** "u***@e***" as Cognito masks it, or the email itself when it does not say. */
function shownDestination(delivery: CodeDelivery | null, email: string): string {
  return delivery?.destination ?? email;
}

/**
 * Creates the account in Cognito with the sign-up's metadata and sends the
 * person to type the email code. Called by signUp and signUpCoordinator.
 */
export async function signUpWithCognito(
  input: { email: string; password: string; fullName: string; metadata: SignupMetadata },
  entries: Record<string, string>,
  next?: string | null,
): Promise<FormState> {
  const access = await cognitoAccess();
  if (!access) return notConfigured;
  try {
    await access.client.signUp({
      email: input.email,
      password: input.password,
      fullName: input.fullName,
      // No phone_number: the code goes to the email; the phone is confirmed
      // by SMS afterwards (D15-E4), or not while the setting is off (W1).
      metadata: encodeSignupMetadata(input.metadata),
    });
  } catch (error) {
    return authFailureState(error as CognitoAuthError, entries);
  }
  (await cookies()).set(
    COGNITO_COOKIES.signUp,
    encodePending(input.email, safeNextPath(next)),
    cookieOptions(SIGN_UP_MAX_AGE_SECONDS, secure()),
  );
  redirect(paths.checkEmail);
}

/** A sign-in of an account that never typed its code: a new code, and its screen. */
export async function resumeCognitoSignUp(email: string, next: string | null): Promise<never> {
  const access = await cognitoAccess();
  await access?.client.resendSignUpCode(email).catch(() => undefined);
  (await cookies()).set(
    COGNITO_COOKIES.signUp,
    encodePending(email, next),
    cookieOptions(SIGN_UP_MAX_AGE_SECONDS, secure()),
  );
  redirect(paths.checkEmail);
}

/**
 * /recuperar with Cognito: asks for the code. An account still only in
 * Supabase is moved by the Migrate user trigger (AWS12) and gets the code
 * too. Unknown emails get the same answer (no account probing).
 */
export async function requestCognitoPasswordReset(email: string): Promise<FormState> {
  const access = await cognitoAccess();
  if (!access) return notConfigured;
  let delivery: CodeDelivery | null = null;
  try {
    delivery = await access.client.requestPasswordReset(email);
  } catch (error) {
    const type = error instanceof CognitoAuthError ? error.cognitoType : '';
    // No account, or one the trigger refused: answered like a sent code.
    const silent = [
      'UserNotFoundException',
      'UserLambdaValidationException',
      'InvalidParameterException',
    ];
    if (!silent.includes(type)) return { error: authErrorMessage(error as CognitoAuthError) };
  }
  (await cookies()).set(
    COGNITO_COOKIES.recovery,
    encodePending(email, null, shownDestination(delivery, email), delivery?.medium === 'SMS'),
    cookieOptions(RECOVERY_MAX_AGE_SECONDS, secure()),
  );
  redirect(paths.recoveryCode);
}
