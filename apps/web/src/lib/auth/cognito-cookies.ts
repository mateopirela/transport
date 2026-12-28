import type { CognitoSession } from '@transport/shared';

// How the web keeps a Cognito session (AWS7): in httpOnly cookies the
// browser's JavaScript cannot read, set only by Server Actions and Route
// Handlers. A whole session (access, ID and refresh tokens) is larger than
// one cookie may be (4 KB), so the refresh token has its own cookie and the
// ID token is not kept (the server never needs it).

export const COGNITO_COOKIES = {
  session: 'transport-cognito-session',
  refresh: 'transport-cognito-refresh',
  /** The TOTP challenge between the password and the code (3 minutes, like Cognito's). */
  challenge: 'transport-cognito-challenge',
  /** AWS12: the email of a sign-up waiting for its code, and where it goes next. */
  signUp: 'transport-cognito-signup',
  /** AWS12: the email a recovery code went to. */
  recovery: 'transport-cognito-recovery',
} as const;

/** A sign-up code lasts 24 hours in Cognito; a recovery code, 1 hour. */
export const SIGN_UP_MAX_AGE_SECONDS = 24 * 60 * 60;
export const RECOVERY_MAX_AGE_SECONDS = 60 * 60;

/** The refresh token lasts 30 days (infra/src/stacks/auth-stack.ts). */
export const SESSION_MAX_AGE_SECONDS = 30 * 24 * 60 * 60;
export const CHALLENGE_MAX_AGE_SECONDS = 3 * 60;

export interface CookieOptions {
  httpOnly: true;
  secure: boolean;
  sameSite: 'lax';
  path: '/';
  maxAge: number;
}

/** Secure everywhere but plain-HTTP local development. */
export function cookieOptions(maxAge: number, secure: boolean): CookieOptions {
  return { httpOnly: true, secure, sameSite: 'lax', path: '/', maxAge };
}

/** The two cookie values of a stored session (the store hands it over as JSON). */
export function splitSession(json: string): { session: string; refresh: string } | null {
  try {
    const { refreshToken, idToken: _idToken, ...rest } = JSON.parse(json) as CognitoSession;
    if (typeof refreshToken !== 'string' || refreshToken === '') return null;
    return { session: JSON.stringify(rest), refresh: refreshToken };
  } catch {
    return null;
  }
}

/** The session JSON the store reads, or null when a cookie is missing or broken. */
export function joinSession(
  session: string | undefined,
  refresh: string | undefined,
): string | null {
  if (!session || !refresh) return null;
  try {
    const rest = JSON.parse(session) as Omit<CognitoSession, 'refreshToken' | 'idToken'>;
    return JSON.stringify({ ...rest, idToken: '', refreshToken: refresh });
  } catch {
    return null;
  }
}

/** The TOTP challenge cookie: Cognito's challenge session and username. */
export function encodeChallenge(challenge: string, username: string): string {
  return JSON.stringify({ challenge, username });
}

export function decodeChallenge(
  value: string | undefined,
): { challenge: string; username: string } | null {
  if (!value) return null;
  try {
    const { challenge, username } = JSON.parse(value) as Record<string, unknown>;
    return typeof challenge === 'string' && typeof username === 'string'
      ? { challenge, username }
      : null;
  } catch {
    return null;
  }
}

/**
 * The pending sign-up or recovery cookie: an email, an optional `next` path,
 * the masked destination the code went to and whether it went by SMS.
 */
export function encodePending(
  email: string,
  next?: string | null,
  destination?: string | null,
  bySms = false,
) {
  return JSON.stringify({
    email,
    ...(next ? { next } : {}),
    ...(destination ? { destination } : {}),
    ...(bySms ? { sms: true } : {}),
  });
}

export function decodePending(value: string | undefined): {
  email: string;
  next: string | null;
  destination: string | null;
  bySms: boolean;
} | null {
  if (!value) return null;
  try {
    const { email, next, destination, sms } = JSON.parse(value) as Record<string, unknown>;
    if (typeof email !== 'string' || email === '') return null;
    return {
      email,
      next: typeof next === 'string' ? next : null,
      destination: typeof destination === 'string' ? destination : null,
      bySms: sms === true,
    };
  } catch {
    return null;
  }
}
