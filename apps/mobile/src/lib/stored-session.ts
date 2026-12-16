import { z } from 'zod';

import type { AsyncStorageLike } from './chunked-storage';
import type { AppSession } from './session-source';

// Who was signed in, read straight from the phone (X10). Supabase answers "no
// session" when the stored one expired (after an hour) and there is no
// connection to refresh it, but it keeps it in storage: only a sign-out or a
// refused refresh deletes it. Without this, an operator who reopens the app
// on a road without signal finds the sign-in screen instead of the trip.

/** Where supabase-js keeps the session of a project: its own default, said out loud. */
export function authStorageKey(supabaseUrl: string): string {
  return `sb-${new URL(supabaseUrl).hostname.split('.')[0] ?? ''}-auth-token`;
}

const stored = z.object({
  refresh_token: z.string().min(1),
  user: z.object({
    id: z.uuid(),
    email: z.string().optional(),
    user_metadata: z.record(z.string(), z.unknown()).default({}),
  }),
});

/** The stored session, expired or not; null when there is none. Never throws. */
export async function readStoredSession(
  storage: Pick<AsyncStorageLike, 'getItem'>,
  key: string,
): Promise<AppSession | null> {
  try {
    const raw = await storage.getItem(key);
    const parsed = raw ? stored.safeParse(JSON.parse(raw) as unknown) : null;
    if (!parsed?.success) return null;
    const { id, email, user_metadata } = parsed.data.user;
    return { user: { id, ...(email ? { email } : {}), user_metadata } };
  } catch {
    return null;
  }
}
