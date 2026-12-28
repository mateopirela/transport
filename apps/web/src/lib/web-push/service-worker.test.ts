import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

import { webPushCopy } from '@transport/shared';
import { describe, expect, it, vi } from 'vitest';

const source = readFileSync(new URL('../../../public/web-push-sw.js', import.meta.url), 'utf8');
const ORIGIN = 'https://transport.test';

/** Runs the real file with a fake worker scope. */
function worker(open: string[] = []) {
  const listeners = new Map<string, (event: unknown) => void>();
  const showNotification = vi.fn(() => Promise.resolve());
  const openWindow = vi.fn(() => Promise.resolve());
  const focus = vi.fn();
  runInNewContext(source, {
    URL,
    self: {
      location: { origin: ORIGIN },
      registration: { showNotification },
      addEventListener: (type: string, listener: (event: unknown) => void) =>
        listeners.set(type, listener),
    },
    clients: {
      matchAll: () => Promise.resolve(open.map((url) => ({ url, focus: () => focus(url) }))),
      openWindow,
    },
  });
  const fire = async (type: string, event: object) => {
    let done: Promise<unknown> | undefined;
    listeners.get(type)?.({ ...event, waitUntil: (work: Promise<unknown>) => (done = work) });
    await done;
  };
  return { listeners, showNotification, openWindow, focus, fire };
}

const click = (path: unknown) => ({ notification: { close: vi.fn(), data: { path } } });

describe('service worker of the browser notifications (M4)', () => {
  it('only listens to notices and clicks: it never touches the requests', () => {
    expect([...worker().listeners.keys()]).toEqual(['push', 'notificationclick']);
  });

  it('shows the notice it receives', async () => {
    const w = worker();
    const notice = { id: 'n1', title: 'T', body: 'B', path: '/logistica/cargas/1?tab=a#x' };
    await w.fire('push', { data: { json: () => notice } });
    await w.fire('push', { data: { json: () => ({ ...notice, path: '/logistica/cargas/1' }) } });
    expect(w.showNotification.mock.calls).toEqual([
      ['T', { body: 'B', tag: 'n1', lang: 'es-MX', data: { path: '/logistica/notificaciones' } }],
      ['T', { body: 'B', tag: 'n1', lang: 'es-MX', data: { path: '/logistica/cargas/1' } }],
    ]);
  });

  it('still shows something when the notice cannot be read', async () => {
    for (const data of [
      null,
      {
        json: () => {
          throw new Error('not JSON');
        },
      },
      { json: () => null },
    ]) {
      const w = worker();
      await w.fire('push', { data });
      expect(w.showNotification).toHaveBeenCalledWith(
        webPushCopy.fallback.title,
        expect.objectContaining({ body: webPushCopy.fallback.body }),
      );
    }
  });

  it('names the app of the home screen as the shared copy does', () => {
    const manifest: unknown = JSON.parse(
      readFileSync(new URL('../../../public/logistica.webmanifest', import.meta.url), 'utf8'),
    );
    expect(manifest).toMatchObject({
      name: webPushCopy.app.name,
      short_name: webPushCopy.app.shortName,
    });
  });

  it('opens only screens of Logística', async () => {
    for (const [path, opened] of [
      ['/logistica/cargas/1', '/logistica/cargas/1'],
      ['/logistica', '/logistica'],
      ['https://evil.test/logistica', '/logistica/notificaciones'],
      ['//evil.test', '/logistica/notificaciones'],
      ['/logistica.evil', '/logistica/notificaciones'],
      ['/admin', '/logistica/notificaciones'],
      ['/logistica/../admin', '/logistica/notificaciones'],
      [undefined, '/logistica/notificaciones'],
    ]) {
      const w = worker();
      await w.fire('notificationclick', click(path));
      expect(w.openWindow, String(path)).toHaveBeenCalledWith(`${ORIGIN}${opened}`);
    }
  });

  it('goes to the tab that already shows it', async () => {
    const w = worker([`${ORIGIN}/logistica/cargas/1`]);
    await w.fire('notificationclick', click('/logistica/cargas/1'));
    expect(w.focus).toHaveBeenCalled();
    expect(w.openWindow).not.toHaveBeenCalled();
  });
});
