'use server';

// An employee of a client changes the email they sign in with (Y2, Y2-D1 to
// Y2-D4). Supabase Auth sends the two messages and changes the address once
// both confirm (double_confirm_changes); nothing here writes auth.users. No
// answer to the person depends on whether the address has an account.
import {
  authErrors,
  emailChangeBlocker,
  emailChangeCodeSchema,
  emailChangeCopy,
  emailChangeMetadata,
  emailChangeOutcome,
  emailChangeSchema,
  pendingEmailChange,
  type EmailChangeOutcome,
} from '@transport/shared';
import { revalidatePath } from 'next/cache';
import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { after } from 'next/server';

import { siteUrl } from '../env';
import { formEntries, invalidForm, refillValues, type FormState } from '../forms';
import { paths } from '../routing';
import { createAnonClient } from '../supabase/anon';
import { createClient } from '../supabase/server';
import { loadViewer } from '../viewer';
import { webAuthBackend } from './cognito';
import { mayChangeEmailHere } from './email-change-access';

const c = emailChangeCopy;

/** The signed-in employee as Auth has them now, or why they cannot go on. */
async function ownAccount() {
  const supabase = await createClient();
  if (!supabase) return { error: authErrors.notConfigured } as const;
  const viewer = await loadViewer(supabase);
  if (!viewer) redirect(paths.signIn);
  if (!mayChangeEmailHere(viewer)) return { error: c.errors.notAllowed } as const;
  const { data } = await supabase.auth.getUser();
  if (!data.user?.email) return { error: c.errors.generic } as const;
  return { supabase, viewer, user: data.user, email: data.user.email } as const;
}

/** "Cambiar correo": keeps the request and asks Auth for the two messages. */
export async function requestEmailChange(_prev: FormState, formData: FormData): Promise<FormState> {
  const entries = formEntries(formData);
  const parsed = emailChangeSchema.safeParse(entries);
  if (!parsed.success) return invalidForm(parsed.error, entries);
  const values = refillValues(entries);
  const account = await ownAccount();
  if (account.error !== undefined) return { error: account.error, values };
  const { supabase, user, viewer } = account;
  const { email } = parsed.data;

  const now = Date.now();
  const blocked = emailChangeBlocker({
    currentEmail: account.email,
    email,
    metadata: user.user_metadata,
    now,
  });
  if (blocked) return { fieldErrors: { email: blocked }, values };
  // Auth asks for the second factor of an account that has one.
  if (viewer.aal !== 'aal2' && user.factors?.some((factor) => factor.status === 'verified')) {
    return { error: c.errors.secondFactor, values };
  }
  // The same for a free and for a taken address: what the screen shows from here on.
  const { error } = await supabase.auth.updateUser({ data: emailChangeMetadata(email, now) });
  if (error) return { error: c.errors.generic, values };

  const emailRedirectTo = `${siteUrl((await headers()).get('origin'))}${paths.confirmEmailChange}`;
  // After the answer, so neither its text nor how long it takes tells that
  // Auth refused the address because it has an account.
  after(async () => {
    const sent = await supabase.auth.updateUser({ email }, { emailRedirectTo });
    // The code alone: never the address.
    if (sent.error && sent.error.code !== 'email_exists') {
      console.error('Email change not sent', sent.error.code ?? 'unknown');
    }
  });
  revalidatePath(paths.shipperAccount);
  return {};
}

type Confirmation =
  | { type: 'email_change'; token_hash: string }
  | { type: 'email_change'; email: string; token: string };

/**
 * Confirms one of the two addresses without touching the session of this
 * browser. The second one makes Auth open a session, which is closed at once.
 */
async function confirmWithAuth(confirmation: Confirmation): Promise<EmailChangeOutcome> {
  if (webAuthBackend() !== 'supabase') return 'error';
  const auth = createAnonClient()?.auth;
  if (!auth) return 'error';
  const { data, error } = await auth.verifyOtp(confirmation);
  if (data.session) await auth.signOut({ scope: 'local' }).catch(() => undefined);
  return emailChangeOutcome({ error, session: data.session });
}

/** "Confirmar código": the code of one of the two messages, on "Mi cuenta". */
export async function confirmEmailChangeCode(
  _prev: FormState,
  formData: FormData,
): Promise<FormState> {
  const entries = formEntries(formData);
  const parsed = emailChangeCodeSchema.safeParse(entries);
  if (!parsed.success) return invalidForm(parsed.error, entries);
  const account = await ownAccount();
  if (account.error !== undefined) return { error: account.error };
  // The addresses come from Auth, never from the form.
  const pending = pendingEmailChange(account.user.user_metadata, account.email, Date.now());
  const email = parsed.data.side === 'current' ? account.email : pending?.email;
  const outcome = email
    ? await confirmWithAuth({ type: 'email_change', email, token: parsed.data.code })
    : 'error';
  if (outcome === 'error') {
    return { fieldErrors: { code: c.errors.code }, values: refillValues(entries) };
  }
  if (outcome === 'half') return { message: c.half };
  // The token of this session still says the old address.
  await account.supabase.auth.refreshSession().catch(() => undefined);
  revalidatePath(paths.shipper, 'layout');
  redirect(`${paths.shipperAccount}?cambio=listo`);
}

export interface EmailChangeLinkState {
  outcome?: EmailChangeOutcome;
}

/** "Confirmar el cambio": the link of one of the two messages, on /confirmar-correo. */
export async function confirmEmailChangeLink(
  _prev: EmailChangeLinkState,
  formData: FormData,
): Promise<EmailChangeLinkState> {
  const tokenHash = formEntries(formData).tokenHash;
  if (!tokenHash) return { outcome: 'error' };
  return { outcome: await confirmWithAuth({ type: 'email_change', token_hash: tokenHash }) };
}
