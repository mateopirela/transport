import { TERMS_VERSION, USER_ROLES, VERIFICATION_STATUSES } from '@transport/shared';
import { z } from 'zod';

import type { AsyncStorageLike } from './chunked-storage';
import type { ProfileDetails } from './profile';
import { isRetryableError } from './trip-queue';

// The last profile read, kept encrypted on the phone (X10). It only says
// which area to open without a connection: the trip, its photos and its queue
// are already on the phone, and the server still decides every read and write.

const KEY = 'transport.profile';

/** How long the server may take before the saved profile opens the app. */
const PATIENCE_MS = 8_000;

const cached = z.object({
  userId: z.string(),
  /** A new version of the terms has to be accepted first, with a connection. */
  termsVersion: z.literal(TERMS_VERSION),
  profile: z.object({
    role: z.enum(USER_ROLES),
    companyId: z.string().nullable(),
    companyStatus: z.enum(VERIFICATION_STATUSES).nullable(),
    fullName: z.string().nullable(),
    phone: z.string().nullable(),
    companyName: z.string().nullable(),
    companyStatusReason: z.string().nullable(),
    isOwnerOperator: z.boolean(),
    termsAccepted: z.boolean(),
    phoneStep: z.enum(['none', 'capture', 'confirm']),
  }),
});

export interface ProfileState {
  userId: string;
  profile: ProfileDetails | null;
  error: boolean;
  /** The one saved on the phone: to be read again once there is a connection. */
  stale: boolean;
}

/** What the server answered: the profile, or why there is none. */
export type ProfileAnswer = { profile: ProfileDetails } | { error: unknown };

/**
 * The profile of `userId`: the server's, saved for the next time; without a
 * connection, the one saved. A refusal, or an account without a profile, never
 * falls back to it. With a bad signal `onSaved` gets the saved one after a
 * while, and the answer still counts when it comes. `isCurrent` says whether
 * the account is still signed in: a late answer of another one is not saved.
 * Never rejects.
 */
export async function resolveProfile(
  userId: string,
  load: () => Promise<ProfileAnswer>,
  storage: AsyncStorageLike,
  {
    onSaved,
    isCurrent = () => true,
  }: { onSaved?: (state: ProfileState) => void; isCurrent?: () => boolean } = {},
): Promise<ProfileState> {
  const fromPhone = async (): Promise<ProfileState | null> => {
    const profile = await savedProfile(userId, storage);
    return profile && { userId, profile, error: false, stale: true };
  };
  let answered = false;
  const timer = setTimeout(() => {
    void fromPhone().then((state) => {
      if (state && !answered) onSaved?.(state);
    });
  }, PATIENCE_MS);
  const answer = await load().catch((error: unknown) => ({ error }));
  answered = true;
  clearTimeout(timer);
  if ('profile' in answer) {
    if (isCurrent()) {
      const value = { userId, termsVersion: TERMS_VERSION, profile: answer.profile };
      await storage.setItem(KEY, JSON.stringify(value)).catch(() => undefined);
    }
    return { userId, profile: answer.profile, error: false, stale: false };
  }
  const saved = isRetryableError(answer.error) ? await fromPhone() : null;
  return saved ?? { userId, profile: null, error: true, stale: false };
}

async function savedProfile(
  userId: string,
  storage: AsyncStorageLike,
): Promise<ProfileDetails | null> {
  try {
    const raw = await storage.getItem(KEY);
    const parsed = raw ? cached.safeParse(JSON.parse(raw) as unknown) : null;
    return parsed?.success && parsed.data.userId === userId ? parsed.data.profile : null;
  } catch {
    return null;
  }
}

/** Signing out leaves nothing of the account on the phone. */
export async function forgetProfile(storage: AsyncStorageLike): Promise<void> {
  await storage.removeItem(KEY).catch(() => undefined);
}
