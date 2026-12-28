import NetInfo from '@react-native-community/netinfo';

import { isOffline } from './network';

/**
 * Whether the phone is sure it has no connection (X10). Then what is saved on
 * it is used at once: with an expired session Supabase keeps trying to
 * refresh it for half a minute before any request fails.
 */
export async function knownOffline(): Promise<boolean> {
  return NetInfo.fetch().then(isOffline, () => false);
}

/** Calls `onOnline` each time the connection comes back. Returns the unsubscribe function. */
export function onReconnect(onOnline: () => void): () => void {
  let offline = false;
  return NetInfo.addEventListener((state) => {
    const now = isOffline(state);
    if (offline && !now) onOnline();
    offline = now;
  });
}
