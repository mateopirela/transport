import { useSyncExternalStore } from 'react';

/** Nothing to listen to: whether the page is hydrated never changes afterwards. */
const noSubscription = () => () => undefined;

/** False while the page is only server HTML, true once React runs it. */
export function useHydrated(): boolean {
  return useSyncExternalStore(
    noSubscription,
    () => true,
    () => false,
  );
}
