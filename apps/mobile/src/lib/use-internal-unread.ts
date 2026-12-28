import { useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';

import { internalUnread, UNREAD_REFRESH_MS } from './internal-chat-api';
import { supabase } from './supabase';

/**
 * The operator's unread messages of their coordinator about a trip, read
 * again while the screen is in focus, so a reply shows up without leaving it.
 * 0 without a trip to ask about (`null`: nobody to report to).
 */
export function useInternalUnread(tripId: string | null): number {
  const [unread, setUnread] = useState(0);
  useFocusEffect(
    useCallback(() => {
      if (!tripId) return undefined;
      let active = true;
      const refresh = () => {
        if (!supabase) return;
        internalUnread(supabase, tripId)
          .then((count) => active && setUnread(count))
          .catch(() => undefined);
      };
      refresh();
      const timer = setInterval(refresh, UNREAD_REFRESH_MS);
      return () => {
        active = false;
        clearInterval(timer);
      };
    }, [tripId]),
  );
  return unread;
}
