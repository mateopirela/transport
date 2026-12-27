import NetInfo from '@react-native-community/netinfo';
import { parseAccountPhoneStatus } from '@transport/shared';
import * as Linking from 'expo-linking';
import {
  createContext,
  use,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';

import { createAuthActions, type AuthActions } from '../lib/auth';
import { cognitoSessions, createAuthBackend } from '../lib/auth-backend-select';
import { knownOffline } from '../lib/connection';
import { isOffline } from '../lib/network';
import {
  PROFILE_SELECT,
  PROFILE_TERMS_FILTER,
  toProfileDetails,
  type ProfileDetails,
} from '../lib/profile';
import {
  forgetProfile,
  resolveProfile,
  type ProfileAnswer,
  type ProfileState,
} from '../lib/profile-cache';
import { registerPushToken } from '../lib/push';
import { createPushTokenSession } from '../lib/push-session';
import { resolveArea, type Area, type SessionSnapshot } from '../lib/routing';
import { pendingInvitation, tripQueueStorage } from '../lib/secure-store';
import { cognitoSessionSource, type AppSession } from '../lib/session-source';
import { setSentryUser } from '../lib/sentry';
import { storedSupabaseSession, type Supabase } from '../lib/supabase';

interface SessionContextValue {
  area: Area;
  session: AppSession | null;
  profile: ProfileDetails | null;
  actions: AuthActions;
  refreshProfile: () => Promise<void>;
  pushEnabled: boolean;
}

const SessionContext = createContext<SessionContextValue | null>(null);

/** The profile as the server has it, with whether the phone has to be confirmed (D15-E4). */
async function readProfile(client: Supabase, userId: string): Promise<ProfileAnswer> {
  if (await knownOffline()) throw new TypeError('no connection');
  const [{ data, error }, phone] = await Promise.all([
    client
      .from('profiles')
      .select(PROFILE_SELECT)
      .eq('id', userId)
      .eq(...PROFILE_TERMS_FILTER)
      .maybeSingle(),
    client.rpc('account_phone_status'),
  ]);
  if (error ?? phone.error) return { error: error ?? phone.error };
  const phoneStatus = parseAccountPhoneStatus(phone.data);
  if (!data || !phoneStatus) return { error: UNREADABLE };
  return { profile: toProfileDetails(data, phoneStatus) };
}

/** How long Supabase may take to say who is signed in before the phone does. */
const SESSION_PATIENCE_MS = 3_000;

/** The server answered, without the account's profile: a refusal, not a lost connection. */
const UNREADABLE = { code: 'profile_unreadable' };

export function SessionProvider({
  client,
  easProjectId,
  children,
}: {
  client: Supabase;
  easProjectId: string | null;
  children: ReactNode;
}) {
  // undefined: the stored session has not been read yet.
  const [session, setSession] = useState<AppSession | null | undefined>(undefined);
  const [profileState, setProfileState] = useState<ProfileState | null>(null);
  const [pushUserId, setPushUserId] = useState<string | null>(null);
  // This device's push token for the signed-in user (lib/push-session.ts).
  const pushSession = useMemo(
    () =>
      createPushTokenSession({
        async register(token, platform, signal) {
          const { error } = await client
            .rpc('register_push_token', { p_token: token, p_platform: platform })
            .abortSignal(signal);
          if (error) throw error;
        },
        async unregister(token, signal) {
          const { error } = await client
            .rpc('unregister_push_token', { p_token: token })
            .abortSignal(signal);
          if (error) throw error;
        },
      }),
    [client],
  );

  useEffect(() => {
    // With EXPO_PUBLIC_AUTH_BACKEND=cognito (AWS7) the Cognito session store
    // says who is signed in. The data (profile, RPCs) keeps going to
    // Supabase until DATA_BACKEND=aws (AWS8), so such a build is only for
    // trying the sign-in in staging.
    if (cognitoSessions) return cognitoSessionSource(cognitoSessions)(setSession);
    // Emits INITIAL_SESSION first, then every sign-in, refresh and sign-out.
    // No Supabase calls inside the callback (they would deadlock on the auth lock).
    let latest = 0;
    // X10: with an expired session and no connection Supabase takes half a
    // minute to answer: who was signed in is read from the phone meanwhile.
    const openStored = () => {
      if (latest > 0) return;
      void storedSupabaseSession().then((stored) => {
        if (latest === 0 && stored) setSession(stored);
      });
    };
    void knownOffline().then((offline) => offline && openStored());
    const timer = setTimeout(openStored, SESSION_PATIENCE_MS);
    const { data } = client.auth.onAuthStateChange((event, next) => {
      latest += 1;
      if (event === 'SIGNED_OUT') void forgetProfile(tripQueueStorage);
      if (next || event !== 'INITIAL_SESSION') {
        setSession(next);
        return;
      }
      // X10: "no session" may only mean it expired and there is no connection.
      const asked = latest;
      void storedSupabaseSession().then((stored) => {
        if (asked === latest) setSession(stored);
      });
    });
    return () => {
      latest += 1;
      clearTimeout(timer);
      data.subscription.unsubscribe();
    };
  }, [client]);

  const userId = session?.user.id ?? null;

  // The last read asked for: an older one, or one of an account that left, is ignored (X10).
  const lastRead = useRef(0);
  const refreshProfile = useCallback(async () => {
    if (!userId) return;
    lastRead.current += 1;
    const read = lastRead.current;
    const isCurrent = () => read === lastRead.current;
    const show = (state: ProfileState) => {
      if (isCurrent()) setProfileState(state);
    };
    // Never rejects: without a profile, not even a saved one, it shows "problem" with a retry.
    const load = () => readProfile(client, userId);
    show(await resolveProfile(userId, load, tripQueueStorage, { onSaved: show, isCurrent }));
  }, [client, userId]);

  useEffect(() => {
    void refreshProfile();
    return () => {
      lastRead.current += 1;
    };
  }, [refreshProfile]);

  // Back with a connection: what could not be read, or came from the phone, is read again (X10).
  const waiting =
    userId !== null &&
    profileState?.userId === userId &&
    (profileState.error || profileState.stale);
  useEffect(() => {
    if (!waiting) return;
    return NetInfo.addEventListener((state) => {
      if (!isOffline(state)) void refreshProfile();
    });
  }, [waiting, refreshProfile]);

  // Ignore a profile that belongs to a previous user (sign-out, account switch).
  const current = profileState && profileState.userId === userId ? profileState : null;
  const profile = current?.profile ?? null;

  const snapshot: SessionSnapshot =
    session === undefined
      ? { status: 'loading' }
      : session === null
        ? { status: 'signed_out' }
        : { status: 'signed_in', profile, profileError: current?.error ?? false };
  const area = resolveArea(snapshot);

  // Errors are tagged with the user id and role only (B25).
  const role = profile?.role ?? null;
  useEffect(() => {
    setSentryUser(userId && role ? { id: userId, role } : null);
  }, [userId, role]);

  // Push token once per signed-in user, after they reach their area. It is
  // saved in `push_tokens` (register_push_token, B07) so the dispatcher (B09)
  // can send the trip assignment and other notices to this device.
  useEffect(() => {
    if (!userId || (area !== 'carrier' && area !== 'operator')) return;
    let cancelled = false;
    void registerPushToken(easProjectId, pushSession.sink()).then((result) => {
      if (!cancelled && result.status === 'registered') setPushUserId(userId);
    });
    return () => {
      cancelled = true;
    };
  }, [area, userId, easProjectId, pushSession]);

  const actions = useMemo<AuthActions>(() => {
    const auth = createAuthActions(createAuthBackend(client), pendingInvitation, {
      redirectTo: Linking.createURL('/auth/callback'),
    });
    return {
      ...auth,
      // This device stops receiving the user's notifications before the
      // session ends (the RPC needs it). Bounded: requests abort after 5 s.
      async signOut() {
        await pushSession.end();
        await auth.signOut();
        await forgetProfile(tripQueueStorage);
      },
    };
  }, [client, pushSession]);

  const value = useMemo<SessionContextValue>(
    () => ({
      area,
      session: session ?? null,
      profile,
      actions,
      refreshProfile,
      pushEnabled: pushUserId !== null && pushUserId === userId,
    }),
    [area, session, profile, actions, refreshProfile, pushUserId, userId],
  );

  return <SessionContext value={value}>{children}</SessionContext>;
}

export function useSession(): SessionContextValue {
  const value = use(SessionContext);
  if (!value) throw new Error('useSession must be used inside <SessionProvider>');
  return value;
}
