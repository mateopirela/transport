import 'server-only';

import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '@transport/shared';

import { createAwsDataClient, webDataConfig } from '../data-backend';
import { supabaseEnv } from '../env';
import type { Supabase } from '../viewer';

export type AnonSupabase = SupabaseClient<Database>;

/**
 * Supabase client with the anon key and no session at all: the public share
 * pages (G7) never read cookies, so a visitor's own session (if any) plays no
 * part in what they see. Returns `null` when Supabase is not configured.
 * With DATA_BACKEND=aws it goes to PostgREST on AWS, also without a token.
 */
export function createAnonClient(): AnonSupabase | null {
  const env = supabaseEnv();
  const supabase = env
    ? createClient<Database>(env.url, env.anonKey, {
        auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
      })
    : null;
  // PostgREST on AWS (AWS8): a request without a token runs as anon. Edge
  // Functions and Storage stay on Supabase.
  const data = webDataConfig();
  if (data.backend === 'aws') {
    return createAwsDataClient(data.url, async () => null, supabase as Supabase | null);
  }
  return supabase;
}
