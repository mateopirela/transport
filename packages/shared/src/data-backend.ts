// Where the web and the app read and write data (AWS8, docs/plan-aws.md §8).
//
// DATA_BACKEND picks the server behind supabase-js:
//   - `supabase` (the default): the Supabase project, exactly as before;
//   - `aws`: PostgREST on AWS (infra/src/stacks/api-stack.ts), at DATA_URL.
//     It serves the same `/rest/v1` routes, so every `.from()` and `.rpc()`
//     works unchanged, and it verifies the Cognito access token (AWS7)
//     instead of a Supabase session. Only with AUTH_BACKEND=cognito.
//
// Anything but a complete AWS configuration means Supabase, so a missing or
// mistyped value never moves production users. Nothing here is secret: the
// URL is public and every request carries the user's own token.

export type DataBackend = 'supabase' | 'aws';

export type DataConfig =
  { readonly backend: 'supabase' } | { readonly backend: 'aws'; readonly url: string };

/**
 * supabase-js refuses to start without a key. PostgREST on AWS needs none
 * (there is no anon key: anon is a request without a token), so the client
 * gets this placeholder and `createAwsDataFetch` never lets it leave.
 */
export const AWS_DATA_PLACEHOLDER_KEY = 'aws-postgrest-no-key';

/** Reads DATA_BACKEND and DATA_URL; https only (http on loopback, for tests). */
export function resolveDataConfig(
  backend: string | undefined | null,
  url: string | undefined | null,
): DataConfig {
  if ((backend ?? '').trim().toLowerCase() !== 'aws') return { backend: 'supabase' };
  const parsed = parseDataUrl(url);
  return parsed ? { backend: 'aws', url: parsed } : { backend: 'supabase' };
}

function parseDataUrl(value: string | undefined | null): string | null {
  const raw = (value ?? '').trim();
  if (!raw) return null;
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  const loopback = url.hostname === '127.0.0.1' || url.hostname === 'localhost';
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && loopback)) return null;
  if (url.username || url.password || url.search || url.hash) return null;
  if (url.pathname !== '/' && url.pathname !== '') return null;
  return url.origin;
}

type Fetch = (input: string | URL | Request, init?: RequestInit) => Promise<Response>;

/**
 * The `global.fetch` of a supabase-js client on AWS. supabase-js sends the
 * key as `apikey` and, without a Supabase session, as the bearer token; for
 * requests to the data API this replaces both with the user's Cognito access
 * token, or sends no token at all (anon) when nobody is signed in. Requests
 * to any other origin pass through untouched and never get the token.
 */
export function createAwsDataFetch(options: {
  /** Base URL of the data API (resolveDataConfig). */
  url: string;
  /** The signed-in user's access token, refreshed if needed; null when signed out. */
  accessToken: () => Promise<string | null>;
  fetch?: Fetch;
}): Fetch {
  const base = options.url.replace(/\/+$/u, '');
  const send: Fetch = options.fetch ?? ((input, init) => fetch(input, init));
  return async (input, init) => {
    const target = input instanceof Request ? input.url : String(input);
    if (target !== base && !target.startsWith(`${base}/`)) return send(input, init);
    const headers = new Headers(input instanceof Request ? input.headers : undefined);
    new Headers(init?.headers).forEach((value, key) => headers.set(key, value));
    headers.delete('apikey');
    headers.delete('authorization');
    const token = await options.accessToken();
    if (token) headers.set('authorization', `Bearer ${token}`);
    return send(input, { ...init, headers });
  };
}
