// Where the web and the app read and write data (AWS8, docs/plan-aws.md §8).
//
// DATA_BACKEND picks the server behind supabase-js:
//   - `supabase` (the default): the Supabase project, exactly as before;
//   - `aws`: PostgREST on AWS (infra/src/stacks/api-stack.ts), at DATA_URL.
//     It serves the same `/rest/v1` routes, so every `.from()` and `.rpc()`
//     works unchanged, and it verifies the Cognito access token (AWS7)
//     instead of a Supabase session. The same URL serves the Edge Functions
//     on Lambda at `/functions/v1/<name>` (AWS15, behind AWS WAF), the path
//     `functions.invoke` builds. Only with AUTH_BACKEND=cognito.
//
// Anything but a complete AWS configuration means Supabase, so a missing or
// mistyped value never moves production users. Nothing here is secret: the
// URL is public and every request carries the user's own token.

import { decodeJwtPayload } from './auth/cognito';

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

/** What `auth.getSession()` of a client on AWS gives: the Cognito access token and its platform user. */
export interface AwsDataSession {
  readonly access_token: string;
  readonly user: { readonly id: string };
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;

/**
 * The session of a Cognito access token (AWS7 pre token trigger): the token
 * itself and its `app_user_id`. Null for anything else (an ID token, no
 * platform user). The signature is not checked: whoever receives the token
 * (PostgREST, the storage signer) verifies it.
 */
export function awsDataSession(accessToken: string | null): AwsDataSession | null {
  if (!accessToken) return null;
  const claims = decodeJwtPayload(accessToken);
  if (!claims || claims.token_use !== 'access') return null;
  const userId = claims.app_user_id;
  if (typeof userId !== 'string' || !UUID.test(userId)) return null;
  return { access_token: accessToken, user: { id: userId.toLowerCase() } };
}

/**
 * Splits a supabase-js client between the two backends while data is on AWS
 * (AWS8). `aws` is the client created with `createAwsDataFetch` and serves
 * `.from()`, `.rpc()` and `.schema()` (PostgREST on AWS) and, since AWS15,
 * `.functions` (the Lambdas at `<DATA_URL>/functions/v1/<name>`, called with
 * the Cognito access token). Everything else stays where it is today:
 *
 *   - `auth`, `storage` and realtime go to `supabase` (the Supabase client of
 *     the same user), so registration, password recovery and the buckets
 *     that did not move keep working;
 *   - `auth.getSession()` answers with the Cognito access token and its
 *     platform user (`awsDataSession`), so the S3 signer (AWS6) and the
 *     offline queues of the app use the token PostgREST accepts;
 *   - `auth.onAuthStateChange()` stays on `aws`, whose auth never holds a
 *     session: Cognito says who is signed in, and a Supabase session left
 *     on the device (another user) must not trigger the cleanups that
 *     listen to it (the app deletes another user's unsent points there).
 *
 * Without `supabase` those parts stay on `aws` (they answer 404).
 */
export function routeAwsDataClient<T extends object>(
  aws: T,
  options: { accessToken: () => Promise<string | null>; supabase: T | null },
): T {
  const fallback = (options.supabase ?? aws) as Record<PropertyKey, unknown>;
  const fallbackAuth = fallback.auth as object;
  const awsAuth = (aws as Record<PropertyKey, unknown>).auth as Record<PropertyKey, unknown>;
  const onAuthStateChange = (awsAuth.onAuthStateChange as () => unknown).bind(awsAuth);
  const getSession = async () => ({
    data: { session: awsDataSession(await options.accessToken()) },
    error: null,
  });
  const auth = new Proxy(fallbackAuth, {
    get(target, prop) {
      if (prop === 'getSession') return getSession;
      if (prop === 'onAuthStateChange') return onAuthStateChange;
      const value: unknown = Reflect.get(target, prop, target);
      return typeof value === 'function' ? (value as () => unknown).bind(target) : value;
    },
  });
  const AWS_PARTS = new Set<PropertyKey>(['from', 'rpc', 'schema', 'functions']);
  return new Proxy(aws, {
    get(target, prop) {
      if (prop === 'auth') return auth;
      const owner = AWS_PARTS.has(prop) ? target : (fallback as object);
      const value: unknown = Reflect.get(owner, prop, owner);
      return typeof value === 'function' ? (value as () => unknown).bind(owner) : value;
    },
  });
}
