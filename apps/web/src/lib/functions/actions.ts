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
 * The data API URL and the user's Cognito access token, for the Edge
 * Functions a Client Component calls (trip-route-path, the CFDI uploads), or
 * null when data is not on AWS (production until the cutover): the component
 * then calls Supabase exactly as before.
 *
 * The browser calls the function itself, so a CFDI (up to 6 MB) goes
 * straight to CloudFront and never through a Server Action. The token is the
 * one-hour access token the realtime WebSocket already gets
 * (realtime/actions.ts); the refresh token never leaves its httpOnly cookie.
 */
export async function awsFunctionsTarget(): Promise<AwsFunctionsTarget | null> {
  const data = webDataConfig();
  if (data.backend !== 'aws') return null;
  const access = await cognitoAccess();
  if (!access) return null;
  const session = await access.sessions.current().catch(() => null);
  return session?.accessToken ? { url: data.url, accessToken: session.accessToken } : null;
}
