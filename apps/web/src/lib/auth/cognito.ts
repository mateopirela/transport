import 'server-only';

import {
  cognitoSettings,
  createCognitoClient,
  createCognitoSessionStore,
  resolveAuthBackend,
  type AuthBackendName,
  type CognitoClient,
  type CognitoSession,
  type CognitoSessionStore,
} from '@transport/shared';
import { cookies } from 'next/headers';

import { webDataConfig } from '../data-backend';
import { supabaseEnv } from '../env';

import {
  CHALLENGE_MAX_AGE_SECONDS,
  COGNITO_COOKIES,
  cookieOptions,
  decodeChallenge,
  encodeChallenge,
  joinSession,
  SESSION_MAX_AGE_SECONDS,
  splitSession,
} from './cognito-cookies';

// Access with Cognito in the web (AWS7). AUTH_BACKEND=cognito turns it on;
// anything else keeps Supabase Auth, which production uses until the
// cutover (D60). The pool's public settings come from COGNITO_REGION and
// COGNITO_WEB_CLIENT_ID (the SSM parameters of infra/src/stacks/auth-stack.ts).
// Server side only: the tokens live in httpOnly cookies (cognito-cookies.ts).

export function webAuthBackend(): AuthBackendName {
  return resolveAuthBackend(process.env.AUTH_BACKEND);
}

function webCognitoSettings() {
  return cognitoSettings({
    region: process.env.COGNITO_REGION,
    clientId: process.env.COGNITO_WEB_CLIENT_ID,
  });
}

/**
 * Whether the access screens can work: the Cognito pool with
 * AUTH_BACKEND=cognito, Supabase's settings otherwise. The "not configured"
 * notice of the access screens follows this (AWS12: it used to look at
 * Supabase's settings only).
 */
export function authConfigured(): boolean {
  return webAuthBackend() === 'cognito' ? webCognitoSettings() !== null : supabaseEnv() !== null;
}

/**
 * Registration, its code and password recovery with Cognito (AWS12). Only
 * with the data on AWS too: a Cognito account has no row in Supabase's
 * database, so with AUTH_BACKEND=cognito and the data on Supabase the
 * registration keeps going to Supabase Auth (AWS7) and the account moves at
 * its first sign-in.
 */
export function cognitoAccountFlows(): boolean {
  return webAuthBackend() === 'cognito' && webDataConfig().backend === 'aws';
}

export interface CognitoAccess {
  client: CognitoClient;
  sessions: CognitoSessionStore;
}

/** The Cognito client and this browser's session, or null when the pool is not configured. */
export async function cognitoAccess(): Promise<CognitoAccess | null> {
  const store = await cookies();
  const settings = webCognitoSettings();
  if (!settings) return null;
  const secure = process.env.NODE_ENV === 'production';
  const client = createCognitoClient(settings, (url, init) => fetch(url, init));

  // Server Components cannot set cookies: a refresh there is used for that
  // request only and the next Server Action or Route Handler stores it.
  const write = (name: string, value: string, maxAge: number) => {
    try {
      store.set(name, value, cookieOptions(maxAge, secure));
    } catch {
      // Read-only cookies (Server Component).
    }
  };
  const drop = (name: string) => {
    try {
      store.delete(name);
    } catch {
      // Read-only cookies (Server Component).
    }
  };

  const sessions = createCognitoSessionStore({
    client,
    storage: {
      get: () =>
        joinSession(
          store.get(COGNITO_COOKIES.session)?.value,
          store.get(COGNITO_COOKIES.refresh)?.value,
        ),
      set: (json) => {
        const parts = splitSession(json);
        if (!parts) return;
        write(COGNITO_COOKIES.session, parts.session, SESSION_MAX_AGE_SECONDS);
        write(COGNITO_COOKIES.refresh, parts.refresh, SESSION_MAX_AGE_SECONDS);
      },
      remove: () => {
        drop(COGNITO_COOKIES.session);
        drop(COGNITO_COOKIES.refresh);
      },
    },
  });
  return { client, sessions };
}

export type CognitoSignIn =
  | { status: 'signed_in'; session: CognitoSession }
  | { status: 'totp_required' }
  | { status: 'error'; error: { code: string; message?: string } };

const notConfigured = { code: 'not_configured' };

/** Password sign-in; a TOTP account gets its challenge in a 3-minute httpOnly cookie. */
export async function signInWithCognito(
  username: string,
  password: string,
): Promise<CognitoSignIn> {
  const access = await cognitoAccess();
  if (!access) return { status: 'error', error: notConfigured };
  try {
    const result = await access.client.signIn(username, password);
    if (result.kind === 'signed_in') {
      await access.sessions.save(result.session);
      return { status: 'signed_in', session: result.session };
    }
    if (result.kind === 'totp_required') {
      const store = await cookies();
      store.set(
        COGNITO_COOKIES.challenge,
        encodeChallenge(result.challenge, result.username),
        cookieOptions(CHALLENGE_MAX_AGE_SECONDS, process.env.NODE_ENV === 'production'),
      );
      return { status: 'totp_required' };
    }
    return { status: 'error', error: { code: 'password_reset_required' } };
  } catch (error) {
    return { status: 'error', error: error as { code: string } };
  }
}

/** The authenticator code after signInWithCognito returned totp_required. */
export async function answerCognitoTotp(code: string): Promise<CognitoSignIn> {
  const access = await cognitoAccess();
  if (!access) return { status: 'error', error: notConfigured };
  const store = await cookies();
  const challenge = decodeChallenge(store.get(COGNITO_COOKIES.challenge)?.value);
  if (!challenge) return { status: 'error', error: { code: 'mfa_challenge_expired' } };
  try {
    const session = await access.client.answerTotp(challenge.challenge, challenge.username, code);
    store.delete(COGNITO_COOKIES.challenge);
    await access.sessions.save(session);
    return { status: 'signed_in', session };
  } catch (error) {
    return { status: 'error', error: error as { code: string } };
  }
}

/** Revokes this browser's refresh token and drops the cookies. */
export async function signOutCognito(): Promise<void> {
  const access = await cognitoAccess();
  await access?.sessions.signOut();
  const store = await cookies();
  store.delete(COGNITO_COOKIES.challenge);
}
