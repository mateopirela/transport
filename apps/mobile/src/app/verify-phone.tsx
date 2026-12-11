import {
  appPhoneCopy,
  formatPhone,
  isPhoneAuthEmail,
  mobileAuthCopy,
  mobileErrorCopy,
  PHONE_CODE_LENGTH,
  phoneCaptureSchema,
  phoneCodeSchema,
  phoneVerificationCopy as copy,
  PLATFORM_NAME,
  resendWaitSeconds,
  type PhoneVerificationError,
} from '@transport/shared';
import { useEffect, useState } from 'react';

import { KeyboardBottomBar } from '../components/keyboard-bar';
import { Button, FieldCell, Footnote, Group, Loading, Notice, Screen } from '../components/ui';
import { validateForm } from '../lib/forms';
import { useSession } from '../providers/session';

/**
 * The phone confirmed by SMS (W4, D15-E4), before anything else of the app
 * while the platform asks for it (lib/routing.ts, area `phone`): an account
 * without a phone writes it, then asks for the code and writes it here.
 * Once confirmed, the profile loads again and the guard takes the person on.
 */
export default function VerifyPhone() {
  const { session, profile } = useSession();
  const [changing, setChanging] = useState(false);
  if (!session || !profile) {
    return (
      <Screen>
        <Loading />
      </Screen>
    );
  }
  const phone = profile.phoneStep === 'confirm' ? profile.phone : null;
  if (phone === null || changing) {
    return (
      <CapturePhone
        userId={session.user.id}
        keepsSignInPhone={isPhoneAuthEmail(session.user.email)}
        onSaved={() => setChanging(false)}
        onKeep={phone === null ? undefined : () => setChanging(false)}
      />
    );
  }
  // A new phone starts over: its own code and its own wait.
  return <ConfirmPhone key={phone} phone={phone} onChange={() => setChanging(true)} />;
}

function SignOut() {
  const { actions } = useSession();
  return (
    <Button label={mobileAuthCopy.signOut} variant="plain" onPress={() => void actions.signOut()} />
  );
}

function CapturePhone({
  userId,
  keepsSignInPhone,
  onSaved,
  onKeep,
}: {
  userId: string;
  /** An operator without an email: the phone of the invitation is how they sign in. */
  keepsSignInPhone: boolean;
  onSaved: () => void;
  /** Back to the code of the phone the account has; absent when it has none. */
  onKeep: (() => void) | undefined;
}) {
  const { actions, refreshProfile } = useSession();
  const [value, setValue] = useState('');
  const [error, setError] = useState<string | undefined>();
  const [saving, setSaving] = useState(false);
  const [barHeight, setBarHeight] = useState(0);

  async function save() {
    if (saving) return;
    const parsed = validateForm(phoneCaptureSchema, { phone: value });
    if (!parsed.ok) {
      setError(parsed.errors.phone);
      return;
    }
    setError(undefined);
    setSaving(true);
    const result = await actions.savePhone(userId, parsed.data.phone);
    if (result.ok) {
      await refreshProfile();
      onSaved();
    } else {
      setError(mobileErrorCopy[result.error]);
    }
    setSaving(false);
  }

  return (
    <>
      <Screen
        title={copy.captureTitle}
        eyebrow={PLATFORM_NAME}
        subtitle={copy.captureDescription}
        bottom={barHeight}
        barOverKeyboard
      >
        <Group>
          <FieldCell
            label={copy.captureLabel}
            value={value}
            onChangeText={setValue}
            error={error}
            autoComplete="tel"
            keyboardType="phone-pad"
            textContentType="telephoneNumber"
          />
        </Group>
        {keepsSignInPhone ? <Footnote>{appPhoneCopy.signInPhoneStays}</Footnote> : null}
        {onKeep ? (
          <Button label={appPhoneCopy.keepCurrent} variant="plain" onPress={onKeep} />
        ) : null}
        <SignOut />
      </Screen>
      <KeyboardBottomBar
        action={{
          label: copy.captureSubmit,
          onPress: () => void save(),
          loading: saving,
          size: 'large',
        }}
        onHeight={setBarHeight}
      />
    </>
  );
}

