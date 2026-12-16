'use server';

// Registration, its email code and password recovery with Cognito (AWS12,
// AUTH_BACKEND=cognito with DATA_BACKEND=aws). Supabase sends links; Cognito
// sends 6-digit codes, typed on /verificar-correo and /recuperar/codigo. The
// email the code went to waits in an httpOnly cookie between the screens
// (never in the URL), and every step answers the same whether or not an
// account exists, as Supabase does.
import {
  authCopy,
  authErrors,
  newPasswordSchema,
  phoneCodeSchema,
  type CognitoAuthError,
} from '@transport/shared';
import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';

import { authErrorMessage, authFailureState } from '../auth-errors';
import { formEntries, invalidForm, refillValues, type FormState } from '../forms';
import { paths, safeNextPath, signInCodePath } from '../routing';
import { afterCognitoSignIn } from './cognito-account';
import { cognitoAccess, signInWithCognito } from './cognito';
import { COGNITO_COOKIES, decodePending } from './cognito-cookies';
import { completeCompanyPath } from './company';

const notConfigured: FormState = { error: authErrors.notConfigured };

/** "Confirmar correo": the code of the sign-up email. */
export async function confirmSignUpCode(_prev: FormState, formData: FormData): Promise<FormState> {
  const entries = formEntries(formData);
  const parsed = phoneCodeSchema.safeParse(entries);
  if (!parsed.success) return invalidForm(parsed.error, entries);
  const store = await cookies();
  const pending = decodePending(store.get(COGNITO_COOKIES.signUp)?.value);
  if (!pending) return { error: authCopy.emailCode.noPending };
  const access = await cognitoAccess();
  if (!access) return notConfigured;
  try {
    await access.client.confirmSignUp(pending.email, parsed.data.code);
  } catch (error) {
    const code = (error as CognitoAuthError).code;
    // A wrong or expired code goes on its field.
    if (code === 'otp_expired') return { fieldErrors: { code: authCopy.emailCode.wrongCode } };
    return { error: authErrorMessage(error as CognitoAuthError) };
  }
  store.delete(COGNITO_COOKIES.signUp);
  const next = safeNextPath(pending.next);
  redirect(`${paths.signIn}?confirmado=1${next ? `&next=${encodeURIComponent(next)}` : ''}`);
}

/** "Enviar otro código". */
export async function resendSignUpCode(_prev: FormState, _formData: FormData): Promise<FormState> {
  const pending = decodePending((await cookies()).get(COGNITO_COOKIES.signUp)?.value);
  if (!pending) return { error: authCopy.emailCode.noPending };
  const access = await cognitoAccess();
  if (!access) return notConfigured;
  try {
    await access.client.resendSignUpCode(pending.email);
  } catch (error) {
    return { error: authErrorMessage(error as CognitoAuthError) };
  }
  return { message: authCopy.emailCode.resent };
}

/** "Guardar y entrar": the recovery code and the new password, then the sign-in. */
export async function confirmCognitoPasswordReset(
  _prev: FormState,
  formData: FormData,
): Promise<FormState> {
  const entries = formEntries(formData);
  const code = phoneCodeSchema.safeParse(entries);
  const password = newPasswordSchema.safeParse(entries);
  if (!code.success || !password.success) {
    const states = [code, password].flatMap((r) =>
      r.success ? [] : [invalidForm(r.error, entries)],
    );
    return {
      fieldErrors: Object.assign({}, ...states.map((s) => s.fieldErrors)) as Record<string, string>,
      values: refillValues(entries),
    };
  }
  const store = await cookies();
  const pending = decodePending(store.get(COGNITO_COOKIES.recovery)?.value);
  if (!pending) return { error: authCopy.recoveryCode.noPending };
  const access = await cognitoAccess();
  if (!access) return notConfigured;
  try {
    await access.client.confirmPasswordReset(pending.email, code.data.code, password.data.password);
  } catch (error) {
    if ((error as CognitoAuthError).code === 'otp_expired') {
      return { fieldErrors: { code: authCopy.emailCode.wrongCode } };
    }
    return authFailureState(error as CognitoAuthError, entries);
  }
  store.delete(COGNITO_COOKIES.recovery);

  // In with the new password (the staff go on to their code).
  const outcome = await signInWithCognito(pending.email, password.data.password);
  if (outcome.status === 'totp_required') redirect(signInCodePath(null));
  if (outcome.status === 'error') redirect(paths.signIn);
  const follow = await afterCognitoSignIn(access.client, outcome.session);
  if (follow.status === 'company_failed') redirect(completeCompanyPath(follow.error));
  if (follow.status === 'sync_failed') {
    // The password is already the new one and its code is spent: staying here
    // would show "ask for the code first" (the cookie is gone). They sign in
    // with it, and that screen says what failed.
    await access.sessions.clear();
    redirect(paths.signIn);
  }
  redirect('/');
}
