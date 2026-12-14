'use server';

import { cognitoAccess } from '../auth/cognito';
import { webDataConfig } from '../data-backend';

/** Where the browser calls an Edge Function when data is on AWS (AWS15). */
export interface AwsFunctionsTarget {
  /** DATA_URL: the distribution that serves `/functions/v1/<name>`. */
  readonly url: string;
  /** The signed-in user's Cognito access token (short-lived). */
  readonly accessToken: string;
}

/**
 * Where a Client Component sends an Edge Function call (trip-route-path, the
 * CFDI uploads):
 *
 * - `{ backend: 'supabase' }` while data is not on AWS (production until the
 *   cutover): the component calls Supabase exactly as before.
 * - `{ backend: 'aws', target }` with the data API URL and the user's Cognito
 *   access token.
 * - `{ backend: 'aws', target: null }` when data is on AWS but there is no
 *   Cognito session: the call must not happen, and never falls back to
 *   Supabase (it would write to the old database).
 *
 * The browser calls the function itself, so a CFDI (up to 6 MB) goes
 * straight to CloudFront and never through a Server Action. The token is the
 * one-hour access token the realtime WebSocket already gets
 * (realtime/actions.ts); the refresh token never leaves its httpOnly cookie.
 */
export type FunctionsBackend =
  | { readonly backend: 'supabase' }
  | { readonly backend: 'aws'; readonly target: AwsFunctionsTarget | null };

export async function functionsBackend(): Promise<FunctionsBackend> {
  const data = webDataConfig();
  if (data.backend !== 'aws') return { backend: 'supabase' };
  const access = await cognitoAccess();
  if (!access) return { backend: 'aws', target: null };
  const session = await access.sessions.current().catch(() => null);
  return {
    backend: 'aws',
    target: session?.accessToken ? { url: data.url, accessToken: session.accessToken } : null,
  };
}
