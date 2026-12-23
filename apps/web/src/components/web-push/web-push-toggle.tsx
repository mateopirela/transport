'use client';

import { webPushCopy } from '@transport/shared';
import { useEffect, useState } from 'react';

import { Button } from '@/components/ui/button';
import { Group } from '@/components/ui/group';
import { Notice } from '@/components/ui/notice';
import { needsHomeScreen, webPushDevice } from '@/lib/web-push/browser';

const c = webPushCopy;

type State = 'loading' | 'unsupported' | 'iphone' | 'off' | 'on';

/** "Activar avisos en este dispositivo" (M4), in the inbox of Logística. */
export function WebPushToggle({ userId, vapidKey }: { userId: string; vapidKey: string }) {
  const [state, setState] = useState<State>('loading');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let mounted = true;
    const read = async (): Promise<State> => {
      const device = webPushDevice();
      if (!device) return needsHomeScreen() ? 'iphone' : 'unsupported';
      return (await device.isActive(userId).catch(() => false)) ? 'on' : 'off';
    };
    void read().then((next) => {
      if (mounted) setState(next);
    });
    return () => {
      mounted = false;
    };
  }, [userId]);

  if (state === 'loading' || state === 'unsupported') return null;

  const activate = async () => {
    setBusy(true);
    setError(null);
    const result =
      (await webPushDevice()
        ?.activate(userId, vapidKey)
        .catch(() => 'failed' as const)) ?? 'failed';
    if (result === 'active') setState('on');
    else setError(c[result]);
    setBusy(false);
  };
  const deactivate = async () => {
    setBusy(true);
    setError(null);
    if (
      await webPushDevice()
        ?.deactivate()
        .catch(() => false)
    )
      setState('off');
    else setError(c.deactivateFailed);
    setBusy(false);
  };

  return (
    <Group label={c.title} className="mb-6" data-testid="web-push">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-3 px-4 py-3.5">
        <p className="min-w-0 flex-1 basis-64 text-subhead text-text-dim" aria-live="polite">
          {state === 'iphone' ? c.iphone : state === 'on' ? c.active : c.description}
        </p>
        {state === 'off' && (
          <Button size="sm" loading={busy} onClick={() => void activate()}>
            {c.activate}
          </Button>
        )}
        {state === 'on' && (
          <Button variant="secondary" size="sm" loading={busy} onClick={() => void deactivate()}>
            {c.deactivate}
          </Button>
        )}
      </div>
      {error && <Notice tone="error">{error}</Notice>}
    </Group>
  );
}