/** Seconds left before another code can be asked for, counted down on screen. */
function useResendWait(sentAt: number | null): number {
  const [now, setNow] = useState(() => Date.now());
  const left = resendWaitSeconds(sentAt, now);
  const waiting = left > 0;
  useEffect(() => {
    if (!waiting) return undefined;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [waiting, sentAt]);
  return left;
}

function ConfirmPhone({ phone, onChange }: { phone: string; onChange: () => void }) {
  const { actions, refreshProfile } = useSession();
  const [sentAt, setSentAt] = useState<number | null>(null);
  const [resent, setResent] = useState(false);
  const [code, setCode] = useState('');
  const [codeError, setCodeError] = useState<string | undefined>();
  const [sendError, setSendError] = useState<PhoneVerificationError | null>(null);
  const [busy, setBusy] = useState<'send' | 'verify' | null>(null);
  const [barHeight, setBarHeight] = useState(0);
  // The field stays once it shows, whatever a later try answers.
  const [withCode, setWithCode] = useState(false);
  const wait = useResendWait(sentAt);
  const shown = formatPhone(phone);

  async function send() {
    if (busy) return;
    setSendError(null);
    setCodeError(undefined);
    setResent(false);
    setBusy('send');
    const result = await actions.sendPhoneCode(phone);
    setBusy(null);
    if (!result.ok) {
      setSendError(result.error);
      // Too many asked for: one of them may already be on the phone (the app
      // was closed after asking), so it can be written.
      if (result.error === 'rate_limited') setWithCode(true);
      return;
    }
    setWithCode(true);
    setResent(sentAt !== null);
    setSentAt(Date.now());
    setCode('');
  }

  async function verify() {
    if (busy) return;
    const parsed = validateForm(phoneCodeSchema, { code });
    if (!parsed.ok) {
      setCodeError(parsed.errors.code);
      return;
    }
    setCodeError(undefined);
    setSendError(null);
    setResent(false);
    setBusy('verify');
    const result = await actions.verifyPhoneCode(phone, parsed.data.code);
    if (result.ok) await refreshProfile();
    else setCodeError(copy.errors[result.error]);
    setBusy(null);
  }

  return (
    <>
      <Screen
        title={copy.title}
        eyebrow={PLATFORM_NAME}
        subtitle={sentAt === null ? copy.willSendTo(shown) : copy.sentTo(shown)}
        bottom={barHeight}
        barOverKeyboard
      >
        {sendError ? <Notice tone="danger">{copy.errors[sendError]}</Notice> : null}
        {resent ? <Notice tone="done">{copy.resent}</Notice> : null}
        {withCode ? (
          <>
            <Group>
              <FieldCell
                label={copy.codeLabel}
                value={code}
                onChangeText={setCode}
                error={codeError}
                // iOS and Android offer the code of the SMS over the keyboard.
                autoComplete="one-time-code"
                textContentType="oneTimeCode"
                keyboardType="number-pad"
                // Room for a pasted "123 456" or "123-456".
                maxLength={PHONE_CODE_LENGTH + 2}
              />
            </Group>
            {wait > 0 ? (
              <Footnote>{copy.resendIn(wait)}</Footnote>
            ) : (
              <Button
                label={busy === 'send' ? copy.resending : copy.resend}
                variant="plain"
                disabled={busy !== null}
                onPress={() => void send()}
              />
            )}
          </>
        ) : null}
        <Button label={copy.change} variant="plain" disabled={busy !== null} onPress={onChange} />
        <SignOut />
      </Screen>
      <KeyboardBottomBar
        action={
          withCode
            ? {
                label: copy.submit,
                onPress: () => void verify(),
                loading: busy === 'verify',
                disabled: busy === 'send',
                size: 'large',
              }
            : {
                label: copy.send,
                onPress: () => void send(),
                loading: busy === 'send',
                size: 'large',
              }
        }
        onHeight={setBarHeight}
      />
    </>
  );
}
