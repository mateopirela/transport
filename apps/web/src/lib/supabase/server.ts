import 'server-only';

import { createServerClient } from '@supabase/ssr';
import type { Database } from '@transport/shared';
import { cookies } from 'next/headers';

import { cognitoAccess } from '../auth/cognito';
import { createAwsDataClient, webDataConfig } from '../data-backend';
import { supabaseEnv } from '../env';
import type { Supabase } from '../viewer';

/**
 * Supabase client for Server Components, Server Actions and Route Handlers,
 * acting as the signed-in user (anon key + the user's JWT from cookies).
 * Returns `null` when Supabase is not configured. With DATA_BACKEND=aws
 * (AWS8) the same queries go to PostgREST on AWS with the user's Cognito
 * access token.
 */
export async function createClient(): Promise<Supabase | null> {
  // Read cookies first: it marks every caller as dynamic, so a protected page
  // is never prerendered, even in a build without Supabase settings.
  const cookieStore = await cookies();
  const env = supabaseEnv();
  const supabase = env
    ? createServerClient<Database>(env.url, env.anonKey, {
        cookies: {
          getAll: () => cookieStore.getAll(),
          setAll(cookiesToSet) {
            try {
              for (const { name, value, options } of cookiesToSet) {
                cookieStore.set(name, value, options);
              }
            } catch {
              // Server Components cannot set cookies; the proxy refreshes the session.
            }
          },
        },
      })
    : null;
  const data = webDataConfig();
  if (data.backend === 'aws') {
    const access = await cognitoAccess();
    if (!access) return null;
    // Data and the Edge Functions (Lambda, AWS15) to AWS with the Cognito
    // access token; Supabase Auth and the buckets that did not move stay on
    // Supabase.
    return createAwsDataClient(
      data.url,
      async () => {
        // An unreachable Cognito (refresh failed) reads as signed out.
        const session = await access.sessions.current().catch(() => null);
        return session?.accessToken ?? null;
      },
      supabase,
    );
  }
  return supabase;
}
