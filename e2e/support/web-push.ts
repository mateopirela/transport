import { createECDH, randomBytes } from 'node:crypto';

import type { BrowserContext } from '@playwright/test';

/** A public VAPID key made for this run; its private half is thrown away. */
export function throwawayVapidPublicKey(): string {
  return createECDH('prime256v1').generateKeys('base64url');
}

/**
 * Chromium under test has no push service, so the browser's side of a
 * subscription is simulated and kept in localStorage, as the real one is kept
 * by the browser between pages. The service worker, the page and the server
 * are the real ones. Nothing connects to the endpoint. `run` keeps it unique.
 */
export async function simulatePushService(context: BrowserContext, run: number): Promise<void> {
  const keys = {
    p256dh: throwawayVapidPublicKey(),
    auth: randomBytes(16).toString('base64url'),
  };
  await context.addInitScript(
    ({ run, keys }) => {
      const STORE = 'e2e.push';
      const bytes = (value: string) =>
        Uint8Array.from(atob(value.replace(/-/gu, '+').replace(/_/gu, '/')), (c) => c.charCodeAt(0))
          .buffer;
      const read = () => {
        const saved = localStorage.getItem(STORE);
        if (!saved) return null;
        const { endpoint, key } = JSON.parse(saved) as { endpoint: string; key: string };
        return {
          endpoint,
          options: { applicationServerKey: bytes(key), userVisibleOnly: true },
          getKey: (name: 'p256dh' | 'auth') => bytes(keys[name]),
          unsubscribe: () => {
            localStorage.removeItem(STORE);
            return Promise.resolve(true);
          },
        };
      };
      Object.assign(PushManager.prototype, {
        getSubscription: () => Promise.resolve(read()),
        subscribe: ({ applicationServerKey }: { applicationServerKey: string }) => {
          const count = Number(localStorage.getItem(`${STORE}.count`) ?? 0) + 1;
          localStorage.setItem(`${STORE}.count`, String(count));
          const endpoint = `https://fcm.googleapis.com/fcm/send/e2e-${run}-${count}`;
          localStorage.setItem(STORE, JSON.stringify({ endpoint, key: applicationServerKey }));
          return Promise.resolve(read());
        },
      });
      Notification.requestPermission = () => Promise.resolve('granted');
    },
    { run, keys },
  );
}
