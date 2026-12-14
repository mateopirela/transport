import { createClient } from '@supabase/supabase-js';
import { AWS_DATA_PLACEHOLDER_KEY, createAwsDataFetch, type Database } from '@transport/shared';

import { createBrowserSupabase } from '../supabase/browser';
import { functionsBackend, type AwsFunctionsTarget } from './actions';

/** What a Client Component needs to call an Edge Function. */
export type FunctionsCaller = Pick<ReturnType<typeof createClient<Database>>, 'functions'>;

/**
 * A client whose `functions.invoke` reaches the Lambdas at
 * `<DATA_URL>/functions/v1/<name>` with the Cognito access token (AWS15).
 */
export function awsFunctionsCaller(target: AwsFunctionsTarget): FunctionsCaller {
  return createClient<Database>(target.url, AWS_DATA_PLACEHOLDER_KEY, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    global: {
      fetch: createAwsDataFetch({
        url: target.url,
        accessToken: () => Promise.resolve(target.accessToken),
      }),
    },
  });
}

/**
 * The client a Client Component calls an Edge Function with: the Lambdas on
 * AWS when data is there (DATA_BACKEND=aws, AWS15), else the browser's
 * Supabase client, as before. The same `functions.invoke` answers either way,
 * so callers read errors the same.
 *
 * Null (the caller shows its error and does not call) when nothing is
 * configured, when data is on AWS without a Cognito session, or when the
 * server cannot say which backend is in use. Supabase is used only when the
 * server says data is not on AWS: a fallback would send a CFDI to the old
 * database while the trip lives on AWS.
 */
export async function browserFunctionsCaller(): Promise<FunctionsCaller | null> {
  const selected = await functionsBackend().catch(() => null);
  if (!selected) return null;
  if (selected.backend === 'supabase') return createBrowserSupabase();
  return selected.target ? awsFunctionsCaller(selected.target) : null;
}
