import { CognitoAuthError, type CognitoClient, type CognitoSession } from './cognito';

// The Cognito session of a device (AWS7): where the tokens live is up to
// each app (httpOnly cookies in the web, SecureStore in the app); this store
// reads them, refreshes the access token before it expires and tells its
// listeners about every change, like Supabase's onAuthStateChange.

/** Where the session is kept. Values are JSON strings. */
export interface SessionStorage {
  get(): Promise<string | null> | string | null;
  set(value: string): Promise<void> | void;
  remove(): Promise<void> | void;
}

export type SessionListener = (session: CognitoSession | null) => void;

/**
 * Cognito errors that mean the refresh token is no longer valid (revoked,
 * expired, or the account is gone or disabled). Anything else (rate limits,
 * 5xx, network) keeps the session so the caller can retry.
 */
const SESSION_ENDED = new Set([
  'NotAuthorizedException',
  'UserNotFoundException',
  'UserNotConfirmedException',
  'PasswordResetRequiredException',
]);

/** Refresh this many seconds before the access token expires. */
export const REFRESH_MARGIN_SECONDS = 60;

function parse(value: string | null): CognitoSession | null {
  if (!value) return null;
  try {
    const s = JSON.parse(value) as Partial<CognitoSession>;
    if (
      typeof s.accessToken === 'string' &&
      typeof s.refreshToken === 'string' &&
      typeof s.idToken === 'string' &&
      typeof s.expiresAt === 'number' &&
      typeof s.userId === 'string'
    ) {
      return { ...(s as CognitoSession), aal: s.aal === 'aal2' ? 'aal2' : 'aal1' };
    }
  } catch {
    // A broken value is the same as no session.
  }
  return null;
}

export function createCognitoSessionStore(options: {
  client: Pick<CognitoClient, 'refresh' | 'revoke' | 'signOutEverywhere'>;
  storage: SessionStorage;
  /** Seconds since the epoch (tests). */
  now?: () => number;
}) {
  const { client, storage } = options;
  const now = options.now ?? (() => Math.floor(Date.now() / 1000));
  const listeners = new Set<SessionListener>();
  let refreshing: Promise<CognitoSession | null> | null = null;
  // Bumped on every save and clear: a refresh that started before a newer
  // write (sign-out, another account) drops its result instead of
  // overwriting that write.
  let generation = 0;

  const emit = (session: CognitoSession | null) => {
    for (const listener of listeners) listener(session);
  };

  async function save(session: CognitoSession): Promise<void> {
    generation += 1;
    await storage.set(JSON.stringify(session));
    emit(session);
  }

  async function clear(): Promise<void> {
    generation += 1;
    await storage.remove();
    emit(null);
  }

  async function refresh(
    session: CognitoSession,
    /** The generation when `session` was read from storage. */
    started: number,
  ): Promise<CognitoSession | null> {
    // One refresh at a time: Cognito would accept both, but two writers race.
    refreshing ??= (async () => {
      try {
        const next = await client.refresh(session.refreshToken);
        if (generation !== started) return parse(await storage.get());
        await save(next);
        return next;
      } catch (error) {
        if (generation !== started) return parse(await storage.get());
        // A revoked or expired refresh token ends the session; a network
        // error, a rate limit or a Cognito outage keeps it and the caller
        // retries.
        if (error instanceof CognitoAuthError && SESSION_ENDED.has(error.cognitoType)) {
          await clear();
          return null;
        }
        throw error;
      } finally {
        refreshing = null;
      }
    })();
    return refreshing;
  }

  return {
    save,
    clear,

    /** The stored session as is (may be expired); for the first render. */
    async peek(): Promise<CognitoSession | null> {
      return parse(await storage.get());
    },

    /** A session with a usable access token, refreshing it if needed; null when signed out. */
    async current(): Promise<CognitoSession | null> {
      const read = generation;
      const session = parse(await storage.get());
      if (!session) return null;
      if (session.expiresAt - REFRESH_MARGIN_SECONDS > now()) return session;
      return refresh(session, read);
    },

    /** Refreshes now (the access token's claims are read again by the pre token trigger). */
    async refreshNow(): Promise<CognitoSession | null> {
      const read = generation;
      const session = parse(await storage.get());
      return session ? refresh(session, read) : null;
    },

    /**
     * Signs out: revokes this device's refresh token, or every device's with
     * `everywhere`. The local session is dropped even if Cognito cannot be
     * reached, so the device is signed out.
     */
    async signOut(options: { everywhere?: boolean } = {}): Promise<void> {
      const session = parse(await storage.get());
      try {
        if (session && options.everywhere) await client.signOutEverywhere(session.accessToken);
        else if (session) await client.revoke(session.refreshToken);
      } catch {
        // Offline or already revoked: still sign out locally.
      } finally {
        await clear();
      }
    },

    subscribe(listener: SessionListener): () => void {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}

export type CognitoSessionStore = ReturnType<typeof createCognitoSessionStore>;
