import type {
  CarrierSignUpKind,
  CompanyRegistrationValues,
  MobileErrorKey,
  PhoneVerificationError,
  RedeemableKind,
  RegistrationSignUpValues,
} from '@transport/shared';
import {
  companyFromSignUp,
  PENDING_COMPANY_KEY,
  phoneAuthEmail,
  phoneVerificationError,
  registerCompanyPayload,
  TERMS_VERSION,
} from '@transport/shared';

import { isFinalInvitationError, toErrorKey } from './errors';

// Authentication flows of the app, written against a narrow backend so they
// can be tested without React Native. The wiring to Supabase lives in
// ./auth-backend.ts.

interface Outcome {
  error: unknown;
}

export interface AuthBackend {
  /** Supabase signInWithPassword; `email` may be the synthetic one of a phone (G2). */
  signIn(email: string, password: string): PromiseLike<Outcome>;
  /** Supabase signUp; `hasSession` is false while the e-mail awaits confirmation. */
  signUp(input: {
    email: string;
    password: string;
    redirectTo: string;
    metadata: {
      role: 'manager' | 'coordinator';
      full_name: string;
      phone: string;
      /** What a Gerente registers (company or hombre-camión); only a hint for the form. */
      pending_company_kind?: CarrierSignUpKind;
      /**
       * The company of the sign-up (D42, R2), registered once the email is
       * confirmed and there is a session (registerPendingCompany). Never a password.
       */
      [PENDING_COMPANY_KEY]?: CompanyRegistrationValues;
      /** The version of the terms accepted with the checkbox (I1, TERMS_VERSION). */
      terms_version: string;
    };
  }): PromiseLike<Outcome & { hasSession: boolean }>;
  signOut(): PromiseLike<Outcome>;
  exchangeCode(code: string): PromiseLike<Outcome>;
  /** accept_coordinator_invitation (G1b). */
  acceptCoordinatorInvitation(token: string): PromiseLike<Outcome>;
  /** The Edge Function redeem-invitation (G2); `error` carries its JSON answer. */
  redeemInvitation(body: {
    token: string;
    password: string;
    fullName?: string;
    phone?: string;
    email?: string;
    /** The version of the terms accepted with the checkbox (I1). */
    termsVersion?: string;
  }): PromiseLike<Outcome & { kind: RedeemableKind | null }>;
  /** accept_terms (I1): the signed-in account accepts a version of the terms. */
  acceptTerms(version: string): PromiseLike<Outcome>;
  /** register_company (G2). */
  registerCompany(payload: ReturnType<typeof registerCompanyPayload>): PromiseLike<Outcome>;
  /** Drops the company saved at sign-up from the user metadata, once registered. */
  clearPendingCompany(): PromiseLike<Outcome>;
  /** profiles.phone of the signed-in user (G2, "Completa tu teléfono"). */
  updatePhone(userId: string, phone: string): PromiseLike<Outcome>;
  /** D15-E4: auth.updateUser({ phone }) texts a code to it; again sends another. */
  sendPhoneCode(phone: string): PromiseLike<Outcome>;
  /** D15-E4: auth.verifyOtp of type phone_change with the code of the SMS. */
  verifyPhoneCode(phone: string, code: string): PromiseLike<Outcome>;
  /** X7: whether Postgres has the phone of the account as confirmed; null when it cannot tell. */
  phoneConfirmed?(): Promise<boolean | null>;
  /** AWS12, Cognito: the 6-digit code of the sign-up email (absent with Supabase's link). */
  confirmSignUpCode?(email: string, code: string): PromiseLike<Outcome>;
  /** AWS12, Cognito: another sign-up code. */
  resendSignUpCode?(email: string): PromiseLike<Outcome>;
}

export interface PendingInvitationStore {
  get(): Promise<string | null>;
  set(token: string): Promise<void>;
  clear(): Promise<void>;
}

export type Result<T = void> = { ok: true; value: T } | { ok: false; error: MobileErrorKey };

const ok = <T>(value: T): Result<T> => ({ ok: true, value });
const fail = (error: unknown): Result<never> => ({ ok: false, error: toErrorKey(error) });

export type PhoneResult = { ok: true } | { ok: false; error: PhoneVerificationError };

/** A phone step (D15-E4): its own errors, never a message of Supabase Auth. */
async function phoneAction(action: () => PromiseLike<Outcome>): Promise<PhoneResult> {
  try {
    const { error } = await action();
    return error
      ? { ok: false, error: phoneVerificationError(error as { code?: string; status?: number }) }
      : { ok: true };
  } catch {
    return { ok: false, error: 'generic' };
  }
}

