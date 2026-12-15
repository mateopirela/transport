import {
  CognitoAuthError,
  type CognitoClient,
  type CognitoSession,
  type CognitoSessionStore,
} from '@transport/shared';
import { describe, expect, it, vi } from 'vitest';

import type { AuthBackend } from './auth';
import { resolveMobileAuth } from './auth-config';
import { createCognitoAuthBackend } from './cognito-auth-backend';
import { toErrorKey } from './errors';

const SESSION: CognitoSession = {
  accessToken: 'access',
  idToken: 'id',
  refreshToken: 'refresh',
  expiresAt: 2_000,
  userId: '0b4f3c2a-1d2e-4f50-8a9b-0c1d2e3f4a5b',
  aal: 'aal1',
};

function setup(cognito: Partial<CognitoClient>, current: CognitoSession | null = SESSION) {
  const sessions = {
    save: vi.fn(async () => undefined),
    current: vi.fn(async () => current),
    signOut: vi.fn(async () => undefined),
  } as unknown as CognitoSessionStore;
  const data = {
    acceptCoordinatorInvitation: vi.fn(async () => ({ error: null })),
    redeemInvitation: vi.fn(async () => ({ error: null, kind: null })),
    registerCompany: vi.fn(async () => ({ error: null })),
    acceptTerms: vi.fn(async () => ({ error: null })),
    updatePhone: vi.fn(async () => ({ error: null })),
    signUp: vi.fn(async () => ({ error: null, hasSession: false })),
    exchangeCode: vi.fn(async () => ({ error: null })),
    signOut: vi.fn(async () => ({ error: null })),
    clearPendingCompany: vi.fn(async () => ({ error: null })),
  } as unknown as AuthBackend;
  const backend = createCognitoAuthBackend({
    cognito: cognito as CognitoClient,
    sessions,
    data,
  });
  return { backend, sessions, data };
}

const METADATA = {
  role: 'manager' as const,
  full_name: 'Ana Peña',
  phone: '+5218112345678',
  terms_version: '2026-11',
};

describe('Cognito auth backend (app)', () => {
  it('signs in and keeps the session', async () => {
    const signIn = vi.fn(async () => ({ kind: 'signed_in' as const, session: SESSION }));
    const { backend, sessions } = setup({ signIn });
    expect(await backend.signIn('ana@example.com', 'secreta123')).toEqual({ error: null });
    expect(signIn).toHaveBeenCalledWith('ana@example.com', 'secreta123');
    expect(sessions.save).toHaveBeenCalledWith(SESSION);
  });

  it('turns a wrong password into the usual message', async () => {
    const error = new CognitoAuthError('invalid_credentials', 'NotAuthorizedException', 400, 'x');
    const { backend, sessions } = setup({
      signIn: async () => {
        throw error;
      },
    });
    const outcome = await backend.signIn('ana@example.com', 'mala');
    expect(outcome.error).toBe(error);
    expect(toErrorKey(outcome.error)).toBe(toErrorKey({ code: 'invalid_credentials' }));
    expect(sessions.save).not.toHaveBeenCalled();
  });

  it('refuses TOTP and password-reset sign-ins without a session', async () => {
    const totp = setup({
      signIn: async () => ({ kind: 'totp_required' as const, challenge: 'c', username: 'u' }),
    });
    expect((await totp.backend.signIn('a@b.co', 'x')).error).toMatchObject({
      code: 'mfa_required',
    });
    expect(totp.sessions.save).not.toHaveBeenCalled();
    expect(toErrorKey((await totp.backend.signIn('a@b.co', 'x')).error)).toBe('mfaRequired');
    const reset = setup({ signIn: async () => ({ kind: 'password_reset_required' as const }) });
    const outcome = await reset.backend.signIn('a@b.co', 'x');
    expect(outcome.error).toMatchObject({ code: 'password_reset_required' });
    expect(toErrorKey(outcome.error)).toBe('passwordResetRequired');
  });

  it('keeps registration and its confirmation link on Supabase until the cutover', async () => {
    const signUp = vi.fn();
    const { backend, data } = setup({ signUp });
    const input = {
      email: 'ana@example.com',
      password: 'secreta123',
      redirectTo: 'transport://auth/callback',
      metadata: METADATA,
    };
    expect(await backend.signUp(input)).toEqual({ error: null, hasSession: false });
    expect(data.signUp).toHaveBeenCalledWith(input);
    expect(signUp).not.toHaveBeenCalled();
    expect(await backend.exchangeCode('code')).toEqual({ error: null });
    expect(data.exchangeCode).toHaveBeenCalledWith('code');
  });

  it('signs out of Cognito and drops any Supabase session left on the device', async () => {
    const { backend, sessions, data } = setup({});
    expect(await backend.signOut()).toEqual({ error: null });
    expect(sessions.signOut).toHaveBeenCalled();
    expect(data.signOut).toHaveBeenCalled();
  });

  it('sends and checks the phone code with the access token', async () => {
    const sendPhoneCode = vi.fn(async () => ({ medium: 'SMS' as const, destination: null }));
    const verifyPhoneCode = vi.fn(async () => undefined);
    const { backend } = setup({ sendPhoneCode, verifyPhoneCode });
    expect(await backend.sendPhoneCode('+5218112345678')).toEqual({ error: null });
    expect(sendPhoneCode).toHaveBeenCalledWith('access', '+5218112345678');
    expect(await backend.verifyPhoneCode('+5218112345678', '123456')).toEqual({ error: null });
    expect(verifyPhoneCode).toHaveBeenCalledWith('access', '123456');
  });

  it('needs a session for the phone code', async () => {
    const sendPhoneCode = vi.fn();
    const { backend } = setup({ sendPhoneCode }, null);
    expect((await backend.sendPhoneCode('+5218112345678')).error).toMatchObject({
      code: 'session_expired',
    });
    expect(sendPhoneCode).not.toHaveBeenCalled();
  });

  it('leaves the data operations to the database and refuses links', async () => {
    const { backend, data } = setup({});
    await backend.acceptTerms('2026-11');
    await backend.registerCompany({} as never);
    await backend.acceptCoordinatorInvitation('t');
    await backend.updatePhone('u', '+5218112345678');
    await backend.redeemInvitation({ token: 't', password: 'p' });
    expect(data.acceptTerms).toHaveBeenCalledWith('2026-11');
    expect(data.registerCompany).toHaveBeenCalled();
    expect(data.acceptCoordinatorInvitation).toHaveBeenCalledWith('t');
    expect(data.updatePhone).toHaveBeenCalledWith('u', '+5218112345678');
    expect(data.redeemInvitation).toHaveBeenCalled();
    expect(await backend.clearPendingCompany()).toEqual({ error: null });
    expect(data.clearPendingCompany).toHaveBeenCalled();
  });
});

