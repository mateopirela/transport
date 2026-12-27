import { mobileAuthCopy as copy, mobileErrorCopy, signInSchema } from '@transport/shared';
import { useRouter } from 'expo-router';
import { useState } from 'react';

import { CheckEmail } from '../../components/check-email';
import { ForgotPassword } from '../../components/forgot-password';
import { InvitationEntry } from '../../components/invitation-entry';
import { KeyboardBottomBar } from '../../components/keyboard-bar';
import { BrandBlock, Button, FieldCell, Group, Notice, Screen } from '../../components/ui';
import { validateForm, type FieldErrors } from '../../lib/forms';
import { useSession } from '../../providers/session';

/**
 * Sign-in with "Correo o teléfono" (G2): a phone-only operator types their
 * phone. The brand opens it on its Night block; the two fields in one group
 * and "Entrar" as the only primary, fixed at the bottom over the keyboard;
 * the password can be shown (D42). Under the fields, the way to a new
 * password (D49), the way in with an invitation (D43) and the way to sign up stay quiet. With Cognito (AWS12),
 * an account that never typed its email code gets a new one and the code
 * form opens here, so closing the app after signing up never strands it.
 */
export default function SignIn() {
  const { actions } = useSession();
  const router = useRouter();
  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');
  const [errors, setErrors] = useState<FieldErrors>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [barHeight, setBarHeight] = useState(0);
  const [unconfirmedEmail, setUnconfirmedEmail] = useState<string | null>(null);

  async function submit() {
    setFormError(null);
    const parsed = validateForm(signInSchema, { identifier, password });
    setErrors(parsed.ok ? {} : parsed.errors);
    if (!parsed.ok) return;
    setSubmitting(true);
    const result = await actions.signIn(parsed.data.email, parsed.data.password);
    // On success the session changes and the root layout redirects.
    if (
      !result.ok &&
      result.error === 'emailNotConfirmed' &&
      actions.usesSignUpCode &&
      parsed.data.email.includes('@')
    ) {
      // A fresh code: the one of the sign-up may have expired. If it cannot
      // be sent, the form still has "send another".
      await actions.resendSignUpCode(parsed.data.email);
      setSubmitting(false);
      setPassword('');
      setUnconfirmedEmail(parsed.data.email);
      return;
    }
    setSubmitting(false);
    if (!result.ok) setFormError(mobileErrorCopy[result.error]);
  }

  if (unconfirmedEmail) {
    return <CheckEmail email={unconfirmedEmail} onBack={() => setUnconfirmedEmail(null)} />;
  }

  return (
    <>
      <Screen bottom={barHeight} barOverKeyboard>
        <BrandBlock mark label={copy.signInTitle} title={copy.tagline} />
        {formError ? <Notice tone="danger">{formError}</Notice> : null}
        <Group>
          <FieldCell
            label={copy.identifierLabel}
            value={identifier}
            onChangeText={setIdentifier}
            error={errors.identifier}
            autoCapitalize="none"
            autoCorrect={false}
            autoComplete="username"
            keyboardType="email-address"
            textContentType="username"
          />
          <FieldCell
            label={copy.passwordLabel}
            value={password}
            onChangeText={setPassword}
            error={errors.password}
            secureTextEntry
            revealable
            autoComplete="current-password"
            textContentType="password"
            onSubmitEditing={submit}
          />
        </Group>
        <ForgotPassword />
        <InvitationEntry />
        <Button
          label={copy.goToSignUp}
          variant="secondary"
          onPress={() => router.push('/sign-up')}
        />
      </Screen>
      <KeyboardBottomBar
        action={{
          label: copy.signInAction,
          onPress: () => void submit(),
          loading: submitting,
          size: 'large',
        }}
        onHeight={setBarHeight}
      />
    </>
  );
}
