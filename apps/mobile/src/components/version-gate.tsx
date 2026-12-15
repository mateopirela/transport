import { appUpdateCopy as c, PLATFORM_NAME, type AppPlatform } from '@transport/shared';
import Constants from 'expo-constants';
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { AppState, Linking, Platform } from 'react-native';

import {
  checkRequiredUpdate,
  VERSION_CHECK_INTERVAL_MS,
  type RequiredUpdate,
} from '../lib/app-version';
import type { Supabase } from '../lib/supabase';
import { Button, Notice, Screen } from './ui';

/** The app runs on phones; the web export (CI) has no minimum version. */
const platform: AppPlatform | null =
  Platform.OS === 'ios' || Platform.OS === 'android' ? Platform.OS : null;

/**
 * Keeps a version older than the minimum out of the app (AWS17): instead of
 * every screen, signed in or not, only "Actualiza la app". It asks when the
 * app opens, when it comes back to the front and every few minutes, without
 * holding the screens meanwhile. What the operator saved offline stays on the phone.
 */
export function VersionGate({
  client,
  children,
}: {
  client: Pick<Supabase, 'rpc'>;
  children: ReactNode;
}) {
  const [required, setRequired] = useState<RequiredUpdate | null>(null);
  const [checking, setChecking] = useState(false);
  // The latest question, and when the last answer arrived (null: none yet).
  const question = useRef(0);
  const answeredAt = useRef<number | null>(null);

  const check = useCallback(async () => {
    if (!platform) return;
    const asked = ++question.current;
    const next = await checkRequiredUpdate(client, platform, Constants.expoConfig?.version);
    // Only the latest question counts; without an answer nothing changes.
    if (question.current !== asked || next === undefined) return;
    answeredAt.current = Date.now();
    setRequired(next);
  }, [client]);

  useEffect(() => {
    void check();
    const subscription = AppState.addEventListener('change', (state) => {
      const last = answeredAt.current;
      if (state === 'active' && (last === null || Date.now() - last >= VERSION_CHECK_INTERVAL_MS))
        void check();
    });
    // An operator leaves the app open for hours.
    const timer = setInterval(() => void check(), VERSION_CHECK_INTERVAL_MS);
    return () => {
      clearInterval(timer);
      subscription.remove();
    };
  }, [check]);

  if (!required || !platform) return children;
  return (
    <UpdateScreen
      required={required}
      platform={platform}
      checking={checking}
      onRetry={() => {
        setChecking(true);
        void check().finally(() => {
          setChecking(false);
        });
      }}
    />
  );
}

function UpdateScreen({
  required,
  platform: phone,
  checking,
  onRetry,
}: {
  required: RequiredUpdate;
  platform: AppPlatform;
  checking: boolean;
  onRetry: () => void;
}) {
  const { updateUrl } = required;
  const [failed, setFailed] = useState(false);
  return (
    <Screen title={c.title} eyebrow={PLATFORM_NAME} subtitle={c.body}>
      <Notice tone="attention" title={c.version(required.version, required.minVersion)}>
        {c.saved}
      </Notice>
      {updateUrl ? (
        <Button
          label={c.update}
          onPress={() => {
            setFailed(false);
            void Linking.openURL(updateUrl).catch(() => {
              setFailed(true);
            });
          }}
        />
      ) : null}
      {!updateUrl || failed ? <Notice tone="info">{c.noLink[phone]}</Notice> : null}
      <Button label={c.retry} variant="secondary" loading={checking} onPress={onRetry} />
    </Screen>
  );
}
