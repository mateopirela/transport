import { createClient } from '@supabase/supabase-js';
import {
  AWS_DATA_PLACEHOLDER_KEY,
  createAwsDataFetch,
  decodeJwtPayload,
  resolveAuthBackend,
  resolveDataConfig,
  routeAwsDataClient,
  type DataConfig,
  type Database,
} from '@transport/shared';

import type { Supabase } from './viewer';

// Data on AWS in the web (AWS8). With DATA_BACKEND=aws and DATA_URL (the
// `/transport/api/url` parameter of infra/src/stacks/api-stack.ts) the
// server-side supabase-js clients talk to PostgREST on AWS with the user's
// Cognito access token from the httpOnly cookies (AWS7). It needs
// AUTH_BACKEND=cognito: a Supabase session means nothing to that API, so
// without it the web stays on Supabase. Production keeps both unset (D60).

export function webDataConfig(): DataConfig {
  if (resolveAuthBackend(process.env.AUTH_BACKEND) !== 'cognito') return { backend: 'supabase' };
  return resolveDataConfig(process.env.DATA_BACKEND, process.env.DATA_URL);
}

/** The claims loadViewer reads, as Supabase's getClaims() gives them. */
export interface ViewerClaims {
  sub: string;
  aal: 'aal1' | 'aal2';
  session_id?: string;
  amr?: { method: string; timestamp: number }[];
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;

/**
 * The viewer claims of a Cognito access token (AWS7 pre token trigger):
 * `app_user_id` is the platform user, `origin_jti` stays the same across
 * refreshes (the session) and `auth_time` is the sign-in. Null for anything
 * that is not an unexpired access token with a platform user.
 *
 * The signature is not checked here: the token comes from our own httpOnly
 * cookie and the profile is read with it through PostgREST, which verifies
 * it. A forged token gets no profile, so no viewer.
 */
export function cognitoViewerClaims(
  accessToken: string,
  nowSeconds = Math.floor(Date.now() / 1000),
): ViewerClaims | null {
  const claims = decodeJwtPayload(accessToken);
  if (!claims || claims.token_use !== 'access') return null;
  const userId = claims.app_user_id;
  if (typeof userId !== 'string' || !UUID.test(userId)) return null;
  if (typeof claims.exp !== 'number' || claims.exp <= nowSeconds) return null;
  return {
    sub: userId.toLowerCase(),
    aal: claims.aal === 'aal2' ? 'aal2' : 'aal1',
    ...(typeof claims.origin_jti === 'string' ? { session_id: claims.origin_jti } : {}),
    ...(typeof claims.auth_time === 'number'
      ? { amr: [{ method: 'password', timestamp: claims.auth_time }] }
      : {}),
  };
}

// The viewer claims of each AWS client, for loadViewer (Supabase clients
// answer getClaims() themselves).
const viewerClaimsOf = new WeakMap<object, () => Promise<ViewerClaims | null>>();

export function awsViewerClaims(client: object): (() => Promise<ViewerClaims | null>) | undefined {
  return viewerClaimsOf.get(client);
}

/**
 * A supabase-js client for PostgREST on AWS. `accessToken` gives the user's
 * current access token (refreshed if needed) or null for anon; supabase-js's
 * own auth is off (Cognito keeps the session). `supabase` is the Supabase
 * client of the same request: auth (registration, recovery) and the buckets
 * that did not move stay on it (routeAwsDataClient); the Edge Functions go to
 * the Lambdas at `<url>/functions/v1` (AWS15); and `auth.getSession()` gives
 * the Cognito token to the S3 signer.
 */
export function createAwsDataClient(
  url: string,
  accessToken: () => Promise<string | null>,
  supabase: Supabase | null = null,
): Supabase {
  const aws = createClient<Database>(url, AWS_DATA_PLACEHOLDER_KEY, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    global: { fetch: createAwsDataFetch({ url, accessToken }) },
  }) as unknown as Supabase;
  const client = routeAwsDataClient(aws, { accessToken, supabase });
  viewerClaimsOf.set(client, async () => {
    const token = await accessToken();
    return token ? cognitoViewerClaims(token) : null;
  });
  return client;
}
