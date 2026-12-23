'use client';

import { registerWebPush, unregisterWebPush } from './actions';
import { createWebPushDevice, type WebPushDevice } from './device';

let device: WebPushDevice | null = null;

/** This browser's notifications, or null where the browser has none. */
export function webPushDevice(): WebPushDevice | null {
  if (
    typeof window === 'undefined' ||
    !('serviceWorker' in navigator) ||
    !('PushManager' in window) ||
    !('Notification' in window)
  ) {
    return null;
  }
  device ??= createWebPushDevice({
    workers: navigator.serviceWorker,
    storage: window.localStorage,
    requestPermission: () => Notification.requestPermission(),
    api: { register: registerWebPush, unregister: unregisterWebPush },
  });
  return device;
}

/** iPhone and iPad give notifications only to a page opened from the home screen. */
export function needsHomeScreen(): boolean {
  return (
    'standalone' in navigator &&
    (navigator as { standalone?: boolean }).standalone === false &&
    navigator.maxTouchPoints > 1
  );
}
