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

// Account changes of a client employee (change password, change email). Both
// re-authenticate with the current password first, so a stolen session alone
// is not enough. The UI strings of this screen move to copy/client-team.ts.
const accountCopy = {
  wrongPassword: 'La contraseña actual no es correcta.',
  needsCode: 'Tu cuenta pide un código adicional. Usa el cambio desde el inicio de sesión.',
  invalidEmail: 'Escribe un correo válido.',
  sameEmail: 'El correo nuevo es igual al actual.',
  passwordChanged: 'Contraseña actualizada.',
  emailCodeSent: 'Te enviamos un código al correo nuevo. Escríbelo para confirmar el cambio.',
  emailChanged: 'Correo actualizado. Usa el correo nuevo la próxima vez que entres.',
} as const;

/** What the Cognito client offers for the signed-in account; absent methods degrade to "not configured". */
interface AccountClient {
  changePassword(accessToken: string, previous: string, proposed: string): Promise<void>;
  requestEmailChange(accessToken: string, newEmail: string): Promise<void>;
  confirmEmailChange(accessToken: string, newEmail: string, code: string): Promise<void>;
}

const EMAIL_SHAPE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

type Reauth =
  | { ok: true; accessToken: string; client: Partial<AccountClient> }
  | { ok: false; state: FormState };

/** Signs in again with the typed current email and password; returns the access token for the account call. */
async function reauthenticate(entries: Record<string, string>): Promise<Reauth> {
  const access = await cognitoAccess();
  if (!access) return { ok: false, state: notConfigured };
  const email = (entries.email ?? '').trim();
  const currentPassword = entries.currentPassword ?? '';
  if (!EMAIL_SHAPE.test(email) || currentPassword.length === 0) {
    return {
      ok: false,
      state: { fieldErrors: { currentPassword: accountCopy.wrongPassword } },
    };
  }
  const outcome = await signInWithCognito(email, currentPassword);
  if (outcome.status === 'error') {
    return {
      ok: false,
      state: { fieldErrors: { currentPassword: accountCopy.wrongPassword } },
    };
  }
  if (outcome.status === 'totp_required') {
    return { ok: false, state: { error: accountCopy.needsCode } };
  }
  const accessToken = (outcome.session as unknown as { accessToken?: string }).accessToken;
  if (!accessToken) return { ok: false, state: notConfigured };
  return { ok: true, accessToken, client: access.client as unknown as Partial<AccountClient> };
}

/** "Cambiar contraseña" (employee account): current email and password, then the new password. */
export async function changeClientPassword(
  _prev: FormState,
  formData: FormData,
): Promise<FormState> {
  const entries = formEntries(formData);
  const password = newPasswordSchema.safeParse(entries);
  if (!password.success) return invalidForm(password.error, entries);
  const auth = await reauthenticate(entries);
  if (!auth.ok) return auth.state;
  if (!auth.client.changePassword) return notConfigured;
  try {
    await auth.client.changePassword(
      auth.accessToken,
      entries.currentPassword ?? '',
      password.data.password,
    );
  } catch (error) {
    return authFailureState(error as CognitoAuthError, entries);
  }
  return { message: accountCopy.passwordChanged };
}

/** "Cambiar correo", step 1: re-authenticate and send a code to the new email. */
export async function requestClientEmailChange(
  _prev: FormState,
  formData: FormData,
): Promise<FormState> {
  const entries = formEntries(formData);
  const newEmail = (entries.newEmail ?? '').trim();
  if (!EMAIL_SHAPE.test(newEmail)) {
    return { fieldErrors: { newEmail: accountCopy.invalidEmail }, values: refillValues(entries) };
  }
  if (newEmail.toLowerCase() === (entries.email ?? '').trim().toLowerCase()) {
    return { fieldErrors: { newEmail: accountCopy.sameEmail }, values: refillValues(entries) };
  }
  const auth = await reauthenticate(entries);
  if (!auth.ok) return auth.state;
  if (!auth.client.requestEmailChange) return notConfigured;
  try {
    await auth.client.requestEmailChange(auth.accessToken, newEmail);
  } catch (error) {
    return { error: authErrorMessage(error as CognitoAuthError) };
  }
  return { message: accountCopy.emailCodeSent };
}

/** "Cambiar correo", step 2: re-authenticate and confirm the code sent to the new email. */
export async function confirmClientEmailChange(
  _prev: FormState,
  formData: FormData,
): Promise<FormState> {
  const entries = formEntries(formData);
  const code = phoneCodeSchema.safeParse(entries);
  if (!code.success) return invalidForm(code.error, entries);
  const newEmail = (entries.newEmail ?? '').trim();
  if (!EMAIL_SHAPE.test(newEmail)) {
    return { fieldErrors: { newEmail: accountCopy.invalidEmail }, values: refillValues(entries) };
  }
  const auth = await reauthenticate(entries);
  if (!auth.ok) return auth.state;
  if (!auth.client.confirmEmailChange) return notConfigured;
  try {
    await auth.client.confirmEmailChange(auth.accessToken, newEmail, code.data.code);
  } catch (error) {
    if ((error as CognitoAuthError).code === 'otp_expired') {
      return { fieldErrors: { code: authCopy.emailCode.wrongCode } };
    }
    return { error: authErrorMessage(error as CognitoAuthError) };
  }
  return { message: accountCopy.emailChanged };
}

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
