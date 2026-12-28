'use server';

import {
  authErrors,
  clientAdminRecoverySchema,
  clientAdminTransferCopy,
  clientAdminTransferErrorText,
  clientAdminTransferSchema,
  clientRecoveryInviteSchema,
  invitationUrl,
} from '@transport/shared';
import { revalidatePath } from 'next/cache';
import { headers } from 'next/headers';
import { redirect } from 'next/navigation';

import { webAuthBackend } from '../auth/cognito';
import { authErrorKey, authErrorMessage } from '../auth-errors';
import { siteUrl } from '../env';
import { formEntries, invalidForm, refillValues, type FormState } from '../forms';
import { adminCompanyPath, logisticsDirectoryCompanyPath, paths } from '../routing';
import { createClient } from '../supabase/server';
import type { ClientInvitationState } from './team-actions';

// Server actions of the transfer of a client's administration (N9). Postgres
// decides who may do it, that the password is recent and that the company
// keeps exactly one main administrator; nothing here does.

const c = clientAdminTransferCopy;
const notConfigured: FormState = { error: authErrors.notConfigured };

/** The password again (a new session of the same account), then transfer_client_administration. */
export async function transferClientAdministration(
  _prev: FormState,
  formData: FormData,
): Promise<FormState> {
  const entries = formEntries(formData);
  const parsed = clientAdminTransferSchema.safeParse(entries);
  if (!parsed.success) return invalidForm(parsed.error, entries);
  const supabase = await createClient();
  // The recent password is read from the Supabase session: with Cognito there is none.
  if (!supabase || webAuthBackend() === 'cognito') return notConfigured;
  // From Auth and not from the token, which keeps the old email of an account
  // that just changed it (Y2) until it is refreshed.
  const { data } = await supabase.auth.getUser();
  const email = data.user?.email;
  if (!email) return { error: c.errors.generic };
  const { error: signInError } = await supabase.auth.signInWithPassword({
    email,
    password: parsed.data.password,
  });
  if (signInError) {
    const wrong = authErrorKey(signInError) === 'invalidCredentials';
    const text = authErrorMessage(signInError);
    return {
      fieldErrors: {
        password: wrong && text === authErrors.invalidCredentials ? c.errors.wrongPassword : text,
      },
    };
  }
  const { error } = await supabase.rpc('transfer_client_administration', {
    p_user_id: parsed.data.userId,
  });
  if (error) return { error: clientAdminTransferErrorText(error.message, error.details) };
  revalidatePath(paths.shipper, 'layout');
  // They no longer open Equipo; the notice of the transfer is the first of the inbox.
  redirect(paths.shipperNotifications);
}

function revalidateCompany(companyId: string): void {
  revalidatePath(logisticsDirectoryCompanyPath(companyId));
  revalidatePath(adminCompanyPath(companyId));
}

/** recover_client_administration: Logística or the admin, after checking the person. */
export async function recoverClientAdministration(
  _prev: FormState,
  formData: FormData,
): Promise<FormState> {
  const entries = formEntries(formData);
  const parsed = clientAdminRecoverySchema.safeParse(entries);
  if (!parsed.success) return invalidForm(parsed.error, entries);
  const supabase = await createClient();
  if (!supabase) return notConfigured;
  const v = parsed.data;
  const { error } = await supabase.rpc('recover_client_administration', {
    p_company_id: v.companyId,
    p_user_id: v.userId,
    // Null when the screen showed no administrator (the generated type has no null).
    p_expected_principal: (v.expectedPrincipal ?? null) as string,
    p_reason: v.reason,
    p_identity_verified: true,
    p_representation_verified: true,
  });
  if (error) {
    return {
      error: clientAdminTransferErrorText(error.message, error.details),
      values: refillValues(entries),
    };
  }
  revalidateCompany(v.companyId);
  return { message: c.recovery.done };
}

/** create_client_recovery_invitation: the plain token only travels in this response. */
export async function inviteClientSuccessor(
  _prev: ClientInvitationState,
  formData: FormData,
): Promise<ClientInvitationState> {
  const entries = formEntries(formData);
  const parsed = clientRecoveryInviteSchema.safeParse(entries);
  if (!parsed.success) return invalidForm(parsed.error, entries);
  const supabase = await createClient();
  if (!supabase) return notConfigured;
  const { data, error } = await supabase.rpc('create_client_recovery_invitation', {
    p_company_id: parsed.data.companyId,
    p_invitee_name: parsed.data.inviteeName,
  });
  const row = data?.[0];
  if (error || !row) {
    return {
      error: clientAdminTransferErrorText(error?.message, error?.details),
      values: refillValues(entries),
    };
  }
  const origin = (await headers()).get('origin');
  return { link: invitationUrl(siteUrl(origin), row.token), expiresAt: row.expires_at };
}
