import {
  createRealtimeClient,
  decodeJwtPayload,
  resolveRealtimeHost,
  type RealtimeClient,
  type RealtimeHandlers,
} from '@transport/shared';

import { realtimeAccessToken, realtimeIsOnAws } from './actions';

// Realtime of the web pages (AWS10). With NEXT_PUBLIC_REALTIME_HOST set and
// the data on AWS, the pages follow AppSync Events channels (one WebSocket
// per tab); otherwise, and always in production until the cutover, they keep
// Supabase Realtime exactly as before.

const host = resolveRealtimeHost(process.env.NEXT_PUBLIC_REALTIME_HOST);

/** A token is reused until a minute before it expires. */
const TOKEN_MARGIN_SECONDS = 60;
let cached: { token: string; exp: number } | null = null;
let pending: Promise<string | null> | null = null;

async function accessToken(): Promise<string | null> {
  const now = Date.now() / 1000;
  if (cached && cached.exp - TOKEN_MARGIN_SECONDS > now) return cached.token;
  pending ??= realtimeAccessToken()
    .then((token) => {
      const exp = token ? decodeJwtPayload(token)?.exp : undefined;
      cached = token && typeof exp === 'number' ? { token, exp } : null;
      return token;
    })
    .catch(() => null)
    .finally(() => {
      pending = null;
    });
  return pending;
}

let client: RealtimeClient | null = null;
// Decided once per page load, from configuration alone (not from whether a
// token came back): whether this deployment's realtime is on AWS. A failed
// call (network, server error) is forgotten so the next attempt asks again.
let onAws: Promise<boolean> | null = null;
/** Wait before asking again when the server could not say where realtime is. */
export const BACKEND_RETRY_MS = 5000;

function realtimeBackendIsAws(): Promise<boolean> {
  onAws ??= realtimeIsOnAws().catch((error: unknown) => {
    onAws = null;
    throw error;
  });
  return onAws;
}

/**
 * Follows `channel` on AppSync Events when realtime is on AWS, or runs
 * `supabase` (the page's Supabase Realtime subscription) otherwise. Returns
 * the cleanup of whichever started. On AWS a token that fails to refresh
 * does not switch the page to Supabase: the AppSync client keeps retrying.
 */
export function subscribeRealtime(
  channel: string | null,
  handlers: RealtimeHandlers,
  supabase: () => () => void,
): () => void {
  if (!host) return supabase();
  const { httpHost, realtimeHost } = host;
  let stop: (() => void) | null = null;
  let closed = false;
  let retry: ReturnType<typeof setTimeout> | null = null;
  const start = () => {
    retry = null;
    realtimeBackendIsAws().then(
      (aws) => {
        if (closed) return;
        if (!aws) {
          stop = supabase();
          return;
        }
        if (!channel) return;
        client ??= createRealtimeClient({ httpHost, realtimeHost, accessToken });
        stop = client.subscribe(channel, handlers);
      },
      () => {
        if (!closed) retry = setTimeout(start, BACKEND_RETRY_MS);
      },
    );
  };
  start();
  return () => {
    closed = true;
    if (retry !== null) clearTimeout(retry);
    stop?.();
  };
}
