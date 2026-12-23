import { createServerClient } from '@supabase/ssr';
import type { Database } from '@transport/shared';
import { NextResponse, type NextRequest } from 'next/server';

import {
  cognitoSettings,
  CognitoAuthError,
  createCognitoClient,
  type CognitoSession,
} from '@transport/shared';

import {
  COGNITO_COOKIES,
  cookieOptions,
  joinSession,
  SESSION_MAX_AGE_SECONDS,
  splitSession,
} from './lib/auth/cognito-cookies';
import { createAwsDataClient, webDataConfig } from './lib/data-backend';
import { supabaseEnv } from './lib/env';
import { resolveRoute } from './lib/routing';
import {
  ACTIVITY_COOKIE,
  activityCookieOptions,
  activityCookieValue,
  signInAfterSessionEnd,
  tracksActivity,
  viewerSessionEnd,
} from './lib/session-limits';
import { loadViewer, type ViewerDetails } from './lib/viewer';
import { webAccessDenied } from './lib/web-access';

/**
 * Refreshes the Supabase session cookies on every request and redirects
 * optimistically by role (protected routes, /admin only for admins with the
 * second factor). Pages repeat the check with `requireAccess`; data access
 * is enforced by RLS. It also ends sessions past their limits (D46): the
 * admin's after 8 h or 30 minutes without a request, the rest after 30 days.
 */
export async function proxy(request: NextRequest) {
  // The staging web on Amplify asks for a password first (AWS16).
  const denied = webAccessDenied(request.headers.get('authorization'));
  if (denied) return denied;

  let response = NextResponse.next({ request });
  let viewer: ViewerDetails | null = null;
  let target: string | null = null;
  const { pathname } = request.nextUrl;
  const now = Date.now();
  const env = supabaseEnv();

  const data = webDataConfig();
  if (data.backend === 'aws') {
    // PostgREST on AWS (AWS8): the Cognito session of the httpOnly cookies.
    // An expired access token is refreshed here (AWS12) and the new cookies
    // go both to this request (so the page renders with them) and to the
    // browser. If Cognito cannot be reached the page decides (requireAccess
    // refreshes for its own render), so no optimistic redirect is made.
    let stored = cognitoStoredSession(request);
    if (stored && !stored.fresh) {
      const refreshed = await refreshCognitoSession(stored.refreshToken);
      if (refreshed === 'ended') {
        request.cookies.delete(COGNITO_COOKIES.session);
        request.cookies.delete(COGNITO_COOKIES.refresh);
        response = NextResponse.next({ request });
        response.cookies.delete(COGNITO_COOKIES.session);
        response.cookies.delete(COGNITO_COOKIES.refresh);
        stored = null;
      } else if (refreshed) {
        const parts = splitSession(JSON.stringify(refreshed));
        if (parts) {
          request.cookies.set(COGNITO_COOKIES.session, parts.session);
          request.cookies.set(COGNITO_COOKIES.refresh, parts.refresh);
          response = NextResponse.next({ request });
          const options = cookieOptions(
            SESSION_MAX_AGE_SECONDS,
            process.env.NODE_ENV === 'production',
          );
          response.cookies.set(COGNITO_COOKIES.session, parts.session, options);
          response.cookies.set(COGNITO_COOKIES.refresh, parts.refresh, options);
          stored = { accessToken: refreshed.accessToken, refreshToken: parts.refresh, fresh: true };
        }
      }
    }
    if (stored?.fresh) {
      viewer = await loadViewer(createAwsDataClient(data.url, async () => stored.accessToken));
      const end =
        viewer && viewerSessionEnd(viewer, request.cookies.get(ACTIVITY_COOKIE)?.value, now);
      if (end) {
        viewer = null;
        response.cookies.delete(COGNITO_COOKIES.session);
        response.cookies.delete(COGNITO_COOKIES.refresh);
        response.cookies.delete(ACTIVITY_COOKIE);
        if (resolveRoute(pathname, null)) target = signInAfterSessionEnd(end, pathname);
      } else if (viewer?.sessionId && tracksActivity(viewer.role)) {
        response.cookies.set(
          ACTIVITY_COOKIE,
          activityCookieValue(viewer.sessionId, now),
          activityCookieOptions(request.nextUrl.protocol === 'https:'),
        );
      }
    } else if (stored) {
      return response;
    }
  } else if (env) {
    const supabase = createServerClient<Database>(env.url, env.anonKey, {
      cookies: {
        getAll: () => request.cookies.getAll(),
        setAll(cookiesToSet, headers) {
          for (const { name, value } of cookiesToSet) request.cookies.set(name, value);
          response = NextResponse.next({ request });
          for (const { name, value, options } of cookiesToSet) {
            response.cookies.set(name, value, options);
          }
          for (const [key, value] of Object.entries(headers)) response.headers.set(key, value);
        },
      },
    });
    viewer = await loadViewer(supabase);

    const end =
      viewer && viewerSessionEnd(viewer, request.cookies.get(ACTIVITY_COOKIE)?.value, now);
    if (end) {
      // Revokes this session's refresh token and clears its cookies.
      await supabase.auth.signOut({ scope: 'local' });
      viewer = null;
      response.cookies.delete(ACTIVITY_COOKIE);
      // A screen that needs a session says why it is asking to sign in again.
      if (resolveRoute(pathname, null)) target = signInAfterSessionEnd(end, pathname);
    } else if (viewer?.sessionId && tracksActivity(viewer.role)) {
      response.cookies.set(
        ACTIVITY_COOKIE,
        activityCookieValue(viewer.sessionId, now),
        activityCookieOptions(request.nextUrl.protocol === 'https:'),
      );
    }
  }

  target ??= resolveRoute(pathname, viewer);
  if (!target) return response;

  const redirect = NextResponse.redirect(new URL(target, request.url));
  // Keep any refreshed session cookies and their cache headers.
  for (const cookie of response.cookies.getAll()) redirect.cookies.set(cookie);
  for (const key of ['cache-control', 'expires', 'pragma']) {
    const value = response.headers.get(key);
    if (value) redirect.headers.set(key, value);
  }
  return redirect;
}