describe('resolveMobileAuth', () => {
  const pool = {
    EXPO_PUBLIC_COGNITO_REGION: 'us-east-1',
    EXPO_PUBLIC_COGNITO_CLIENT_ID: 'abcdefghijklmnopqrstuvwxyz',
  };

  it('keeps Supabase by default', () => {
    expect(resolveMobileAuth({})).toEqual({ backend: 'supabase', problem: null });
    expect(resolveMobileAuth({ ...pool, EXPO_PUBLIC_AUTH_BACKEND: 'supabase' })).toEqual({
      backend: 'supabase',
      problem: null,
    });
  });

  it('uses Cognito only with its settings', () => {
    expect(resolveMobileAuth({ ...pool, EXPO_PUBLIC_AUTH_BACKEND: 'cognito' })).toEqual({
      backend: 'cognito',
      settings: { region: 'us-east-1', clientId: 'abcdefghijklmnopqrstuvwxyz' },
    });
    const missing = resolveMobileAuth({ EXPO_PUBLIC_AUTH_BACKEND: 'cognito' });
    expect(missing.backend).toBe('supabase');
    expect(missing).toMatchObject({ problem: expect.stringContaining('EXPO_PUBLIC_COGNITO') });
  });
});

describe('Cognito account flows in the app (AWS12)', () => {
  function flows(
    cognito: Partial<CognitoClient>,
    sync = vi.fn(async (_session: CognitoSession): Promise<{ error: unknown }> => ({
      error: null,
    })),
  ) {
    const sessions = {
      save: vi.fn(async () => undefined),
      current: vi.fn(async () => SESSION),
      refreshNow: vi.fn(async () => ({ ...SESSION, accessToken: 'fresh' })),
      signOut: vi.fn(async () => undefined),
    } as unknown as CognitoSessionStore;
    const data = {
      signUp: vi.fn(async () => ({ error: null, hasSession: true })),
      clearPendingCompany: vi.fn(async () => ({ error: null })),
    } as unknown as AuthBackend;
    const backend = createCognitoAuthBackend({
      cognito: cognito as CognitoClient,
      sessions,
      data,
      accountFlows: true,
      sync,
    });
    return { backend, sessions, data, sync };
  }

  it('registers in Cognito with the metadata and asks for the email code', async () => {
    const signUp = vi.fn(async () => ({
      confirmed: false,
      delivery: { medium: 'EMAIL' as const, destination: null },
    }));
    const { backend, data } = flows({ signUp });
    const outcome = await backend.signUp({
      email: 'ana@example.com',
      password: 'secreta123',
      redirectTo: 'x',
      metadata: METADATA,
    });
    expect(outcome).toEqual({ error: null, hasSession: false });
    expect(data.signUp).not.toHaveBeenCalled();
    expect(signUp).toHaveBeenCalledWith({
      email: 'ana@example.com',
      password: 'secreta123',
      fullName: 'Ana Peña',
      metadata: JSON.stringify(METADATA),
    });
    expect(backend.confirmSignUpCode).toBeTypeOf('function');
  });

  it('confirms the code and sends another', async () => {
    const confirmSignUp = vi.fn(async () => undefined);
    const resendSignUpCode = vi.fn(async () => ({ medium: 'EMAIL' as const, destination: null }));
    const { backend } = flows({ confirmSignUp, resendSignUpCode });
    expect(await backend.confirmSignUpCode?.('ana@example.com', '123456')).toEqual({
      error: null,
    });
    expect(confirmSignUp).toHaveBeenCalledWith('ana@example.com', '123456');
    expect(await backend.resendSignUpCode?.('ana@example.com')).toEqual({ error: null });
  });

  it('tells Postgres about the account before it keeps the session', async () => {
    const signIn = vi.fn(async () => ({ kind: 'signed_in' as const, session: SESSION }));
    const { backend, sessions, sync } = flows({ signIn });
    expect(await backend.signIn('ana@example.com', 'secreta123')).toEqual({ error: null });
    expect(sync).toHaveBeenCalledWith(SESSION);
    expect(sessions.save).toHaveBeenCalledWith(SESSION);
  });

  it('does not keep a session Postgres could not take', async () => {
    const signIn = vi.fn(async () => ({ kind: 'signed_in' as const, session: SESSION }));
    const revoke = vi.fn(async () => undefined);
    const failure = { code: '23505', message: 'account conflict' };
    const { backend, sessions } = flows(
      { signIn, revoke },
      vi.fn(async (_session: CognitoSession): Promise<{ error: unknown }> => ({ error: failure })),
    );
    expect(await backend.signIn('ana@example.com', 'secreta123')).toEqual({ error: failure });
    expect(sessions.save).not.toHaveBeenCalled();
    expect(revoke).toHaveBeenCalledWith('refresh');
  });

  it('brings a confirmed phone to Postgres with a new token', async () => {
    const verifyPhoneCode = vi.fn(async () => undefined);
    const { backend, sync, sessions } = flows({ verifyPhoneCode });
    expect(await backend.verifyPhoneCode('+5218112345678', '123456')).toEqual({ error: null });
    expect(sessions.refreshNow).toHaveBeenCalled();
    expect(sync).toHaveBeenCalledWith(expect.objectContaining({ accessToken: 'fresh' }));
  });

  it('finishes a change of the phone an operator signs in with (X7)', async () => {
    const jwt = (claims: object) => `h.${btoa(JSON.stringify(claims))}.s`;
    const phone = '+528110000099';
    const old = { app_email: '528110000013@tel.transport.invalid', app_phone: phone };
    const verifyPhoneCode = vi.fn(async () => undefined);
    const attributes: Record<string, string> = {};
    const getUser = vi.fn(async () => ({ mfa: [], attributes }));
    const { backend, data, sync, sessions } = flows({ verifyPhoneCode, getUser });
    const next = (claims: object) => ({ ...SESSION, accessToken: jwt(claims) });

    // Verified, but the sign-in did not follow: said so, and not given as done.
    vi.mocked(sessions.refreshNow).mockResolvedValueOnce(next(old));
    expect(await backend.verifyPhoneCode(phone, '123456')).toMatchObject({
      error: { code: 'phone_login_pending' },
    });
    vi.mocked(sessions.refreshNow).mockResolvedValueOnce(
      next({ ...old, app_phone_login: 'taken' }),
    );
    expect(await backend.verifyPhoneCode(phone, '123456')).toMatchObject({
      error: { code: 'phone_login_taken' },
    });
    expect(sync).not.toHaveBeenCalled();

    // The refresh fails after Cognito took the code: the saved token still has
    // the old phone, and the retry does not spend the code again.
    vi.mocked(sessions.refreshNow).mockRejectedValueOnce(new Error('offline'));
    expect((await backend.verifyPhoneCode(phone, '123456')).error).toBeTruthy();
    Object.assign(attributes, { phone_number: phone, phone_number_verified: 'true' });
    verifyPhoneCode.mockClear();
    const done = next({ ...old, app_email: '528110000099@tel.transport.invalid' });
    vi.mocked(sessions.refreshNow).mockResolvedValueOnce(done);
    expect(await backend.verifyPhoneCode(phone, '123456')).toEqual({ error: null });
    expect(verifyPhoneCode).not.toHaveBeenCalled();
    expect(sync).toHaveBeenCalledWith(done);

    // Postgres did not take the phone: another account had confirmed it.
    data.phoneConfirmed = vi.fn(async () => false);
    vi.mocked(sessions.refreshNow).mockResolvedValueOnce(done);
    expect(await backend.verifyPhoneCode(phone, '123456')).toMatchObject({
      error: { code: 'phone_exists' },
    });
  });

  it('drops the pending company from custom:signup once registered', async () => {
    const updateSignupMetadata = vi.fn(async () => undefined);
    const { backend, data } = flows({ updateSignupMetadata });
    expect(await backend.clearPendingCompany()).toEqual({ error: null });
    expect(updateSignupMetadata).toHaveBeenCalledWith('access', '{}');
    expect(data.clearPendingCompany).not.toHaveBeenCalled();
  });
});
