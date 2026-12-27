// The address a browser gives for its notifications (M4). Alone, without zod,
// so the Edge Function dispatch-notifications checks it again before sending.

export const WEB_PUSH_ENDPOINT_MAX = 1024;

/** Chrome and most Android browsers (FCM), Firefox and Safari. */
const HOSTS: ReadonlySet<string> = new Set([
  'fcm.googleapis.com',
  'updates.push.services.mozilla.com',
  'web.push.apple.com',
]);

/** Edge on Windows: one subdomain per region (wns2-par02p.notify.windows.com). */
const WNS_HOST = /^[a-z0-9-]+\.notify\.windows\.com$/u;

const CANONICAL = /^https:\/\/[a-z0-9.-]+\/[\w.~:/?&=%+-]+$/u;

/**
 * `input` when it is an https address of a known push service, else null: no
 * other host, user, port, fragment or odd character. The URL parser must read
 * the same text, so nothing is accepted that a client would resolve otherwise.
 */
export function normalizeWebPushEndpoint(input: string | null | undefined): string | null {
  if (typeof input !== 'string' || input.length > WEB_PUSH_ENDPOINT_MAX) return null;
  if (!CANONICAL.test(input)) return null;
  let url: URL;
  try {
    url = new URL(input);
  } catch {
    return null;
  }
  if (url.href !== input || url.port !== '') return null;
  return HOSTS.has(url.hostname) || WNS_HOST.test(url.hostname) ? input : null;
}
