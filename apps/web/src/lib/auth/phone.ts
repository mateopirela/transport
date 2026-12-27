'use server';

// Confirming the phone with a code by SMS (W3, D15-E4), with the caller's own
// session. Supabase Auth sends and checks the code; Postgres says where the
// account stands (account_phone_status) and learns of the confirmation by a
// trigger. The phone a code goes to always comes from Postgres, never from
// the form.
import {
  authErrors,
  explainPhoneVerificationError,
  isPhoneAlreadyVerified,
  phoneCaptureSchema,
  phoneCodeSchema,
  phoneLoginProblem,
  phoneVerificationCopy,
  phoneVerificationError,
  RESEND_COOLDOWN_SECONDS,
} from '@transport/shared';
import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';

import { formEntries, invalidForm, refillValues, type FormState } from '../forms';
import { homeFor, landingFor, paths, safeNextPath } from '../routing';
import { createClient } from '../supabase/server';
import { loadViewer, type Supabase } from '../viewer';
import { cognitoAccess, cognitoAccountFlows } from './cognito';
import { afterCognitoSignIn } from './cognito-account';
import { readPhoneStatus } from './phone-status';

const c = phoneVerificationCopy;

/** A code was sent: how many seconds until another one may be asked for. */
export interface PhoneCodeState extends FormState {
  sent?: boolean;
  waitSeconds?: number;
}

/** The phone is confirmed (or nothing asks for it): on to `next` or the home. */
async function enter(supabase: Supabase, next: string | undefined): Promise<never> {
  const viewer = await loadViewer(supabase);
  if (!viewer) redirect(paths.signIn);
  redirect(landingFor(safeNextPath(next) ?? homeFor(viewer), viewer));
}

/** "Enviar código" and "Reenviar código". */
export async function sendPhoneCode(
  _prev: PhoneCodeState,
  formData: FormData,
): Promise<PhoneCodeState> {
  const supabase = await createClient();
  if (!supabase) return { error: authErrors.notConfigured };
  const status = await readPhoneStatus(supabase);
  if (!status?.phone) return { error: c.errors.generic };
  if (status.verified) return enter(supabase, formEntries(formData).next);
  if (cognitoAccountFlows()) return sendCognitoPhoneCode(status.phone);

  const { error } = await supabase.auth.updateUser({ phone: status.phone });
  if (error) return { error: c.errors[phoneVerificationError(error)] };
  return { sent: true, waitSeconds: RESEND_COOLDOWN_SECONDS };
}

/** "Confirmar teléfono": the code of the SMS. */
export async function confirmPhoneCode(_prev: FormState, formData: FormData): Promise<FormState> {
  const entries = formEntries(formData);
  const parsed = phoneCodeSchema.safeParse(entries);
  if (!parsed.success) return invalidForm(parsed.error, entries);
  const supabase = await createClient();
  if (!supabase) return { error: authErrors.notConfigured };
  const status = await readPhoneStatus(supabase);
  if (!status?.phone) return { error: c.errors.generic };

  if (!status.verified && cognitoAccountFlows()) {
    const failed = await verifyCognitoPhoneCode(status.phone, parsed.data.code);
    if (failed) return failed;
    // Cognito has it but Postgres did not take it: another account, one that
    // has not moved from Supabase, had confirmed that phone (X7).
    if ((await readPhoneStatus(supabase))?.verified === false) {
      return { error: c.errors.phone_taken };
    }
  } else if (!status.verified) {
    const { error } = await supabase.auth.verifyOtp({
      phone: status.phone,
      token: parsed.data.code,
      type: 'phone_change',
    });
    if (error) {
      const key = phoneVerificationError(
        await explainPhoneVerificationError(error, () => supabase.rpc('phone_login_taken')),
      );
      // A wrong or expired code goes on its field; the rest, on the form.
      return key === 'code_rejected'
        ? { fieldErrors: { code: c.errors.code_rejected } }
        : { error: c.errors[key] };
    }
  }
  return enter(supabase, entries.next);
}

/** "Guardar teléfono": an account without a phone, or one that changes it. */
export async function savePhone(_prev: FormState, formData: FormData): Promise<FormState> {
  const entries = formEntries(formData);
  const parsed = phoneCaptureSchema.safeParse(entries);
  if (!parsed.success) return invalidForm(parsed.error, entries);
  const supabase = await createClient();
  if (!supabase) return { error: authErrors.notConfigured };
  const { data } = await supabase.auth.getClaims();
  const userId = data?.claims.sub;
  if (!userId) return { error: c.errors.generic, values: refillValues(entries) };
  // RLS limits the row to the caller's own; the confirmation of the old phone
  // is cleared by profiles_phone_verified.
  const { error } = await supabase
    .from('profiles')
    .update({ phone: parsed.data.phone })
    .eq('id', userId);
  if (error) return { error: c.errors.generic, values: refillValues(entries) };
  // Going back to a phone this account had already confirmed ends here.
  if ((await readPhoneStatus(supabase))?.verified) return enter(supabase, entries.next);
  revalidatePath(paths.confirmPhone);
  return { message: parsed.data.phone };
}

// Cognito (AWS12): Cognito texts the code to the phone of the profile
// (UpdateUserAttributes) and checks it (VerifyUserAttribute). Postgres learns
// of the confirmation from a new access token, whose app_phone claim only
// carries a phone Cognito verified (public.cognito_sync_account).

async function sendCognitoPhoneCode(phone: string): Promise<PhoneCodeState> {
  const access = await cognitoAccess();
  const session = await access?.sessions.current().catch(() => null);
  if (!access || !session) redirect(paths.signIn);
  try {
    await access.client.sendPhoneCode(session.accessToken, phone);
  } catch (error) {
    return { error: c.errors[phoneVerificationError(error as { code?: string })] };
  }
  return { sent: true, waitSeconds: RESEND_COOLDOWN_SECONDS };
}

/** Null when the phone is confirmed in Cognito and in Postgres; the form state otherwise. */
async function verifyCognitoPhoneCode(phone: string, code: string): Promise<FormState | null> {
  const access = await cognitoAccess();
  const session = await access?.sessions.current().catch(() => null);
  if (!access || !session) redirect(paths.signIn);
  try {
    // Already verified: an earlier try that stopped after this step (X7).
    if (!(await isPhoneAlreadyVerified(access.client, session.accessToken, phone))) {
      await access.client.verifyPhoneCode(session.accessToken, code);
    }
  } catch (error) {
    const key = phoneVerificationError(error as { code?: string });
    return key === 'code_rejected'
      ? { fieldErrors: { code: c.errors.code_rejected } }
      : { error: c.errors[key] };
  }
  // A new token carries the verified phone; then Postgres takes it.
  const fresh = await access.sessions.refreshNow().catch(() => null);
  if (!fresh) return { error: c.errors.generic };
  // X7: an operator without an email now signs in with this phone, or not yet.
  const problem = phoneLoginProblem(fresh.accessToken);
  if (problem) return { error: c.errors[phoneVerificationError({ code: problem })] };
  const follow = await afterCognitoSignIn(access.client, fresh);
  return follow.status === 'sync_failed' ? { error: c.errors.generic } : null;
}
