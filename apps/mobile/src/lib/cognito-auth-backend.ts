import { CognitoAuthError, type CognitoClient, type CognitoSessionStore } from '@transport/shared';

import type { AuthBackend } from './auth';

// The app's access flows on Amazon Cognito (AWS7, AUTH_BACKEND=cognito):
// sign-in, sign-out and the phone code. Registration keeps going to
// Supabase until the cutover. What is data and not
// access (invitations, the company, the terms, profiles.phone) keeps going
// to the database through `data` (Supabase today, PostgREST on AWS with
// DATA_BACKEND=aws in AWS8).

interface Outcome {
  error: unknown;
}

const failure = (code: string, message: string): Outcome => ({
  error: new CognitoAuthError(code, code, 400, message),
});

/** Runs a Cognito step; a thrown error becomes `{ error }` like supabase-js answers. */
async function attempt(step: () => Promise<unknown>): Promise<Outcome> {
  try {
    await step();
    return { error: null };
  } catch (error) {
    return { error };
  }
}

export function createCognitoAuthBackend(deps: {
  cognito: CognitoClient;
  sessions: CognitoSessionStore;
  /** The backend that answers the data operations (createSupabaseAuthBackend). */
  data: AuthBackend;
}): AuthBackend {
  const { cognito, sessions, data } = deps;

  async function accessToken(): Promise<string> {
    const session = await sessions.current();
    if (!session) throw new CognitoAuthError('session_expired', 'NoSession', 401, 'Signed out');
    return session.accessToken;
  }

  return {
    async signIn(email, password) {
      try {
        const result = await cognito.signIn(email, password);
        if (result.kind === 'signed_in') {
          await sessions.save(result.session);
          return { error: null };
        }
        if (result.kind === 'totp_required') {
          // The staff with TOTP (admin, Logística) work in the web (D46).
          return failure('mfa_required', 'Second factor required');
        }
        return failure('password_reset_required', 'Password reset required');
      } catch (error) {
        return { error };
      }
    },

    // Registration stays on Supabase until the cutover (docs/release.md
    // §7.6): the account, its metadata and the confirmation link work as
    // today, and its first sign-in here moves it to Cognito (Migrate user)
    // with the same uuid. Creating it in Cognito now would leave a second
    // account that blocks that migration.
    signUp: (input) => data.signUp(input),
    exchangeCode: (code) => data.exchangeCode(code),

    async signOut() {
      await sessions.signOut();
      // The confirmation link (exchangeCode) can leave a Supabase session on
      // the device: drop it too.
      try {
        await data.signOut();
      } catch {
        // Nothing to drop, or offline: the Cognito session is already gone.
      }
      return { error: null };
    },

    acceptCoordinatorInvitation: (token) => data.acceptCoordinatorInvitation(token),
    redeemInvitation: (body) => data.redeemInvitation(body),
    registerCompany: (payload) => data.registerCompany(payload),
    acceptTerms: (version) => data.acceptTerms(version),
    updatePhone: (userId, phone) => data.updatePhone(userId, phone),

    // The pending company lives in the Supabase account's metadata.
    clearPendingCompany: () => data.clearPendingCompany(),

    sendPhoneCode: (phone) =>
      attempt(async () => cognito.sendPhoneCode(await accessToken(), phone)),

    verifyPhoneCode: (_phone, code) =>
      attempt(async () => cognito.verifyPhoneCode(await accessToken(), code)),
  };
}
