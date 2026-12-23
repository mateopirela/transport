import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { RegisterResult } from './actions';
import { createWebPushDevice, WEB_PUSH_OWNER_KEY } from './device';

const KEY = 'BKey';
const bytes = (text: string) => Uint8Array.from(Buffer.from(text, 'base64url')).buffer;

/** A browser and a server that keep what they are told, with a log of the order. */
function setup() {
  const log: string[] = [];
  const store = new Map<string, string>();
  const server = new Map<string, string>();
  let count = 0;
  const state = {
    user: 'ana',
    permission: 'granted' as NotificationPermission,
    registerResult: 'ok' as RegisterResult,
    subscription: null as PushSubscription | null,
  };
  const pushManager = {
    getSubscription: () => Promise.resolve(state.subscription),
    subscribe: ({ applicationServerKey }: { applicationServerKey: string }) => {
      const endpoint = `https://fcm.googleapis.com/fcm/send/${++count}`;
      log.push(`subscribe ${count}`);
      state.subscription = {
        endpoint,
        options: { applicationServerKey: bytes(applicationServerKey) },
        getKey: (name: string) => bytes(name === 'auth' ? 'YXV0aA' : 'cDI1NmRo'),
        unsubscribe: () => {
          log.push('unsubscribe');
          state.subscription = null;
          return Promise.resolve(true);
        },
      } as unknown as PushSubscription;
      return Promise.resolve(state.subscription);
    },
  };
  const registration = { active: {}, pushManager } as unknown as ServiceWorkerRegistration;
  const api = {
    register: vi.fn(({ endpoint }: { endpoint: string }) => {
      log.push(`register ${state.user}`);
      if (state.registerResult === 'ok') server.set(endpoint, state.user);
      return Promise.resolve(state.registerResult);
    }),
    unregister: vi.fn(({ endpoint }: { endpoint: string }) => {
      log.push('unregister');
      server.delete(endpoint);
      return Promise.resolve(true);
    }),
  };
  const device = createWebPushDevice(
    {
      workers: {
        getRegistration: () => Promise.resolve(registration),
        register: () => Promise.resolve(registration),
      },
      storage: {
        getItem: (key) => store.get(key) ?? null,
        setItem: (key, value) => void store.set(key, value),
        removeItem: (key) => void store.delete(key),
      },
      requestPermission: () => Promise.resolve(state.permission),
      api,
    },
    20,
  );
  return { log, store, server, state, api, device };
}

describe('browser notifications of this browser (M4)', () => {
  let t: ReturnType<typeof setup>;
  beforeEach(() => {
    t = setup();
  });

  it('turns on for the account that asks', async () => {
    expect(await t.device.isActive('ana')).toBe(false);
    expect(await t.device.activate('ana', KEY)).toBe('active');
    expect([...t.server.values()]).toEqual(['ana']);
    expect(await t.device.isActive('ana')).toBe(true);
    expect(await t.device.isActive('beto')).toBe(false);
  });

  it('leaves nothing on without the permission, or when the server refuses', async () => {
    t.state.permission = 'denied';
    expect(await t.device.activate('ana', KEY)).toBe('blocked');
    t.state.permission = 'default';
    expect(await t.device.activate('ana', KEY)).toBe('dismissed');
    expect(t.log).toEqual([]);

    t.state.permission = 'granted';
    t.state.registerResult = 'refused';
    expect(await t.device.activate('ana', KEY)).toBe('failed');
    expect(t.state.subscription).toBeNull();
    expect(await t.device.isActive('ana')).toBe(false);
  });

  it('turns off on both sides', async () => {
    await t.device.activate('ana', KEY);
    expect(await t.device.deactivate()).toBe(true);
    expect(t.server.size).toBe(0);
    expect(t.state.subscription).toBeNull();
    expect(t.store.has(WEB_PUSH_OWNER_KEY)).toBe(false);
  });

  it('says so when neither side could be turned off', async () => {
    await t.device.activate('ana', KEY);
    t.api.unregister.mockRejectedValueOnce(new Error('offline'));
    Object.assign(t.state.subscription ?? {}, { unsubscribe: () => Promise.resolve(false) });
    expect(await t.device.deactivate()).toBe(false);
    expect(await t.device.isActive('ana')).toBe(true);
  });

  it('removes what another account left on, whatever the new account is', async () => {
    for (const keep of [true, false]) {
      t = setup();
      await t.device.activate('ana', KEY);
      t.state.user = 'beto';
      await t.device.sync('beto', { keep, vapidKey: KEY });
      expect(t.server.size).toBe(0);
      expect(t.state.subscription).toBeNull();
      expect(await t.device.isActive('ana')).toBe(false);
      expect(t.api.register).toHaveBeenCalledTimes(1);
    }
  });

  it('follows the new session of the same account, once the second factor is done', async () => {
    await t.device.activate('ana', KEY);
    await t.device.sync('ana', { keep: false, vapidKey: null });
    expect(t.api.register).toHaveBeenCalledTimes(1);
    expect(await t.device.isActive('ana')).toBe(true);
    await t.device.sync('ana', { keep: true, vapidKey: KEY });
    expect(t.api.register).toHaveBeenCalledTimes(2);
    expect(t.api.unregister).not.toHaveBeenCalled();
  });

  it('subscribes again when the platform key changes', async () => {
    await t.device.activate('ana', KEY);
    await t.device.sync('ana', { keep: true, vapidKey: 'BNew' });
    expect([...t.server.keys()]).toEqual(['https://fcm.googleapis.com/fcm/send/2']);
    expect(await t.device.isActive('ana')).toBe(true);
  });

  it('forgets a deactivated employee, but not on a passing failure', async () => {
    await t.device.activate('ana', KEY);
    t.state.registerResult = 'failed';
    await t.device.sync('ana', { keep: true, vapidKey: KEY });
    expect(await t.device.isActive('ana')).toBe(true);
    t.state.registerResult = 'refused';
    await t.device.sync('ana', { keep: true, vapidKey: KEY });
    expect(await t.device.isActive('ana')).toBe(false);
    expect(t.server.size).toBe(0);
  });

  it('does nothing in a browser where nobody turned them on', async () => {
    await t.device.sync('ana', { keep: true, vapidKey: KEY });
    await t.device.release();
    expect(t.log).toEqual([]);
  });

  it('releases before the sign-out, after a registration in flight', async () => {
    const turningOn = t.device.activate('ana', KEY);
    await Promise.resolve();
    await turningOn;
    const syncing = t.device.sync('ana', { keep: true, vapidKey: KEY });
    await t.device.release();
    await syncing;
    expect(t.log.slice(-3)).toEqual(['register ana', 'unregister', 'unsubscribe']);
    expect(t.server.size).toBe(0);
  });

  it('never holds the sign-out: a hung or failing server is left behind', async () => {
    await t.device.activate('ana', KEY);
    t.api.unregister.mockReturnValueOnce(new Promise(() => undefined));
    await expect(t.device.release()).resolves.toBeUndefined();
    t = setup();
    await t.device.activate('ana', KEY);
    t.api.unregister.mockRejectedValueOnce(new Error('offline'));
    await expect(t.device.release()).resolves.toBeUndefined();
    expect(t.state.subscription).toBeNull();
  });
});
