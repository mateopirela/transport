import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { ProfileDetails } from './profile';
import { forgetProfile, resolveProfile } from './profile-cache';

const saved = new Map<string, string>();
const storage = {
  getItem: async (key: string) => saved.get(key) ?? null,
  setItem: async (key: string, value: string) => void saved.set(key, value),
  removeItem: async (key: string) => void saved.delete(key),
};
const profile: ProfileDetails = {
  role: 'operator',
  companyId: 'c1',
  companyStatus: 'approved',
  fullName: 'Operador',
  phone: '+528110000001',
  companyName: 'Fletes',
  companyStatusReason: null,
  isOwnerOperator: false,
  termsAccepted: true,
  phoneStep: 'none',
};
const answers = async () => ({ profile });
const offline = () => Promise.reject(new TypeError('Network request failed'));

describe('the profile without a connection (X10)', () => {
  beforeEach(() => saved.clear());

  it('is the last one read, marked to be read again', async () => {
    expect(await resolveProfile('u1', answers, storage)).toMatchObject({ profile, stale: false });
    expect(await resolveProfile('u1', offline, storage)).toEqual({
      userId: 'u1',
      profile,
      error: false,
      stale: true,
    });
    // postgrest-js answers a lost connection instead of rejecting.
    const lost = async () => ({
      error: { message: 'TypeError: Network request failed', code: '' },
    });
    expect((await resolveProfile('u1', lost, storage)).profile).toEqual(profile);
  });

  it('is never the one of another account, nor one from before signing out', async () => {
    await resolveProfile('u1', answers, storage);
    expect(await resolveProfile('u2', offline, storage)).toMatchObject({
      profile: null,
      error: true,
    });
    await forgetProfile(storage);
    expect((await resolveProfile('u1', offline, storage)).error).toBe(true);
  });

  it('is not used when the server refuses it', async () => {
    await resolveProfile('u1', answers, storage);
    for (const code of ['42501', 'profile_unreadable']) {
      const refused = await resolveProfile('u1', async () => ({ error: { code } }), storage);
      expect(refused).toMatchObject({ profile: null, error: true, stale: false });
    }
  });

  it('is an error when nothing valid was saved', async () => {
    expect((await resolveProfile('u1', offline, storage)).error).toBe(true);
    saved.set('transport.profile', '{"userId":"u1","termsVersion":"old"}');
    expect((await resolveProfile('u1', offline, storage)).error).toBe(true);
  });

  it('opens the app when the server takes too long, and still takes its answer', async () => {
    await resolveProfile('u1', answers, storage);
    vi.useFakeTimers();
    try {
      let answer: (value: { profile: ProfileDetails }) => void = () => undefined;
      const slow = () => new Promise<{ profile: ProfileDetails }>((resolve) => (answer = resolve));
      const onSaved = vi.fn();
      const reading = resolveProfile('u1', slow, storage, { onSaved });
      await vi.advanceTimersByTimeAsync(7_000);
      expect(onSaved).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(20_000);
      expect(onSaved).toHaveBeenCalledExactlyOnceWith({
        userId: 'u1',
        profile,
        error: false,
        stale: true,
      });
      const joined = { ...profile, companyId: 'c2' };
      answer({ profile: joined });
      expect(await reading).toMatchObject({ profile: joined, stale: false });
      expect((await resolveProfile('u1', offline, storage)).profile).toEqual(joined);
    } finally {
      vi.useRealTimers();
    }
  });

  it('is not replaced by a late answer of an account that left', async () => {
    await resolveProfile('u2', answers, storage);
    await resolveProfile('u1', answers, storage, { isCurrent: () => false });
    expect((await resolveProfile('u2', offline, storage)).profile).toEqual(profile);
  });
});
