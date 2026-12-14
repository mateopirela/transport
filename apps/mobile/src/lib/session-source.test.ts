import type { CognitoSession, SessionListener as StoreListener } from '@transport/shared';
import { describe, expect, it, vi } from 'vitest';

import { appSessionFromCognito, cognitoSessionSource } from './session-source';

const jwt = (payload: object) =>
  `e30.${btoa(JSON.stringify(payload)).replace(/=+$/u, '').replace(/\+/gu, '-').replace(/\//gu, '_')}.sig`;

const SESSION: CognitoSession = {
  accessToken: 'access',
  idToken: jwt({ email: 'ana@example.com' }),
  refreshToken: 'refresh',
  expiresAt: 2_000,
  userId: '0b4f3c2a-1d2e-4f50-8a9b-0c1d2e3f4a5b',
  aal: 'aal1',
};

function fakeStore(stored: CognitoSession | null) {
  let listener: StoreListener = () => undefined;
  let resolvePeek: (value: CognitoSession | null) => void = () => undefined;
  const store = {
    peek: vi.fn(() => new Promise<CognitoSession | null>((resolve) => (resolvePeek = resolve))),
    subscribe: vi.fn((l: StoreListener) => {
      listener = l;
      return () => undefined;
    }),
  };
  return {
    store,
    emit: (s: CognitoSession | null) => listener(s),
    finishPeek: () => resolvePeek(stored),
  };
}

describe('Cognito session source', () => {
  it('maps a Cognito session to the platform uuid and email', () => {
    expect(appSessionFromCognito(SESSION)).toEqual({
      user: { id: SESSION.userId, email: 'ana@example.com', user_metadata: {} },
    });
    expect(appSessionFromCognito(null)).toBeNull();
  });

  it('reports the stored session, then every sign-in and sign-out', async () => {
    const { store, emit, finishPeek } = fakeStore(SESSION);
    const seen: unknown[] = [];
    cognitoSessionSource(store)((s) => seen.push(s?.user.id ?? null));
    finishPeek();
    await Promise.resolve();
    await Promise.resolve();
    emit(null);
    expect(seen).toEqual([SESSION.userId, null]);
  });

  it('does not let a late read of storage undo a newer sign-out', async () => {
    const { store, emit, finishPeek } = fakeStore(SESSION);
    const seen: unknown[] = [];
    cognitoSessionSource(store)((s) => seen.push(s?.user.id ?? null));
    emit(null);
    finishPeek();
    await Promise.resolve();
    await Promise.resolve();
    expect(seen).toEqual([null]);
  });
});
