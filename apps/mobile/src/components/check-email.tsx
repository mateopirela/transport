import { mobileAuthCopy as copy, mobileErrorCopy, PLATFORM_NAME } from '@transport/shared';
import { useRouter } from 'expo-router';
import { useState, type ReactNode } from 'react';

import { useSession } from '../providers/session';
import { Button, FieldCell, Group, Notice, Screen, SectionHeader, TextCell } from './ui';

/**
 * Shown after a sign-up that needs e-mail confirmation: where the link went,
 * and the way back. A screen of its own, or `inline` inside the screen the
 * form was on (the invitation keeps its title and details above it). With
 * Cognito (AWS12) the email brings a 6-digit code instead, typed here; then
 * the person signs in. It also opens from the sign-in screen when an account
 * that never typed its code signs in (with `onBack` to return to the form).
 */
export function CheckEmail({
  email,
  children,
  inline = false,
  onBack,
}: {
  email: string;
  children?: ReactNode;
  inline?: boolean;
  /** Back to the screen that opened it, instead of going to /sign-in. */
  onBack?: () => void;
}) {
  const router = useRouter();
  const { actions } = useSession();
  const withCode = actions.usesSignUpCode;
  const [code, setCode] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [confirmed, setConfirmed] = useState(false);
  const [busy, setBusy] = useState(false);

  async function confirm() {
    setError(null);
    setNotice(null);
    setBusy(true);
    const result = await actions.confirmSignUpCode(email, code.replace(/[\s-]/gu, ''));
    setBusy(false);
    if (result.ok) setConfirmed(true);
    else setError(mobileErrorCopy[result.error]);
  }

  async function resend() {
    setError(null);
    const result = await actions.resendSignUpCode(email);
    if (result.ok) setNotice(copy.emailCodeResent);
    else setError(mobileErrorCopy[result.error]);
  }

  const codeForm =
    withCode && !confirmed ? (
      <>
        {error ? <Notice tone="danger">{error}</Notice> : null}
        {notice ? <Notice tone="done">{notice}</Notice> : null}
        <Group>
          <FieldCell
            label={copy.emailCodeLabel}
            value={code}
            onChangeText={setCode}
            keyboardType="number-pad"
            autoComplete="one-time-code"
            textContentType="oneTimeCode"
            maxLength={7}
            onSubmitEditing={() => void confirm()}
          />
        </Group>
        <Button label={copy.confirmEmailAction} onPress={() => void confirm()} loading={busy} />
        <Button label={copy.resendEmailCode} variant="secondary" onPress={() => void resend()} />
      </>
    ) : null;

  const content = (
    <>
      <Group>
        <TextCell icon="mail">
          {confirmed
            ? copy.emailCodeConfirmed
            : withCode
              ? copy.checkEmailCodeBody(email)
              : copy.checkEmailBody(email)}
        </TextCell>
      </Group>
      {codeForm}
      {children}
      <Button
        label={copy.goToSignIn}
        variant={confirmed ? 'primary' : 'secondary'}
        onPress={() => (onBack ? onBack() : router.replace('/sign-in'))}
      />
    </>
  );
  if (inline) {
    return (
      <>
        <SectionHeader title={copy.checkEmailTitle} />
        {content}
      </>
    );
  }
  return (
    <Screen title={copy.checkEmailTitle} eyebrow={PLATFORM_NAME}>
      {content}
    </Screen>
  );
}
