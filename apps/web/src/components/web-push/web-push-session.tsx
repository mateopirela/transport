'use client';

import { useEffect } from 'react';

import { webPushDevice } from '@/lib/web-push/browser';

/**
 * Keeps the browser notifications (M4) with the account that is signed in:
 * the ones another account left on in this browser are turned off. It draws
 * nothing, and does nothing in a browser where nobody turned them on.
 */
export function WebPushSession({
  userId,
  keep,
  vapidKey,
}: {
  userId: string;
  keep: boolean;
  vapidKey: string | null;
}) {
  useEffect(() => {
    void webPushDevice()?.sync(userId, { keep, vapidKey });
  }, [userId, keep, vapidKey]);
  return null;
}
