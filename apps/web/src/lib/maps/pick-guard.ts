/**
 * Decides which asynchronous pick of a place search may still update the
 * field (AWS2). Details load after the person picks; meanwhile they may type
 * again, pick another suggestion or the search may give way to the preset
 * cities (it unmounts). Only the latest pick, while the search is still on
 * screen, may write the place: an old reply must never overwrite a newer
 * address in the hidden fields the load saves.
 */
export interface PickGuard {
  /** A new pick: invalidates the ones before it. */
  start: () => number;
  /** Typing again or leaving the screen: no pending pick may write. */
  invalidate: () => void;
  /** Whether the pick `token` may still write. */
  isCurrent: (token: number) => boolean;
}

export function createPickGuard(): PickGuard {
  let latest = 0;
  return {
    start: () => ++latest,
    invalidate: () => {
      latest += 1;
    },
    isCurrent: (token) => token === latest,
  };
}
