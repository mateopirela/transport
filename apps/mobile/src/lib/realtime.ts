import {
  createRealtimeClient,
  resolveRealtimeHost,
  type RealtimeClient,
  type RealtimeHandlers,
} from '@transport/shared';

// Realtime of the app (AWS10). With the data on AWS (EXPO_PUBLIC_DATA_BACKEND
// =aws) there is no Supabase Realtime: the screens follow AppSync Events
// channels instead, authorized by Postgres with the user's Cognito token.
// supabase.ts turns it on when it builds the AWS data client; this module
// has no native imports, so the API modules (and their tests) can use it.

let onAws = false;
let client: RealtimeClient | null = null;

/** Called once by supabase.ts when the data goes to AWS. */
export function configureAwsRealtime(
  host: string | undefined,
  accessToken: () => Promise<string | null>,
): void {
  onAws = true;
  const resolved = resolveRealtimeHost(host);
  client = resolved ? createRealtimeClient({ ...resolved, accessToken }) : null;
  if (!resolved)
    console.warn(
      '[config] EXPO_PUBLIC_REALTIME_HOST is not set: screens will not update by themselves',
    );
}

/** True when realtime goes through AppSync Events instead of Supabase Realtime. */
export function realtimeOnAws(): boolean {
  return onAws;
}

/** Subscribes to an AppSync Events channel; a no-op without REALTIME_HOST or a channel. */
export function watchAwsChannel(channel: string | null, handlers: RealtimeHandlers): () => void {
  if (!client || !channel) {
    return () => {
      // Nothing was opened.
    };
  }
  return client.subscribe(channel, handlers);
}
