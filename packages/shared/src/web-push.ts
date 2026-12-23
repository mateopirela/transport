// Browser notifications (Web Push) of Logística (M4, M-D2): what a browser's
// subscription looks like. The endpoint comes from the browser and the server
// later sends requests to it, so only the push services of the browsers are
// accepted. Postgres checks the same (is_web_push_endpoint).
import { z } from 'zod';

import { normalizeWebPushEndpoint } from './web-push-endpoint';

export const webPushSubscriptionSchema = z.object({
  endpoint: z.string().refine((value) => normalizeWebPushEndpoint(value) !== null),
  /** The browser's public key: 65 bytes, base64url (an uncompressed point starts with "B"). */
  p256dh: z.string().regex(/^B[\w-]{86}$/u),
  /** The browser's secret: 16 bytes, base64url. */
  auth: z.string().regex(/^[\w-]{22}$/u),
});

export type WebPushSubscription = z.infer<typeof webPushSubscriptionSchema>;

/** A VAPID public key as the browser takes it, or null when it is missing or malformed. */
export function vapidPublicKey(value: string | null | undefined): string | null {
  const key = value?.trim();
  return key && /^B[\w-]{86}$/u.test(key) ? key : null;
}
