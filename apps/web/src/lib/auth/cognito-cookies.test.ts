import {
  authErrors,
  isAccountLockedError,
  toCognitoAuthError,
  type CognitoSession,
} from '@transport/shared';
import { describe, expect, it } from 'vitest';

import { authErrorMessage } from '../auth-errors';
import { secondFactorErrorMessage } from './second-factor-errors';
import {
  CHALLENGE_MAX_AGE_SECONDS,
  decodePending,
  encodePending,
  cookieOptions,
  decodeChallenge,
  encodeChallenge,
  joinSession,
  SESSION_MAX_AGE_SECONDS,
  splitSession,
} from './cognito-cookies';

const SESSION: CognitoSession = {
  accessToken: 'a'.repeat(1200),
  idToken: 'i'.repeat(1200),
  refreshToken: 'r'.repeat(1800),
  expiresAt: 2_000,
  userId: '0b4f3c2a-1d2e-4f50-8a9b-0c1d2e3f4a5b',
  aal: 'aal2',
};

describe('Cognito session cookies (web)', () => {
  it('splits a session into two cookies under the 4 KB limit, without the ID token', () => {
    const parts = splitSession(JSON.stringify(SESSION));
    expect(parts).not.toBeNull();
    expect(parts?.refresh).toBe(SESSION.refreshToken);
    expect(parts?.session).not.toContain('iiii');
    expect(parts?.session.length).toBeLessThan(4000);
    expect(parts?.refresh.length).toBeLessThan(4000);
    const joined = JSON.parse(
      joinSession(parts?.session, parts?.refresh) ?? '{}',
    ) as CognitoSession;
    expect(joined).toEqual({ ...SESSION, idToken: '' });
  });

  it('treats a missing or broken cookie as no session', () => {
    expect(joinSession(undefined, 'r')).toBeNull();
    expect(joinSession('{}', undefined)).toBeNull();
    expect(joinSession('{bad', 'r')).toBeNull();
    expect(splitSession('{bad')).toBeNull();
    expect(splitSession(JSON.stringify({ ...SESSION, refreshToken: '' }))).toBeNull();
  });

  it('keeps the cookies out of reach of the page scripts', () => {
    expect(cookieOptions(SESSION_MAX_AGE_SECONDS, true)).toEqual({
      httpOnly: true,
      secure: true,
      sameSite: 'lax',
      path: '/',
      maxAge: 30 * 24 * 60 * 60,
    });
    expect(CHALLENGE_MAX_AGE_SECONDS).toBe(180);
  });

  it('round-trips the TOTP challenge and rejects anything else', () => {
    expect(decodeChallenge(encodeChallenge('session', 'user'))).toEqual({
      challenge: 'session',
      username: 'user',
    });
    expect(decodeChallenge(undefined)).toBeNull();
    expect(decodeChallenge('{bad')).toBeNull();
    expect(decodeChallenge(JSON.stringify({ challenge: 1 }))).toBeNull();
  });
});

describe('Cognito errors in the web copy', () => {
  it('shows the same messages as with Supabase Auth', () => {
    expect(
      authErrorMessage(
        toCognitoAuthError('NotAuthorizedException', 'Incorrect username or password.', 400),
      ),
    ).toBe(authErrors.invalidCredentials);
    expect(authErrorMessage(toCognitoAuthError('UsernameExistsException', '', 400))).toBe(
      authErrors.emailTaken,
    );
    expect(authErrorMessage(toCognitoAuthError('InvalidPasswordException', '', 400))).toBe(
      authErrors.weakPassword,
    );
    expect(authErrorMessage({ code: 'password_reset_required' })).toBe(
      authErrors.passwordResetRequired,
    );
    expect(authErrorMessage({ code: 'not_configured' })).toBe(authErrors.notConfigured);
  });

  it('keeps the lock and second-factor messages', () => {
    const locked = toCognitoAuthError('NotAuthorizedException', 'Password attempts exceeded', 400);
    expect(isAccountLockedError(locked)).toBe(true);
    expect(authErrorMessage(locked)).not.toBe(authErrors.invalidCredentials);
    expect(
      secondFactorErrorMessage(toCognitoAuthError('CodeMismatchException', '', 400, 'mfa')),
    ).not.toBe(authErrors.generic);
  });
});

describe('pending sign-up and recovery cookies (AWS12)', () => {
  it('keeps the email, the next path and the masked destination', () => {
    const value = encodePending('ana@example.com', '/invitacion/abc', 'a***@e***');
    expect(decodePending(value)).toEqual({
      email: 'ana@example.com',
      next: '/invitacion/abc',
      destination: 'a***@e***',
      bySms: false,
    });
    expect(decodePending(encodePending('ana@example.com', null, '+52***45', true))).toEqual({
      email: 'ana@example.com',
      next: null,
      destination: '+52***45',
      bySms: true,
    });
    expect(decodePending(encodePending('ana@example.com'))).toEqual({
      email: 'ana@example.com',
      next: null,
      destination: null,
      bySms: false,
    });
  });

  it('reads a missing or broken cookie as nothing pending', () => {
    expect(decodePending(undefined)).toBeNull();
    expect(decodePending('not json')).toBeNull();
    expect(decodePending(JSON.stringify({ email: '' }))).toBeNull();
    expect(decodePending(JSON.stringify({ next: '/x' }))).toBeNull();
  });

  it('maps a Pre sign-up refusal to the taken email on its field', () => {
    const error = toCognitoAuthError(
      'UserLambdaValidationException',
      'PreSignUp failed with error ACCOUNT_IN_SUPABASE.',
      400,
    );
    expect(authErrorMessage(error)).toBe(authErrors.emailTaken);
  });
});
