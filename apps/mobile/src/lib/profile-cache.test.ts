import { beforeEach, describe, expect, it } from 'vitest';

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
});
