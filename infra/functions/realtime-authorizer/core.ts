// AWS10 · Lambda authorizer of the AppSync Events API (docs/plan-aws.md §3).
//
// AppSync calls it before every WebSocket connect and every subscribe with
// the token the client sent: the user's Cognito access token. It holds no
// rules and no keys. It asks Postgres, through PostgREST on AWS (AWS8), with
// that same token:
//
//   POST <DATA_URL>/rest/v1/rpc/realtime_channel_allowed  {"p_channel": ...}
//
// PostgREST verifies the token (signature, expiry, JWKS of the user pool) and
// auth.check_request() refuses anything that is not a platform access token;
// the function answers with the caller's RLS policies
// (supabase/migrations/20261216000000_realtime_signals.sql). Only a literal
// `true` authorizes. Anything else (an error, a timeout, a 401) denies.
//
// Publishing is never authorized here: only the publisher Lambda publishes,
// with IAM (realtime-stack.ts).

/** What AppSync sends (configure-event-api-auth.html, AWS_LAMBDA authorization). */
export interface AuthorizerEvent {
  authorizationToken?: string | null;
  requestContext?: {
    operation?: string | null;
    channelNamespaceName?: string | null;
    channel?: string | null;
  } | null;
}

export interface AuthorizerResult {
  isAuthorized: boolean;
  /** Seconds AppSync caches this answer for this token, channel and operation. */
  ttlOverride: number;
}

export interface AuthorizerDeps {
  /** Base URL of the data API (the /transport/api/url parameter), without /rest/v1. */
  dataUrl: string;
  fetch: typeof fetch;
  /** Seconds since the epoch. */
  now: () => number;
  log: (entry: Record<string, unknown>) => void;
}

/** How long an allowed answer is cached: short, so a revoked access ends soon. */
export const ALLOW_TTL_SECONDS = 60;
/** Time the data API has to answer; AppSync gives the authorizer 10 s at most. */
export const DATA_API_TIMEOUT_MS = 4000;
/** A Cognito access token is about 1 KB; anything far bigger is not one. */
const MAX_TOKEN_LENGTH = 8192;

const JWT = /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/u;
const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';

/**
 * The channels a client may subscribe to (the same shapes that Postgres
 * checks; anything else is refused before asking it). No wildcards.
 */
export const SUBSCRIBE_CHANNEL = new RegExp(
  `^/(?:(?:chat|user)/${UUID}|refresh/[a-z-]{1,40}/${UUID}(?:/${UUID})?)$`,
  'u',
);

/** The bare token: AppSync passes the header as sent, maybe with "Bearer ". */
export function bareToken(value: string | null | undefined): string | null {
  if (typeof value !== 'string') return null;
  const token = value.replace(/^Bearer\s+/iu, '').trim();
  if (token.length === 0 || token.length > MAX_TOKEN_LENGTH || !JWT.test(token)) return null;
  return token;
}

/** `exp` of a JWT, read without verifying it: only to bound the cache. */
export function tokenExpiry(token: string): number | null {
  const payload = token.split('.')[1];
  if (!payload) return null;
  try {
    const claims: unknown = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    if (claims && typeof claims === 'object' && 'exp' in claims) {
      const exp = (claims as { exp: unknown }).exp;
      return typeof exp === 'number' && Number.isFinite(exp) ? exp : null;
    }
  } catch {
    // Not JSON: PostgREST refuses it anyway.
  }
  return null;
}

const DENY: AuthorizerResult = { isAuthorized: false, ttlOverride: 0 };

export async function authorize(
  event: AuthorizerEvent,
  deps: AuthorizerDeps,
): Promise<AuthorizerResult> {
  const operation = event.requestContext?.operation ?? null;
  const done = (result: AuthorizerResult, reason: string) => {
    // Never the token or the channel (it names a user or a conversation).
    deps.log({ operation, authorized: result.isAuthorized, reason });
    return result;
  };

  const token = bareToken(event.authorizationToken);
  if (!token) return done(DENY, 'malformed_token');

  let channel: string | null;
  if (operation === 'EVENT_CONNECT') {
    channel = null;
  } else if (operation === 'EVENT_SUBSCRIBE') {
    channel = event.requestContext?.channel ?? null;
    if (typeof channel !== 'string' || !SUBSCRIBE_CHANNEL.test(channel)) {
      return done(DENY, 'channel_not_allowed');
    }
  } else {
    // EVENT_PUBLISH or anything new: clients never publish.
    return done(DENY, 'operation_not_allowed');
  }

  const exp = tokenExpiry(token);
  const now = deps.now();
  if (exp !== null && exp <= now) return done(DENY, 'expired');

  let response: Response;
  try {
    response = await deps.fetch(`${deps.dataUrl}/rest/v1/rpc/realtime_channel_allowed`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${token}`,
        'content-type': 'application/json',
        accept: 'application/json',
      },
      body: JSON.stringify({ p_channel: channel }),
      signal: AbortSignal.timeout(DATA_API_TIMEOUT_MS),
    });
  } catch {
    return done(DENY, 'data_api_unreachable');
  }
  if (!response.ok) return done(DENY, `data_api_${response.status}`);
  let allowed: unknown;
  try {
    allowed = await response.json();
  } catch {
    return done(DENY, 'data_api_bad_body');
  }
  if (allowed !== true) return done(DENY, 'denied_by_postgres');

  // Cached at most until the token expires.
  const ttl = exp === null ? 0 : Math.max(0, Math.min(ALLOW_TTL_SECONDS, Math.floor(exp - now)));
  return done({ isAuthorized: true, ttlOverride: ttl }, 'allowed');
}

/** DATA_URL as the stack passes it: https only, no path. */
export function parseDataUrl(value: string | undefined): string | null {
  if (!value) return null;
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash) {
    return null;
  }
  return url.origin;
}
