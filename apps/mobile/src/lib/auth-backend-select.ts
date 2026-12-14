import {
  createCognitoClient,
  createCognitoSessionStore,
  resolveDataConfig,
  syncCognitoAccountWithToken,
} from '@transport/shared';

import type { AuthBackend } from './auth';
import { createSupabaseAuthBackend } from './auth-backend';
import { COGNITO_SESSION_KEY, resolveMobileAuth } from './auth-config';
import { createCognitoAuthBackend } from './cognito-auth-backend';
import { sessionStorage } from './secure-store';
import type { Supabase } from './supabase';

// AUTH_BACKEND of the app (AWS7). Supabase unless the build sets
// EXPO_PUBLIC_AUTH_BACKEND=cognito with the pool's settings.
const config = resolveMobileAuth({
  EXPO_PUBLIC_AUTH_BACKEND: process.env.EXPO_PUBLIC_AUTH_BACKEND,
  EXPO_PUBLIC_COGNITO_REGION: process.env.EXPO_PUBLIC_COGNITO_REGION,
  EXPO_PUBLIC_COGNITO_CLIENT_ID: process.env.EXPO_PUBLIC_COGNITO_CLIENT_ID,
});
if (config.backend === 'supabase' && config.problem) console.warn(`[config] ${config.problem}`);

const cognito =
  config.backend === 'cognito'
    ? createCognitoClient(config.settings, (url, init) => fetch(url, init))
    : null;

/** The Cognito session of this device (null with Supabase Auth). */
export const cognitoSessions = cognito
  ? createCognitoSessionStore({
      client: cognito,
      storage: {
        get: () => sessionStorage.getItem(COGNITO_SESSION_KEY),
        set: (value) => sessionStorage.setItem(COGNITO_SESSION_KEY, value),
        remove: () => sessionStorage.removeItem(COGNITO_SESSION_KEY),
      },
    })
  : null;

/**
 * AWS12: registration and its code on Cognito only with the data on AWS too
 * (the same condition as usesAwsData in supabase.ts, read here without
 * importing it, which imports this file).
 */
const dataConfig = resolveDataConfig(
  process.env.EXPO_PUBLIC_DATA_BACKEND,
  process.env.EXPO_PUBLIC_DATA_URL,
);
const accountFlows = cognito !== null && dataConfig.backend === 'aws';

export function createAuthBackend(client: Supabase): AuthBackend {
  const data = createSupabaseAuthBackend(client);
  return cognito && cognitoSessions
    ? createCognitoAuthBackend({
        cognito,
        sessions: cognitoSessions,
        data,
        accountFlows,
        // The new session is not saved yet, so this call carries its own token.
        sync: (session) =>
          dataConfig.backend === 'aws'
            ? syncCognitoAccountWithToken({
                url: dataConfig.url,
                accessToken: session.accessToken,
                idToken: session.idToken,
              })
            : Promise.resolve({ error: null }),
      })
    : data;
}
