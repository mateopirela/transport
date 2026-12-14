'use server';

import { resolveRealtimeHost } from '@transport/shared';

import { cognitoAccess } from '../auth/cognito';
import { webDataConfig } from '../data-backend';
import { unreadNotificationCount } from '../notifications/queries';
import { getViewer } from '../session';

/**
 * Whether this deployment's realtime is on AWS (DATA_BACKEND=aws and
 * NEXT_PUBLIC_REALTIME_HOST set). Configuration only: it does not depend on
 * the session, so a token that fails to refresh never moves a page back to
 * Supabase Realtime.
 */
export async function realtimeIsOnAws(): Promise<boolean> {
  return (
    webDataConfig().backend === 'aws' &&
    resolveRealtimeHost(process.env.NEXT_PUBLIC_REALTIME_HOST) !== null
  );
}

/**
 * The signed-in user's Cognito access token, for the AppSync Events
 * WebSocket (AWS10), or null when realtime is not on AWS (DATA_BACKEND is not
 * aws, or NEXT_PUBLIC_REALTIME_HOST is unset): the page then keeps Supabase
 * Realtime.
 *
 * The browser needs the token itself to open the WebSocket: AppSync takes it
 * in the connection header and the authorizer checks it with Postgres. It is
 * the short-lived access token (one hour) that the app already holds in
 * memory; the refresh token never leaves its httpOnly cookie, and a session
 * closed with Cognito's global sign-out stops getting tokens here.
 */
export async function realtimeAccessToken(): Promise<string | null> {
  if (!(await realtimeIsOnAws())) return null;
  const access = await cognitoAccess();
  if (!access) return null;
  const session = await access.sessions.current().catch(() => null);
  return session?.accessToken ?? null;
}

/** Unread notifications of the signed-in user, read again after a realtime signal (AWS10). */
export async function unreadNotificationsNow(): Promise<number | null> {
  const viewer = await getViewer();
  if (!viewer) return null;
  return unreadNotificationCount(viewer.userId);
}
