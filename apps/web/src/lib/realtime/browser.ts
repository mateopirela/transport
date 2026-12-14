import {
  createRealtimeClient,
  decodeJwtPayload,
  resolveRealtimeHost,
  type RealtimeClient,
  type RealtimeHandlers,
} from '@transport/shared';

import { realtimeAccessToken } from './actions';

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
// Decided once per page load: whether this deployment's realtime is on AWS.
let onAws: Promise<boolean> | null = null;

/**
 * Follows `channel` on AppSync Events when realtime is on AWS, or runs
 * `supabase` (the page's Supabase Realtime subscription) otherwise. Returns
 * the cleanup of whichever started.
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
  onAws ??= accessToken().then((token) => token !== null);
  void onAws.then((aws) => {
    if (closed) return;
    if (!aws) {
      stop = supabase();
      return;
    }
    if (!channel) return;
    client ??= createRealtimeClient({ httpHost, realtimeHost, accessToken });
    stop = client.subscribe(channel, handlers);
  });
  return () => {
    closed = true;
    stop?.();
  };
}
