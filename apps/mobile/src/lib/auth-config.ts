import { cognitoSettings, resolveAuthBackend, type CognitoSettings } from '@transport/shared';

// Which service signs people in on this build (AWS7). EXPO_PUBLIC_* values
// are inlined at build time, so session.tsx reads them with static
// `process.env.NAME` accesses and passes them here.

export type MobileAuthConfig =
  | { backend: 'supabase'; problem: string | null }
  | { backend: 'cognito'; settings: CognitoSettings };

export function resolveMobileAuth(env: {
  EXPO_PUBLIC_AUTH_BACKEND?: string;
  EXPO_PUBLIC_COGNITO_REGION?: string;
  EXPO_PUBLIC_COGNITO_CLIENT_ID?: string;
}): MobileAuthConfig {
  if (resolveAuthBackend(env.EXPO_PUBLIC_AUTH_BACKEND) === 'supabase') {
    return { backend: 'supabase', problem: null };
  }
  const settings = cognitoSettings({
    region: env.EXPO_PUBLIC_COGNITO_REGION,
    clientId: env.EXPO_PUBLIC_COGNITO_CLIENT_ID,
  });
  // Without the pool's settings the build keeps Supabase Auth and says why.
  if (!settings) {
    return {
      backend: 'supabase',
      problem:
        'EXPO_PUBLIC_AUTH_BACKEND=cognito needs EXPO_PUBLIC_COGNITO_REGION and EXPO_PUBLIC_COGNITO_CLIENT_ID',
    };
  }
  return { backend: 'cognito', settings };
}

/** Key of the Cognito session in SecureStore (chunked, like the Supabase one). */
export const COGNITO_SESSION_KEY = 'transport.cognito_session';
