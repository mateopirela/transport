import {
  CognitoAuthError,
  encodeSignupMetadata,
  isPhoneAlreadyVerified,
  phoneLoginProblem,
  signupMetadataFromIdToken,
  withoutPendingCompany,
  type CognitoClient,
  type CognitoSession,
  type CognitoSessionStore,
} from '@transport/shared';

import type { AuthBackend } from './auth';

// The app's access flows on Amazon Cognito (AWS7, AUTH_BACKEND=cognito):
// sign-in, sign-out and the phone code. With the data on AWS too (AWS12,
// `accountFlows`) the registration is Cognito's as well: the email gets a
// 6-digit code typed in the app, the sign-up's metadata waits in
// custom:signup, and every sign-in and confirmed phone reaches Postgres
// through `sync` (public.cognito_sync_account). With the data on Supabase
// the registration keeps going to Supabase. What is data and not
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
  /** AWS12: registration and its code on Cognito (the data on AWS too). */
  accountFlows?: boolean;
  /** AWS12: tells Postgres about the account of a new session (cognito_sync_account). */
  sync?: (session: CognitoSession) => PromiseLike<{ error: unknown }>;
}): AuthBackend {
  const { cognito, sessions, data, accountFlows = false } = deps;
  const sync = deps.sync ?? (async () => ({ error: null }));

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
          // Postgres first: the screens read the profile as soon as the
          // session is saved. Without it the sign-in does not go on.
          const synced = await sync(result.session);
          if (synced.error) {
            await cognito.revoke(result.session.refreshToken).catch(() => undefined);
            return { error: synced.error };
          }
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

    // With the data on Supabase, registration stays there (docs/release.md
    // §7.6): its first sign-in here moves it to Cognito (Migrate user) with
    // the same uuid. With the data on AWS (AWS12) it is Cognito's; the Pre
    // sign-up trigger refuses an email Supabase still has, so no second
    // account blocks that migration.
    async signUp(input) {
      if (!accountFlows) return data.signUp(input);
      try {
        await cognito.signUp({
          email: input.email,
          password: input.password,
          fullName: input.metadata.full_name,
          // The email gets the code; the phone is confirmed afterwards (D15-E4).
          metadata: encodeSignupMetadata(input.metadata),
        });
        return { error: null, hasSession: false };
      } catch (error) {
        return { error, hasSession: false };
      }
    },

    ...(accountFlows
      ? {
          confirmSignUpCode: (email: string, code: string) =>
            attempt(() => cognito.confirmSignUp(email, code)),
          resendSignUpCode: (email: string) => attempt(() => cognito.resendSignUpCode(email)),
        }
      : {}),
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

    // The pending company lives in the Supabase account's metadata, or in
    // custom:signup with the registration on Cognito (AWS12).
    clearPendingCompany: () =>
      accountFlows
        ? attempt(async () => {
            const session = await sessions.current();
            if (!session) return;
            const metadata = signupMetadataFromIdToken(session.idToken);
            await cognito.updateSignupMetadata(
              session.accessToken,
              withoutPendingCompany(metadata),
            );
          })
        : data.clearPendingCompany(),

    sendPhoneCode: (phone) =>
      attempt(async () => cognito.sendPhoneCode(await accessToken(), phone)),

    verifyPhoneCode: (phone, code) =>
      attempt(async () => {
        const token = await accessToken();
        // Already verified: an earlier try that stopped after this step (X7).
        if (!(await isPhoneAlreadyVerified(cognito, token, phone))) {
          await cognito.verifyPhoneCode(token, code);
        }
        if (!accountFlows) return;
        // A new token carries the verified phone; then Postgres takes it.
        const fresh = await sessions.refreshNow();
        if (!fresh) throw new CognitoAuthError('session_expired', 'NoSession', 401, 'Signed out');
        // X7: an operator without an email now signs in with this phone, or not yet.
        const problem = phoneLoginProblem(fresh.accessToken);
        if (problem)
          throw new CognitoAuthError(problem, problem, 409, 'The sign-in did not change');
        const synced = await sync(fresh);
        if (synced.error) throw synced.error;
        // Postgres did not take it: another account, one that has not moved
        // from Supabase, had confirmed that phone.
        if ((await data.phoneConfirmed?.()) === false) {
          throw new CognitoAuthError('phone_exists', 'PhoneTaken', 409, 'Phone of another account');
        }
      }),
  };
}
