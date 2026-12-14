'use client';

import { refreshChannel, type RefreshColumn, type RefreshTable } from '@transport/shared';
import { useRouter } from 'next/navigation';
import { useEffect } from 'react';

import { subscribeRealtime } from '@/lib/realtime/browser';
import { channelTopic, createBrowserSupabase, subscribeAsUser } from '@/lib/supabase/browser';

/** Changes arriving together (an acceptance closes several offers) refresh once. */
const DEBOUNCE_MS = 400;

/**
 * Re-renders the current page (server data) when rows of a table change.
 * Realtime only delivers rows the user may select (RLS), so the event is just
 * a signal: the page reloads its data through the usual queries. Without
 * Supabase or Realtime the page still works; it only stops updating by itself.
 *
 * On AWS (AWS10) the signal comes from an AppSync Events channel that
 * Postgres authorizes with the same policies. A carrier passes its company
 * (`carrierCompanyId`) to follow only its own offers on a load.
 */
export function RealtimeRefresh({
  table,
  column,
  value,
  carrierCompanyId,
}: {
  table: RefreshTable;
  column: RefreshColumn;
  value: string;
  carrierCompanyId?: string;
}) {
  const router = useRouter();

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const refresh = () => {
      clearTimeout(timer);
      timer = setTimeout(() => router.refresh(), DEBOUNCE_MS);
    };
    const unsubscribe = subscribeRealtime(
      refreshChannel(table, column, value, carrierCompanyId),
      {
        onSignal: refresh,
        // After a reconnection, what changed meanwhile.
        onJoin: (first) => {
          if (!first) refresh();
        },
      },
      () => {
        const supabase = createBrowserSupabase();
        if (!supabase) {
          return () => {
            // Without Supabase nothing was opened.
          };
        }
        return subscribeAsUser(supabase, () =>
          supabase
            .channel(channelTopic(`refresh:${table}:${column}:${value}`))
            .on(
              'postgres_changes',
              { event: '*', schema: 'public', table, filter: `${column}=eq.${value}` },
              refresh,
            )
            .subscribe(),
        );
      },
    );
    return () => {
      clearTimeout(timer);
      unsubscribe();
    };
  }, [router, table, column, value, carrierCompanyId]);

  return null;
}