/** Runs an action so that a thrown error (e.g. SecureStore) becomes a handled result. */
async function guarded<T>(action: () => Promise<Result<T>>): Promise<Result<T>> {
  try {
    return await action();
  } catch (error) {
    return fail(error);
  }
}

export type SignUpOutcome = 'signed_in' | 'check_email';

/** Outcome of accepting the stored invitation; `token` lets the UI offer a retry. */
export interface PendingAcceptance {
  token: string;
  result: Result;
}

export function createAuthActions(
  backend: AuthBackend,
  pending: PendingInvitationStore,
  { redirectTo }: { redirectTo: string },
) {
  /** Forgets the stored token; a storage failure must not block the caller. */
  const forgetPending = () => pending.clear().catch(() => undefined);

  function acceptCoordinatorInvitation(token: string): Promise<Result> {
    return guarded(async () => {
      const { error } = await backend.acceptCoordinatorInvitation(token);
      if (!error) {
        await forgetPending();
        return ok(undefined);
      }
      const key = toErrorKey(error);
      // Links that can never succeed are dropped so they are not retried forever.
      if (isFinalInvitationError(key)) await forgetPending();
      return { ok: false, error: key };
    });
  }

  return {
    /** "Correo o teléfono": `email` is already the Auth email (signInSchema resolves it). */
    signIn(email: string, password: string): Promise<Result> {
      return guarded(async () => {
        const { error } = await backend.signIn(email, password);
        return error ? fail(error) : ok(undefined);
      });
    },

    /**
     * A carrier company or a hombre-camión (D13), in the two steps of D42:
     * the account and the company's fiscal data. The company travels in the
     * user metadata (as on the web) and is registered once the email is
     * confirmed and there is a session (registerPendingCompany, company.tsx).
     */
    signUpCarrier(
      values: RegistrationSignUpValues & { kind: CarrierSignUpKind; address: string },
    ): Promise<Result<SignUpOutcome>> {
      return guarded(async () => {
        // A previous, unfinished sign-up by link must not leak into this account.
        await pending.clear();
        const { error, hasSession } = await backend.signUp({
          email: values.email,
          password: values.password,
          redirectTo,
          metadata: {
            role: 'manager',
            full_name: values.fullName,
            phone: values.phone,
            pending_company_kind: values.kind,
            terms_version: TERMS_VERSION,
            [PENDING_COMPANY_KEY]: { ...companyFromSignUp(values), address: values.address },
          },
        });
        if (error) return fail(error);
        return ok(hasSession ? 'signed_in' : 'check_email');
      });
    },

    /**
     * Coordinator sign-up from an invitation link (G1b). The token is stored
     * before the account is created so it survives the e-mail confirmation;
     * it is accepted as soon as there is a session (acceptPendingInvitation).
     */
    signUpCoordinator(input: {
      token: string;
      email: string;
      password: string;
      fullName: string;
      phone: string;
    }): Promise<Result<SignUpOutcome>> {
      return guarded(async () => {
        await pending.set(input.token);
        const { error, hasSession } = await backend.signUp({
          email: input.email,
          password: input.password,
          redirectTo,
          metadata: {
            role: 'coordinator',
            full_name: input.fullName,
            phone: input.phone,
            terms_version: TERMS_VERSION,
          },
        });
        if (error) {
          await forgetPending();
          return fail(error);
        }
        return ok(hasSession ? 'signed_in' : 'check_email');
      });
    },

    acceptCoordinatorInvitation,

    /**
     * Keeps an invitation token for a coordinator who already has an account:
     * it is accepted on the invitation screen right after signing in.
     */
    rememberInvitation(token: string): Promise<Result> {
      return guarded(async () => {
        await pending.set(token);
        return ok(undefined);
      });
    },

    /** The stored invitation token, if any (without accepting it). */
    pendingInvitation(): Promise<string | null> {
      return pending.get().catch(() => null);
    },

    /**
     * Accepts the stored invitation, if any. Null when there is none (or it
     * cannot be read). The token is returned so the screen can offer a retry
     * after a transient failure, such as no connection.
     */
    async acceptPendingInvitation(): Promise<PendingAcceptance | null> {
      const token = await pending.get().catch(() => null);
      return token ? { token, result: await acceptCoordinatorInvitation(token) } : null;
    },

    /**
     * Operator by phone (D15-E1): the Edge Function creates the account and
     * links it; then the operator signs in with the synthetic email of the
     * phone. A failed sign-in after a successful redemption is reported as
     * such (the account exists; the sign-in screen works with the phone).
     */
    redeemOperatorInvitation(input: {
      token: string;
      fullName: string;
      phone: string;
      password: string;
      email?: string | undefined;
    }): Promise<Result<'signed_in' | 'redeemed'>> {
      return guarded(async () => {
        await forgetPending();
        const { error } = await backend.redeemInvitation({
          token: input.token,
          fullName: input.fullName,
          phone: input.phone,
          password: input.password,
          ...(input.email ? { email: input.email } : {}),
          termsVersion: TERMS_VERSION,
        });
        if (error) return fail(error);
        const signedIn = await backend.signIn(phoneAuthEmail(input.phone), input.password);
        return ok(signedIn.error ? 'redeemed' : 'signed_in');
      });
    },

    /**
     * I1: the signed-in account accepts the current version of the terms (a
     * new one, or an account from before I1). The forms that create an
     * account carry it in the sign-up instead.
     */
    acceptTerms(): Promise<Result> {
      return guarded(async () => {
        const { error } = await backend.acceptTerms(TERMS_VERSION);
        return error ? fail(error) : ok(undefined);
      });
    },

    /** Access reset (D15-E1): the new password of the operator the link names. */
    redeemAccessReset(input: { token: string; password: string }): Promise<Result> {
      return guarded(async () => {
        const { error } = await backend.redeemInvitation(input);
        return error ? fail(error) : ok(undefined);
      });
    },

    /** Whether the sign-up is confirmed with a code typed in the app (AWS12, Cognito). */
    usesSignUpCode: typeof backend.confirmSignUpCode === 'function',

    /** AWS12: the code of the sign-up email; then the person signs in. */
    confirmSignUpCode(email: string, code: string): Promise<Result> {
      return guarded(async () => {
        if (!backend.confirmSignUpCode) return { ok: false, error: 'unknown' };
        const { error } = await backend.confirmSignUpCode(email, code);
        return error ? fail(error) : ok(undefined);
      });
    },

    /** AWS12: another sign-up code. */
    resendSignUpCode(email: string): Promise<Result> {
      return guarded(async () => {
        if (!backend.resendSignUpCode) return { ok: false, error: 'unknown' };
        const { error } = await backend.resendSignUpCode(email);
        return error ? fail(error) : ok(undefined);
      });
    },

    completeEmailConfirmation(code: string): Promise<Result> {
      return guarded(async () => {
        const { error } = await backend.exchangeCode(code);
        return error ? fail(error) : ok(undefined);
      });
    },

    /** register_company (G2): shipper, carrier or owner_operator with the fiscal data. */
    registerCompany(values: CompanyRegistrationValues): Promise<Result> {
      return guarded(async () => {
        const { error } = await backend.registerCompany(registerCompanyPayload(values));
        return error ? fail(error) : ok(undefined);
      });
    },

    /**
     * Registers the company saved at sign-up (D42) and then drops it from the
     * metadata. Dropping it is best effort: a stale copy is harmless, since
     * register_company refuses a second company.
     */
    registerPendingCompany(values: CompanyRegistrationValues): Promise<Result> {
      return guarded(async () => {
        const { error } = await backend.registerCompany(registerCompanyPayload(values));
        if (error) return fail(error);
        await Promise.resolve(backend.clearPendingCompany()).catch(() => undefined);
        return ok(undefined);
      });
    },

    /** "Completa tu teléfono" (G2): accounts from before the phone was required. */
    savePhone(userId: string, phone: string): Promise<Result> {
      return guarded(async () => {
        const { error } = await backend.updatePhone(userId, phone);
        return error ? fail(error) : ok(undefined);
      });
    },

    /** Texts a code to the phone of the profile, or another one (D15-E4). */
    sendPhoneCode(phone: string): Promise<PhoneResult> {
      return phoneAction(() => backend.sendPhoneCode(phone));
    },

    /** Confirms the phone with the code of the SMS (D15-E4). */
    verifyPhoneCode(phone: string, code: string): Promise<PhoneResult> {
      return phoneAction(() => backend.verifyPhoneCode(phone, code));
    },

    /**
     * Forgets any pending token and signs out. The sign-out always runs, even if
     * clearing the token fails; the backend drops the local session even when
     * the server call fails.
     */
    async signOut(): Promise<void> {
      await forgetPending();
      await Promise.resolve(backend.signOut()).catch(() => undefined);
    },
  };
}

export type AuthActions = ReturnType<typeof createAuthActions>;
