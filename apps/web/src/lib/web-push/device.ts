// The browser notifications of this browser (M4): whose they are and how they
// are turned on and off. Everything it touches is passed in, so the order of
// things (sign-out, another account, new keys) is unit-tested.
import type { WebPushSubscription } from '@transport/shared';

import type { RegisterResult } from './actions';

export const WEB_PUSH_WORKER = '/web-push-sw.js';
export const WEB_PUSH_SCOPE = '/logistica/';
/** localStorage: the account that turned the notices on in this browser. */
export const WEB_PUSH_OWNER_KEY = 'transport.web-push.owner';
/** Longest the sign-out waits for the cleanup. */
export const WEB_PUSH_RELEASE_TIMEOUT_MS = 5000;

export interface WebPushBrowser {
  workers: Pick<ServiceWorkerContainer, 'getRegistration' | 'register'>;
  storage: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;
  requestPermission: () => Promise<NotificationPermission>;
  api: {
    register: (subscription: WebPushSubscription) => Promise<RegisterResult>;
    unregister: (subscription: { endpoint: string; auth: string }) => Promise<boolean>;
  };
}

export type ActivateResult = 'active' | 'blocked' | 'dismissed' | 'failed';

function base64Url(buffer: ArrayBuffer | null): string {
  if (!buffer) return '';
  return btoa(String.fromCharCode(...new Uint8Array(buffer)))
    .replace(/\+/gu, '-')
    .replace(/\//gu, '_')
    .replace(/=+$/u, '');
}

function serialize(subscription: PushSubscription): WebPushSubscription {
  return {
    endpoint: subscription.endpoint,
    p256dh: base64Url(subscription.getKey('p256dh')),
    auth: base64Url(subscription.getKey('auth')),
  };
}

export function createWebPushDevice(browser: WebPushBrowser, timeoutMs?: number) {
  const { workers, storage, api } = browser;
  const releaseTimeout = timeoutMs ?? WEB_PUSH_RELEASE_TIMEOUT_MS;

  // One thing at a time: a sign-out never overlaps a registration.
  let queue: Promise<unknown> = Promise.resolve();
  const inOrder = <T>(task: () => Promise<T>): Promise<T> => {
    const run = queue.then(task);
    queue = run.catch(() => undefined);
    return run;
  };

  const current = async (): Promise<PushSubscription | null> =>
    (await (await workers.getRegistration(WEB_PUSH_SCOPE))?.pushManager?.getSubscription()) ?? null;

  const forget = async (subscription: PushSubscription): Promise<boolean> => {
    const { endpoint, auth } = serialize(subscription);
    // Both, even if one fails: without the browser's side the address is
    // dead, and without the server's nothing is sent to it.
    const [server, local] = await Promise.all([
      api.unregister({ endpoint, auth }).catch(() => false),
      subscription.unsubscribe().catch(() => false),
    ]);
    if (server || local) storage.removeItem(WEB_PUSH_OWNER_KEY);
    return server || local;
  };

  const subscribe = async (vapidKey: string): Promise<PushSubscription> => {
    const registration = await workers.register(WEB_PUSH_WORKER, { scope: WEB_PUSH_SCOPE });
    if (!registration.active) await activated(registration);
    return registration.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: vapidKey,
    });
  };

  return {
    /** Whether `userId` gets the notices in this browser. */
    async isActive(userId: string): Promise<boolean> {
      return storage.getItem(WEB_PUSH_OWNER_KEY) === userId && (await current()) !== null;
    },

    /** Call from the click: the browser asks for the permission right away. */
    async activate(userId: string, vapidKey: string): Promise<ActivateResult> {
      const permission = await browser.requestPermission();
      if (permission !== 'granted') return permission === 'denied' ? 'blocked' : 'dismissed';
      return inOrder(async () => {
        try {
          // Whatever was here (another account's, or with old keys) goes first.
          const previous = await current();
          if (previous) await forget(previous);
          const subscription = await subscribe(vapidKey);
          if ((await api.register(serialize(subscription))) === 'ok') {
            storage.setItem(WEB_PUSH_OWNER_KEY, userId);
            return 'active';
          }
          await forget(subscription);
          return 'failed';
        } catch {
          return 'failed';
        }
      });
    },

    /** Turns them off here. False when neither the server nor the browser could. */
    deactivate(): Promise<boolean> {
      return inOrder(async () => {
        const subscription = await current();
        return subscription ? forget(subscription) : true;
      });
    },

    /**
     * On each visit of a signed-in account. The notices another account left
     * on are removed; one's own follow the current session and keys.
     * `keep: false`: the account has not passed the second factor yet, so
     * its own wait.
     */
    sync(userId: string, options: { keep: boolean; vapidKey: string | null }): Promise<void> {
      return inOrder(async () => {
        const subscription = await current();
        if (!subscription) return;
        if (storage.getItem(WEB_PUSH_OWNER_KEY) !== userId) {
          await forget(subscription);
          return;
        }
        if (!options.keep) return;
        let own = subscription;
        const usedKey = base64Url(subscription.options.applicationServerKey);
        if (options.vapidKey && usedKey && usedKey !== options.vapidKey) {
          await forget(subscription);
          own = await subscribe(options.vapidKey);
          storage.setItem(WEB_PUSH_OWNER_KEY, userId);
        }
        // A deactivated employee, or an account that left Logística.
        if ((await api.register(serialize(own))) === 'refused') await forget(own);
      }).catch(() => undefined);
    },

    /**
     * Before the session ends. Bounded and never throws: if it cannot finish,
     * the session is gone and the dispatcher drops the browser by itself.
     */
    async release(): Promise<void> {
      let timer: ReturnType<typeof setTimeout> | undefined;
      const timeout = new Promise<void>((resolve) => {
        timer = setTimeout(resolve, releaseTimeout);
      });
      await Promise.race([this.deactivate().catch(() => undefined), timeout]);
      clearTimeout(timer);
    },
  };
}

export type WebPushDevice = ReturnType<typeof createWebPushDevice>;

/** Resolves when the worker that is installing takes over (subscribe needs it). */
function activated(registration: ServiceWorkerRegistration): Promise<void> {
  const worker = registration.installing ?? registration.waiting;
  if (!worker) return Promise.resolve();
  return new Promise((resolve, reject) => {
    worker.addEventListener('statechange', () => {
      if (worker.state === 'activated') resolve();
      if (worker.state === 'redundant') reject(new Error('the service worker was not installed'));
    });
  });
}
