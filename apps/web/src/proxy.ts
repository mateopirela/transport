import { createServerClient } from '@supabase/ssr';
import type { Database } from '@transport/shared';
import { NextResponse, type NextRequest } from 'next/server';

import { COGNITO_COOKIES, joinSession } from './lib/auth/cognito-cookies';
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

/**
 * Refreshes the Supabase session cookies on every request and redirects
 * optimistically by role (protected routes, /admin only for admins with the
 * second factor). Pages repeat the check with `requireAccess`; data access
 * is enforced by RLS. It also ends sessions past their limits (D46): the
 * admin's after 8 h or 30 minutes without a request, the rest after 30 days.
 */
export async function proxy(request: NextRequest) {
  let response = NextResponse.next({ request });
  let viewer: ViewerDetails | null = null;
  let target: string | null = null;
  const { pathname } = request.nextUrl;
  const now = Date.now();
  const env = supabaseEnv();

  const data = webDataConfig();
  if (data.backend === 'aws') {
    // PostgREST on AWS (AWS8): the Cognito session of the httpOnly cookies.
    // The proxy only reads it; refreshing belongs to Server Actions and
    // Route Handlers (lib/auth/cognito.ts). With an expired access token
    // and a refresh token, the page decides (requireAccess refreshes for
    // its own render), so no optimistic redirect is made here.
    const stored = cognitoStoredSession(request);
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

/** The Cognito session in the request's cookies, and whether its access token is still usable. */
function cognitoStoredSession(
  request: NextRequest,
): { accessToken: string; fresh: boolean } | null {
  const json = joinSession(
    request.cookies.get(COGNITO_COOKIES.session)?.value,
    request.cookies.get(COGNITO_COOKIES.refresh)?.value,
  );
  if (!json) return null;
  try {
    const { accessToken, expiresAt } = JSON.parse(json) as {
      accessToken?: unknown;
      expiresAt?: unknown;
    };
    if (typeof accessToken !== 'string' || typeof expiresAt !== 'number') return null;
    return { accessToken, fresh: expiresAt - 30 > Math.floor(Date.now() / 1000) };
  } catch {
    return null;
  }
}

export const config = {
  // Everything except static assets.
  matcher: [
    '/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp|ico)$).*)',
  ],
};
