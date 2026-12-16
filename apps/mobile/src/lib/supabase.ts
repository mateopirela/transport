import { createClient, processLock, type SupabaseClient } from '@supabase/supabase-js';
import {
  AWS_DATA_PLACEHOLDER_KEY,
  createAwsDataFetch,
  resolveDataConfig,
  routeAwsDataClient,
  type Database,
} from '@transport/shared';
import { AppState, Platform } from 'react-native';

import { cognitoSessions } from './auth-backend-select';
import { readMobileEnv } from './env';
import { configureAwsRealtime } from './realtime';
import { sessionStorage } from './secure-store';
import type { AppSession } from './session-source';
import { authStorageKey, readStoredSession } from './stored-session';

export type Supabase = SupabaseClient<Database>;

// DATA_BACKEND of the app (AWS8): PostgREST on AWS with the Cognito access
// token, only in a build with EXPO_PUBLIC_AUTH_BACKEND=cognito. Anything
// else keeps Supabase.
const dataConfig = resolveDataConfig(
  process.env.EXPO_PUBLIC_DATA_BACKEND,
  process.env.EXPO_PUBLIC_DATA_URL,
);

/** True when the data goes to PostgREST on AWS (supabase.auth is then unused). */
export const usesAwsData = dataConfig.backend === 'aws' && cognitoSessions !== null;

// EXPO_PUBLIC_* values are inlined at build time, so each one is read with a
// static `process.env.NAME` access.
export const envResult = readMobileEnv(
  {
    EXPO_PUBLIC_SUPABASE_URL: process.env.EXPO_PUBLIC_SUPABASE_URL,
    EXPO_PUBLIC_SUPABASE_ANON_KEY: process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY,
    EXPO_PUBLIC_EAS_PROJECT_ID: process.env.EXPO_PUBLIC_EAS_PROJECT_ID,
  },
  { allowInsecureLocal: __DEV__, awsData: usesAwsData },
);

function createSupabaseClient(): Supabase | null {
  if (!envResult.ok || !envResult.env.supabase) return null;
  const { url, anonKey } = envResult.env.supabase;
  return createClient<Database>(url, anonKey, {
    auth: {
      storage: sessionStorage,
      storageKey: authStorageKey(url),
      persistSession: true,
      autoRefreshToken: true,
      // Deep links are handled explicitly (app/auth/callback.tsx), PKCE only.
      detectSessionInUrl: false,
      flowType: 'pkce',
      lock: processLock,
    },
  });
}

function createSupabase(): Supabase | null {
  if (dataConfig.backend === 'aws' && cognitoSessions) {
    const sessions = cognitoSessions;
    // A failed refresh (offline) reads as signed out for that request.
    const accessToken = async () =>
      (await sessions.current().catch(() => null))?.accessToken ?? null;
    // AWS10: realtime through AppSync Events with the same token.
    configureAwsRealtime(process.env.EXPO_PUBLIC_REALTIME_HOST, accessToken);
    const aws = createClient<Database>(dataConfig.url, AWS_DATA_PLACEHOLDER_KEY, {
      auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
      global: { fetch: createAwsDataFetch({ url: dataConfig.url, accessToken }) },
    });
    // Supabase Auth and the buckets that did not move stay on Supabase; the
    // Edge Functions go to the Lambdas at DATA_URL/functions/v1 (AWS15);
    // getSession() gives the Cognito token (S3 signer and the offline queues).
    return routeAwsDataClient(aws, { accessToken, supabase: createSupabaseClient() });
  }
  if (dataConfig.backend === 'aws') {
    console.warn('[config] EXPO_PUBLIC_DATA_BACKEND=aws needs EXPO_PUBLIC_AUTH_BACKEND=cognito');
  }
  if (!envResult.ok) {
    console.warn(`[config] ${envResult.problems.join('; ')}`);
    return null;
  }
  return createSupabaseClient();
}

/**
 * The Supabase session kept on the phone, also when it expired and there is
 * no connection to refresh it (X10); null when nobody is signed in.
 */
export async function storedSupabaseSession(): Promise<AppSession | null> {
  if (!envResult.ok || !envResult.env.supabase) return null;
  return readStoredSession(sessionStorage, authStorageKey(envResult.env.supabase.url));
}

/** Null when the public configuration is missing (the app shows a notice). */
export const supabase = createSupabase();

// Refresh tokens only while the app is in the foreground (Supabase guidance
// for React Native: timers do not run reliably in the background).
if (supabase && !usesAwsData && Platform.OS !== 'web') {
  const { auth } = supabase;
  AppState.addEventListener('change', (state) => {
    if (state === 'active') void auth.startAutoRefresh();
    else void auth.stopAutoRefresh();
  });
}
