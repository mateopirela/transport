import { createClient } from '@supabase/supabase-js';
import { AWS_DATA_PLACEHOLDER_KEY, createAwsDataFetch, type Database } from '@transport/shared';

import { BROWSER_API, postToServer } from '../http/browser-api';
import { createBrowserSupabase } from '../supabase/browser';
import { functionsBackend } from './actions';

/** What a Client Component needs to call an Edge Function. */
export type FunctionsCaller = Pick<ReturnType<typeof createClient<Database>>, 'functions'>;

type Fetch = (input: string | URL | Request, init?: RequestInit) => Promise<Response>;

function functionsClient(url: string, fetch: Fetch): FunctionsCaller {
  return createClient<Database>(url, AWS_DATA_PLACEHOLDER_KEY, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    global: { fetch },
  });
}

/**
 * Sends a `functions.invoke` to this site's server (app/api/funciones), which
 * calls the Lambda with the session of the httpOnly cookie. Only JSON bodies:
 * files go to S3 first (uploadCfdiDirect).
 */
const throughServer: Fetch = (input, init) => {
  const name = new URL(input instanceof Request ? input.url : String(input)).pathname
    .split('/')
    .at(-1);
  if (typeof init?.body !== 'string') return Promise.reject(new TypeError('JSON body expected'));
  return postToServer(
    BROWSER_API.functions,
    JSON.stringify({ name, body: JSON.parse(init.body) as unknown }),
  );
};

/**
 * The client a Client Component calls an Edge Function with as the signed-in
 * user: the Lambdas through this site's server when data is on AWS
 * (DATA_BACKEND=aws, AWS20), else the browser's Supabase client, as before.
 * The same `functions.invoke` answers either way, so callers read errors the
 * same.
 *
 * Null (the caller shows its error and does not call) when nothing is
 * configured or when the server cannot say which backend is in use. Supabase
 * is used only when the server says data is not on AWS: a fallback would send
 * a CFDI to the old database while the trip lives on AWS.
 */
export async function browserFunctionsCaller(): Promise<FunctionsCaller | null> {
  const selected = await functionsBackend().catch(() => null);
  if (!selected) return null;
  return selected.backend === 'supabase'
    ? createBrowserSupabase()
    : functionsClient(selected.url, throughServer);
}

/**
 * The same for a function that takes no session (`redeem-invitation`: the
 * person has no account yet). On AWS the browser calls the Lambda itself,
 * without a token: its rate limit counts the visitor's address, which would
 * be the web server's for everyone if the call went through it.
 */
export async function publicFunctionsCaller(): Promise<FunctionsCaller | null> {
  const selected = await functionsBackend().catch(() => null);
  if (!selected) return null;
  if (selected.backend === 'supabase') return createBrowserSupabase();
  const { url } = selected;
  return functionsClient(
    url,
    createAwsDataFetch({ url, accessToken: () => Promise.resolve(null) }),
  );
}
