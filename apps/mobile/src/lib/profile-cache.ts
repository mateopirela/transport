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
const after = (ms: number) => new Promise<true>((resolve) => setTimeout(() => resolve(true), ms));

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
 * falls back to it. Never rejects.
 */
export async function resolveProfile(
  userId: string,
  load: () => Promise<ProfileAnswer>,
  storage: AsyncStorageLike,
): Promise<ProfileState> {
  const pending = load().catch((error: unknown) => ({ error }));
  const saved = () => savedProfile(userId, storage);
  // A bad signal: the saved one opens the app; without one, there is only waiting.
  const late = await Promise.race([pending.then(() => false), after(PATIENCE_MS)]);
  const opened = late ? await saved() : null;
  if (opened) return { userId, profile: opened, error: false, stale: true };
  const answer = await pending;
  if ('profile' in answer) {
    const value = { userId, termsVersion: TERMS_VERSION, profile: answer.profile };
    await storage.setItem(KEY, JSON.stringify(value)).catch(() => undefined);
    return { userId, profile: answer.profile, error: false, stale: false };
  }
  const profile = isRetryableError(answer.error) ? await saved() : null;
  return { userId, profile, error: profile === null, stale: profile !== null };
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