/** Cognito's answers that end a session (as in packages/shared/src/auth/session.ts). */
const SESSION_ENDED = new Set([
  'NotAuthorizedException',
  'UserNotFoundException',
  'UserNotConfirmedException',
  'PasswordResetRequiredException',
]);

/**
 * A new access token for the refresh token of the cookies (AWS12): the new
 * session, 'ended' when Cognito says the refresh token is no longer valid
 * (revoked, expired, account gone), or null when it could not be asked
 * (not configured, network, rate limit), so the cookies stay.
 */
async function refreshCognitoSession(
  refreshToken: string,
): Promise<CognitoSession | 'ended' | null> {
  const settings = cognitoSettings({
    region: process.env.COGNITO_REGION,
    clientId: process.env.COGNITO_WEB_CLIENT_ID,
  });
  if (!settings) return null;
  try {
    return await createCognitoClient(settings, (url, init) => fetch(url, init)).refresh(
      refreshToken,
    );
  } catch (error) {
    return error instanceof CognitoAuthError && SESSION_ENDED.has(error.cognitoType)
      ? 'ended'
      : null;
  }
}

/** The Cognito session in the request's cookies, and whether its access token is still usable. */
function cognitoStoredSession(
  request: NextRequest,
): { accessToken: string; refreshToken: string; fresh: boolean } | null {
  const json = joinSession(
    request.cookies.get(COGNITO_COOKIES.session)?.value,
    request.cookies.get(COGNITO_COOKIES.refresh)?.value,
  );
  if (!json) return null;
  try {
    const { accessToken, refreshToken, expiresAt } = JSON.parse(json) as {
      accessToken?: unknown;
      refreshToken?: unknown;
      expiresAt?: unknown;
    };
    if (
      typeof accessToken !== 'string' ||
      typeof refreshToken !== 'string' ||
      typeof expiresAt !== 'number'
    ) {
      return null;
    }
    return {
      accessToken,
      refreshToken,
      fresh: expiresAt - 30 > Math.floor(Date.now() / 1000),
    };
  } catch {
    return null;
  }
}

export const config = {
  // Everything except static assets. No exception by file extension (AWS16):
  // a dynamic path such as /viaje/x.png is a page that would skip the checks
  // above. The only two files of public/ (M4) are named in full: the browser
  // asks for them without a session and takes no redirect.
  matcher: [
    '/((?!_next/static|_next/image|favicon.ico|web-push-sw\\.js$|logistica\\.webmanifest$).*)',
  ],
};
