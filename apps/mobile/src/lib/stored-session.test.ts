import { describe, expect, it } from 'vitest';

import { authStorageKey, readStoredSession } from './stored-session';

const ID = '7f1c2a8e-4b6d-4c3e-9a1f-2d5e6f708192';
const storageWith = (value: string | null) => ({ getItem: async () => value });

describe('the session kept on the phone (X10)', () => {
  it('is kept where supabase-js keeps it by default', () => {
    expect(authStorageKey('https://abcd.supabase.co')).toBe('sb-abcd-auth-token');
    expect(authStorageKey('http://127.0.0.1:54321')).toBe('sb-127-auth-token');
  });

  it('says who was signed in, also after it expired', async () => {
    const session = {
      access_token: 'old',
      refresh_token: 'r',
      expires_at: 1,
      user: { id: ID, email: 'a@b.mx', user_metadata: { role: 'operator' } },
    };
    expect(await readStoredSession(storageWith(JSON.stringify(session)), 'k')).toEqual({
      user: { id: ID, email: 'a@b.mx', user_metadata: { role: 'operator' } },
    });
  });

  it('is nobody when there is none, or it is not a session', async () => {
    for (const value of [null, '{}', 'not json', JSON.stringify({ user: { id: ID } })]) {
      expect(await readStoredSession(storageWith(value), 'k')).toBeNull();
    }
    const broken = { getItem: () => Promise.reject(new Error('locked')) };
    expect(await readStoredSession(broken, 'k')).toBeNull();
  });
});
