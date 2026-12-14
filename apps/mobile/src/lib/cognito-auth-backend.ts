import { CognitoAuthError, type CognitoClient, type CognitoSessionStore } from '@transport/shared';

import type { AuthBackend } from './auth';

// The app's access flows on Amazon Cognito (AWS7, AUTH_BACKEND=cognito):
// sign-in, registration, sign-out and the phone code. What is data and not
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

    async signUp({ email, password, metadata }) {
      const outcome = await attempt(() =>
        cognito.signUp({ email, password, fullName: metadata.full_name, phone: metadata.phone }),
      );
      // Cognito emails a code; there is no session until it is confirmed.
      return { ...outcome, hasSession: false };
    },

    async signOut() {
      await sessions.signOut();
      return { error: null };
    },

    // Cognito confirms with codes, not with links that bring a PKCE code back.
    exchangeCode: async () => failure('unsupported', 'Links are not used with Cognito'),

    acceptCoordinatorInvitation: (token) => data.acceptCoordinatorInvitation(token),
    redeemInvitation: (body) => data.redeemInvitation(body),
    registerCompany: (payload) => data.registerCompany(payload),
    acceptTerms: (version) => data.acceptTerms(version),
    updatePhone: (userId, phone) => data.updatePhone(userId, phone),

    // Cognito keeps no free-form user metadata: nothing to clear.
    clearPendingCompany: async () => ({ error: null }),

    sendPhoneCode: (phone) =>
      attempt(async () => cognito.sendPhoneCode(await accessToken(), phone)),

    verifyPhoneCode: (_phone, code) =>
      attempt(async () => cognito.verifyPhoneCode(await accessToken(), code)),
  };
}
