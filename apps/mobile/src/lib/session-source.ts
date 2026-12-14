import { decodeJwtPayload, type CognitoSession, type CognitoSessionStore } from '@transport/shared';

// Where SessionProvider reads who is signed in (AWS7): Supabase Auth's
// onAuthStateChange, or the Cognito session store with
// EXPO_PUBLIC_AUTH_BACKEND=cognito. Both give the same small shape, the part
// of a Supabase session the screens read.

export interface AppSession {
  user: {
    id: string;
    email?: string;
    user_metadata: Record<string, unknown>;
  };
}

export type SessionListener = (session: AppSession | null) => void;

/** Calls the listener with the stored session first, then on every change. */
export type SessionSource = (listener: SessionListener) => () => void;

/** The screens' view of a Cognito session: the platform uuid and the email of the ID token. */
export function appSessionFromCognito(session: CognitoSession | null): AppSession | null {
  if (!session) return null;
  const email = decodeJwtPayload(session.idToken)?.email;
  return {
    user: {
      id: session.userId,
      ...(typeof email === 'string' ? { email } : {}),
      // Cognito keeps no free-form metadata (the pending company is a
      // Supabase registration detail).
      user_metadata: {},
    },
  };
}

export function cognitoSessionSource(
  store: Pick<CognitoSessionStore, 'peek' | 'subscribe'>,
): SessionSource {
  return (listener) => {
    let active = true;
    // A change that arrives before the stored value was read is newer.
    let changed = false;
    const unsubscribe = store.subscribe((next) => {
      changed = true;
      if (active) listener(appSessionFromCognito(next));
    });
    void store
      .peek()
      .catch(() => null)
      .then((stored) => {
        if (active && !changed) listener(appSessionFromCognito(stored));
      });
    return () => {
      active = false;
      unsubscribe();
    };
  };
}
