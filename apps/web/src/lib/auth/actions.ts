'use server';

import {
  authCopy,
  authErrors,
  clientEmployeeSignUpSchema,
  clientTeamCopy,
  clientTeamErrorText,
  companyAddressSchema,
  companyFromSignUp,
  companyRegistrationWithAddressSchema,
  coordinatorSignUpSchema,
  invitationTokenField,
  isPhoneNotConfirmedError,
  legalCopy,
  logisticsCopy,
  logisticsTeamErrorText,
  logisticsVerificationCopy,
  logisticsVerificationErrorText,
  newPasswordSchema,
  passwordResetRequestSchema,
  registrationSignUpSchema,
  signInSchema,
  signUpRoleForKind,
  TERMS_VERSION,
  termsAcceptanceSchema,
} from '@transport/shared';
import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { createHash } from 'node:crypto';
import { isIP } from 'node:net';
import type { z } from 'zod';

import { authErrorKeyField, authErrorMessage, authFailureState } from '../auth-errors';
import { siteUrl } from '../env';
import { formEntries, invalidForm, refillValues, type FormState } from '../forms';
import { businessUnitRefill, businessUnitRows, withBusinessUnits } from './business-units-form';
import {
  confirmPhonePath,
  coordinatorWelcomePath,
  homeFor,
  invitationPath,
  invitationPathFromLink,
  landingFor,
  paths,
  safeNextPath,
  signInCodePath,
} from '../routing';
import { createClient } from '../supabase/server';
import { loadViewer, type Supabase } from '../viewer';
import {
  cognitoAccess,
  cognitoAccountFlows,
  signInWithCognito,
  signOutCognito,
  webAuthBackend,
} from './cognito';
import { afterCognitoSignIn, cognitoPendingCompany } from './cognito-account';
import {
  requestCognitoPasswordReset,
  resumeCognitoSignUp,
  signUpWithCognito,
} from './cognito-flows';
import {
  completeCompanyPath,
  PENDING_COMPANY_KEY,
  registerCompany,
  registerPendingCompany,
} from './company';

const notConfigured: FormState = { error: authErrors.notConfigured };

/**
 * Sends the user straight to their home. Redirecting to `/` instead would
 * chain a second redirect, which the client router does not follow after a
 * Server Action.
 */
async function redirectHome(supabase: Supabase): Promise<never> {
  const viewer = await loadViewer(supabase);
  redirect(viewer ? landingFor(homeFor(viewer), viewer) : paths.signIn);
}

async function confirmUrl(next?: string): Promise<string> {
  const origin = (await headers()).get('origin');
  const query = next ? `?next=${encodeURIComponent(next)}` : '';
  return `${siteUrl(origin)}/auth/confirm${query}`;
}

/** "Correo o teléfono" (G2): a phone becomes the synthetic Auth email of the operator. */
export async function signIn(_prev: FormState, formData: FormData): Promise<FormState> {
  const entries = formEntries(formData);
  const parsed = signInSchema.safeParse(entries);
  if (!parsed.success) return invalidForm(parsed.error, entries);
  if (webAuthBackend() === 'cognito') return signInCognito(parsed.data, entries);
  const supabase = await createClient();
  if (!supabase) return notConfigured;

  const { error } = await supabase.auth.signInWithPassword(parsed.data);
  if (error) return { error: authErrorMessage(error), values: refillValues(entries) };

  const companyError = await registerPendingCompany(supabase);
  if (companyError) redirect(completeCompanyPath(companyError));
  const next = safeNextPath(entries.next);
  if (next) {
    // Straight to where `next` ends up (the second factor of the staff, the
    // terms or the phone come first): the client router does not follow a
    // second redirect.
    const viewer = await loadViewer(supabase);
    redirect(viewer ? landingFor(next, viewer) : next);
  }
  await redirectHome(supabase);
  return {};
}

/**
 * AUTH_BACKEND=cognito (AWS7): the same form against Cognito. With the data
 * on AWS (AWS12) the account reaches Postgres and the company saved at
 * sign-up is registered (afterCognitoSignIn). Then `next` or the root, whose
 * redirects pick the panel. The staff with TOTP type their code on
 * /login/codigo; an account that never typed its email code gets a new one.
 */
async function signInCognito(
  credentials: { email: string; password: string },
  entries: Record<string, string>,
): Promise<FormState> {
  const outcome = await signInWithCognito(credentials.email, credentials.password);
  const next = safeNextPath(entries.next);
  if (outcome.status === 'error') {
    if (outcome.error.code === 'email_not_confirmed' && cognitoAccountFlows()) {
      await resumeCognitoSignUp(credentials.email, next);
    }
    return { error: authErrorMessage(outcome.error), values: refillValues(entries) };
  }
  if (outcome.status === 'totp_required') redirect(signInCodePath(next));
  const access = await cognitoAccess();
  if (access) {
    const follow = await afterCognitoSignIn(access.client, outcome.session);
    if (follow.status === 'sync_failed') {
      await access.sessions.signOut();
      return { error: authErrors.generic, values: refillValues(entries) };
    }
    if (follow.status === 'company_failed') redirect(completeCompanyPath(follow.error));
  }
  redirect(next ?? '/');
}

/** The errors of the account and fiscal data together with the address's, all at once. */
function signUpErrors(
  account: { error?: z.ZodError },
  address: { error?: z.ZodError },
  entries: Record<string, string>,
): FormState {
  const states = [account, address].flatMap(({ error }) =>
    error ? [invalidForm(error, entries)] : [],
  );
  return {
    error: states.find((state) => state.error)?.error,
    fieldErrors: Object.assign({}, ...states.map((state) => state.fieldErrors)) as Record<
      string,
      string
    >,
    values: refillValues(entries),
  };
}

/**
 * Sign-up with the company's fiscal data (G2, D16): a shipper, a carrier
 * company or a hombre-camión (D13). The company is registered once the
 * email is confirmed (registerPendingCompany).
 */
export async function signUp(_prev: FormState, formData: FormData): Promise<FormState> {
  // D19-E1: the optional business units come one input per row.
  const entries = {
    ...formEntries(formData),
    ...businessUnitRefill(businessUnitRows(formData)),
  };
  const parsed = registrationSignUpSchema.safeParse(withBusinessUnits(entries, formData));
  // D57: the sign-up asks for the address of the company too.
  const address = companyAddressSchema.safeParse({ address: entries.address });
  if (!parsed.success || !address.success) return signUpErrors(parsed, address, entries);
  const values = parsed.data;
  if (cognitoAccountFlows()) {
    // AWS12: the same metadata, kept in Cognito until the first sign-in.
    return signUpWithCognito(
      {
        email: values.email,
        password: values.password,
        fullName: values.fullName,
        metadata: {
          role: signUpRoleForKind(values.kind),
          full_name: values.fullName,
          phone: values.phone,
          terms_version: TERMS_VERSION,
          [PENDING_COMPANY_KEY]: { ...companyFromSignUp(values), address: address.data.address },
        },
      },
      entries,
    );
  }
  const supabase = await createClient();
  if (!supabase) return notConfigured;

  const { data, error } = await supabase.auth.signUp({
    email: values.email,
    password: values.password,
    options: {
      emailRedirectTo: await confirmUrl(),
      // Read by the on_auth_user_created trigger (B01): the role follows the
      // kind; `admin` and `operator` are never accepted there. The version of
      // the terms the checkbox accepted is kept by on_auth_user_terms_accepted (I1).
      data: {
        role: signUpRoleForKind(values.kind),
        full_name: values.fullName,
        phone: values.phone,
        terms_version: TERMS_VERSION,
        [PENDING_COMPANY_KEY]: { ...companyFromSignUp(values), address: address.data.address },
      },
    },
  });
  // A taken email or a weak password goes on its field (D42), so the
  // stepped form can bring the person back to the step that has it.
  if (error) return authFailureState(error, entries);

  // Without email confirmation (not the default) there is a session already.
  if (data.session) {
    const companyError = await registerPendingCompany(supabase);
    if (companyError) redirect(completeCompanyPath(companyError));
    await redirectHome(supabase);
  }
  redirect(paths.checkEmail);
}

export async function requestPasswordReset(
  _prev: FormState,
  formData: FormData,
): Promise<FormState> {
  const entries = formEntries(formData);
  const parsed = passwordResetRequestSchema.safeParse(entries);
  if (!parsed.success) return invalidForm(parsed.error, entries);
  if (cognitoAccountFlows()) return requestCognitoPasswordReset(parsed.data.email);
  const supabase = await createClient();
  if (!supabase) return notConfigured;

  const { error } = await supabase.auth.resetPasswordForEmail(parsed.data.email, {
    redirectTo: await confirmUrl(paths.resetPassword),
  });
  // Supabase answers the same whether or not the account exists, so emails
  // cannot be probed; an error here is a service failure (rate limit, SMTP).
  if (error) return { error: authErrorMessage(error) };
  return { message: authCopy.forgotPassword.sent };
}

export async function updatePassword(_prev: FormState, formData: FormData): Promise<FormState> {
  const entries = formEntries(formData);
  const parsed = newPasswordSchema.safeParse(entries);
  if (!parsed.success) return invalidForm(parsed.error, entries);
  if (cognitoAccountFlows()) return changeCognitoPassword(parsed.data.password, entries);
  const supabase = await createClient();
  if (!supabase) return notConfigured;

  const { error } = await supabase.auth.updateUser({ password: parsed.data.password });
  if (error) return authFailureState(error, entries);
  return redirectHome(supabase);
}

/**
 * AWS12: a signed-in Cognito account changes its password; Cognito asks for
 * the current one (Supabase's recovery link signed the person in instead).
 */
async function changeCognitoPassword(
  password: string,
  entries: Record<string, string>,
): Promise<FormState> {
  const current = entries.currentPassword ?? '';
  if (current === '') {
    return { fieldErrors: { currentPassword: authErrors.invalidCredentials } };
  }
  const access = await cognitoAccess();
  const session = await access?.sessions.current().catch(() => null);
  if (!access || !session) redirect(paths.signIn);
  try {
    await access.client.changePassword(session.accessToken, current, password);
  } catch (error) {
    const state = authFailureState(error as { code: string }, entries);
    // A wrong current password goes on its field.
    return (error as { code?: string }).code === 'invalid_credentials'
      ? { fieldErrors: { currentPassword: authErrors.invalidCredentials } }
      : state;
  }
  const supabase = await createClient();
  if (!supabase) return notConfigured;
  return redirectHome(supabase);
}

/**
 * /completar-registro: the company of a signed-in shipper or Gerente whose
 * registration did not go through at sign-up. The kind comes from the form
 * (a Gerente chooses between a company and hombre-camión); the RPC checks
 * it against the role.
 */
export async function completeCompany(_prev: FormState, formData: FormData): Promise<FormState> {
  // D19-E1: the optional business units come one input per row.
  const entries = {
    ...formEntries(formData),
    ...businessUnitRefill(businessUnitRows(formData)),
  };
  const parsed = companyRegistrationWithAddressSchema.safeParse(
    withBusinessUnits(entries, formData),
  );
  if (!parsed.success) return invalidForm(parsed.error, entries);
  const supabase = await createClient();
  if (!supabase) return notConfigured;

  // With Cognito (AWS12) the saved company is dropped from custom:signup.
  const pending = cognitoAccountFlows() ? await cognitoPendingCompany() : null;
  const { error } = await registerCompany(
    supabase,
    parsed.data,
    pending ? { clearPending: pending.clear } : {},
  );
  if (error) {
    // A repeated RFC goes on its field (D50-5); the rest, on the whole form.
    const field = authErrorKeyField(error);
    const values = refillValues(entries);
    return field
      ? { fieldErrors: { [field]: authErrors[error] }, values }
      : { error: authErrors[error], values };
  }
  return redirectHome(supabase);
}

/**
 * Coordinator sign-up from an invitation link (G1b, G2): the account is
 * created with role `coordinator` and the confirmation email brings the
 * person back to the link, where they join the company.
 */
export async function signUpCoordinator(_prev: FormState, formData: FormData): Promise<FormState> {
  const entries = formEntries(formData);
  const token = invitationTokenField.safeParse(entries.token);
  if (!token.success) return { error: authErrors.invitationInvalid };
  const parsed = coordinatorSignUpSchema.safeParse(entries);
  if (!parsed.success) return invalidForm(parsed.error, entries);
  const values = parsed.data;
  if (cognitoAccountFlows()) {
    // AWS12: after the email code and the sign-in, back to the invitation.
    return signUpWithCognito(
      {
        email: values.email,
        password: values.password,
        fullName: values.fullName,
        metadata: {
          role: 'coordinator',
          full_name: values.fullName,
          phone: values.phone,
          terms_version: TERMS_VERSION,
        },
      },
      entries,
      invitationPath(token.data),
    );
  }
  const supabase = await createClient();
  if (!supabase) return notConfigured;

  const { data, error } = await supabase.auth.signUp({
    email: values.email,
    password: values.password,
    options: {
      emailRedirectTo: await confirmUrl(invitationPath(token.data)),
      data: {
        role: 'coordinator',
        full_name: values.fullName,
        phone: values.phone,
        terms_version: TERMS_VERSION,
      },
    },
  });
  if (error) return authFailureState(error, entries);
  if (data.session) redirect(invitationPath(token.data));
  return { message: authCopy.invitation.coordinator.checkEmail };
}

/**
 * Sign-up of an employee of Logística from their invitation link (L2, L-D7):
 * the account is created with role `logistics_employee` (it grants nothing
 * until the link is redeemed) and the confirmation email brings the person
 * back to the link, where they join the team.
 */
export async function signUpLogisticsEmployee(
  _prev: FormState,
  formData: FormData,
): Promise<FormState> {
  const entries = formEntries(formData);
  const token = invitationTokenField.safeParse(entries.token);
  if (!token.success) return { error: authErrors.invitationInvalid };
  const parsed = coordinatorSignUpSchema.safeParse(entries);
  if (!parsed.success) return invalidForm(parsed.error, entries);
  const values = parsed.data;
  const metadata = {
    role: 'logistics_employee',
    full_name: values.fullName,
    phone: values.phone,
    terms_version: TERMS_VERSION,
  };
  if (cognitoAccountFlows()) {
    return signUpWithCognito(
      { email: values.email, password: values.password, fullName: values.fullName, metadata },
      entries,
      invitationPath(token.data),
    );
  }
  const supabase = await createClient();
  if (!supabase) return notConfigured;
  const { data, error } = await supabase.auth.signUp({
    email: values.email,
    password: values.password,
    options: { emailRedirectTo: await confirmUrl(invitationPath(token.data)), data: metadata },
  });
  if (error) return authFailureState(error, entries);
  if (data.session) redirect(invitationPath(token.data));
  return { message: logisticsCopy.employeeInvitation.checkEmail };
}

/**
 * "Unirme al equipo": the signed-in employee account redeems the link
 * (accept_logistics_employee_invitation). Their home is then the second
 * factor, which every permission asks for (L-D7).
 */
export async function joinLogisticsTeam(_prev: FormState, formData: FormData): Promise<FormState> {
  const entries = formEntries(formData);
  const token = invitationTokenField.safeParse(entries.token);
  if (!token.success) return { error: authErrors.invitationInvalid };
  const supabase = await createClient();
  if (!supabase) return notConfigured;
  const { error } = await supabase.rpc('accept_logistics_employee_invitation', {
    p_token: token.data,
  });
  if (error) return { error: logisticsTeamErrorText(error.message, error.details) };
  return redirectHome(supabase);
}

/**
 * /invitacion/[token] for an employee of a client (N8): email and password
 * only, as JP asked; the name is the one the company wrote in the link. The
 * metadata carries the hash of the link, never the token: handle_new_user
 * takes a client's account without a phone only while that link is alive.
 */
export async function signUpClientEmployee(
  _prev: FormState,
  formData: FormData,
): Promise<FormState> {
  const entries = formEntries(formData);
  const token = invitationTokenField.safeParse(entries.token);
  if (!token.success) return { error: authErrors.invitationInvalid };
  const parsed = clientEmployeeSignUpSchema.safeParse(entries);
  if (!parsed.success) return invalidForm(parsed.error, entries);
  const supabase = await createClient();
  if (!supabase) return notConfigured;
  const { data: found } = await supabase.rpc('invitation_preview', { p_token: token.data });
  const invitation = found?.[0];
  if (invitation?.kind !== 'client_employee' || !invitation.invitee_name) {
    return { error: authErrors.invitationInvalid };
  }
  const { email, password } = parsed.data;
  const metadata = {
    role: 'shipper',
    full_name: invitation.invitee_name,
    terms_version: TERMS_VERSION,
    client_invitation: createHash('sha256').update(token.data).digest('hex'),
  };
  if (cognitoAccountFlows()) {
    return signUpWithCognito(
      { email, password, fullName: metadata.full_name, metadata },
      entries,
      invitationPath(token.data),
    );
  }
  const { data, error } = await supabase.auth.signUp({
    email,
    password,
    options: { emailRedirectTo: await confirmUrl(invitationPath(token.data)), data: metadata },
  });
  if (error) return authFailureState(error, entries);
  if (data.session) redirect(invitationPath(token.data));
  return { message: clientTeamCopy.landing.checkEmail };
}

/** "Unirme al equipo" (N8): the signed-in account takes the link of its company. */
export async function joinClientTeam(_prev: FormState, formData: FormData): Promise<FormState> {
  const entries = formEntries(formData);
  const token = invitationTokenField.safeParse(entries.token);
  if (!token.success) return { error: authErrors.invitationInvalid };
  const supabase = await createClient();
  if (!supabase) return notConfigured;
  const { error } = await supabase.rpc('accept_client_employee_invitation', {
    p_token: token.data,
  });
  // D15-E4: with the setting on, the phone is confirmed first, and back here.
  if (isPhoneNotConfirmedError(error)) redirect(confirmPhonePath(invitationPath(token.data)));
  if (error) return { error: clientTeamErrorText(error.message, error.details) };
  return redirectHome(supabase);
}

/**
 * "Vincular mi empresa" (L9): the account of a client or a carrier that
 * registered its company takes the link Logística sent it
 * (accept_company_invitation). The RPC checks that the account's company is of
 * the kind the link is for.
 */
export async function acceptCompanyInvitation(
  _prev: FormState,
  formData: FormData,
): Promise<FormState> {
  const entries = formEntries(formData);
  const token = invitationTokenField.safeParse(entries.token);
  if (!token.success) return { error: authErrors.invitationInvalid };
  const supabase = await createClient();
  if (!supabase) return notConfigured;
  const { error } = await supabase.rpc('accept_company_invitation', { p_token: token.data });
  if (error) return { error: logisticsVerificationErrorText(error.message) };
  return { message: logisticsVerificationCopy.invitations.landing.linked };
}

/**
 * /invitacion (D43, R1): opens the page of a pasted invitation link. Only
 * the shape is checked here; /invitacion/[token] asks the database whether
 * the link is still valid, as when the link is opened directly.
 */
export async function openInvitation(_prev: FormState, formData: FormData): Promise<FormState> {
  const entries = formEntries(formData);
  const path = invitationPathFromLink(entries.link);
  if (!path) {
    return {
      fieldErrors: { link: authCopy.joinInvitation.invalid },
      values: refillValues(entries),
    };
  }
  redirect(path);
}

/** "Unirme": a signed-in Coordinador without a company accepts the link. */
export async function joinCompany(_prev: FormState, formData: FormData): Promise<FormState> {
  const entries = formEntries(formData);
  const token = invitationTokenField.safeParse(entries.token);
  if (!token.success) return { error: authErrors.invitationInvalid };
  const supabase = await createClient();
  if (!supabase) return notConfigured;

  const { error } = await supabase.rpc('accept_coordinator_invitation', { p_token: token.data });
  // D15-E4: with the setting on, the phone is confirmed first, and back here.
  if (isPhoneNotConfirmedError(error)) redirect(confirmPhonePath(invitationPath(token.data)));
  if (error) return { error: authErrorMessage(error) };
  // R3 (D43): the invitation ends in step 4 of the Coordinador, the units of
  // their business units with their documents, once the company is approved.
  const viewer = await loadViewer(supabase);
  if (viewer && homeFor(viewer) === paths.carrier) redirect(coordinatorWelcomePath);
  return redirectHome(supabase);
}

/**
 * The first IP of the request as the hosting proxy reports it (Vercel sets
 * x-forwarded-for), or null when there is none. Informational: it goes with
 * the acceptance of the terms (terms_acceptances.ip).
 */
async function requestIp(): Promise<string | null> {
  const first = (await headers()).get('x-forwarded-for')?.split(',')[0]?.trim() ?? '';
  return isIP(first) === 0 ? null : first;
}

/**
 * /aceptar-terminos (I1): a signed-in account accepts the current version of
 * the terms (a new one, or an account from before I1) and goes on to `next`
 * or its home.
 */
export async function acceptTerms(_prev: FormState, formData: FormData): Promise<FormState> {
  const entries = formEntries(formData);
  const parsed = termsAcceptanceSchema.safeParse(entries);
  if (!parsed.success) return invalidForm(parsed.error, entries);
  const supabase = await createClient();
  if (!supabase) return notConfigured;

  const ip = await requestIp();
  const { error } = await supabase.rpc('accept_terms', {
    p_terms_version: TERMS_VERSION,
    ...(ip ? { p_ip: ip } : {}),
  });
  if (error) return { error: legalCopy.reaccept.error };
  const next = safeNextPath(entries.next);
  if (next) {
    // The phone may be left to confirm (D15-E4).
    const viewer = await loadViewer(supabase);
    redirect(viewer ? landingFor(next, viewer) : next);
  }
  return redirectHome(supabase);
}

export async function signOut(): Promise<void> {
  // With Cognito, registration and its confirmation link still open a
  // Supabase session (until the cutover): close both.
  if (webAuthBackend() === 'cognito') await signOutCognito();
  const supabase = await createClient();
  await supabase?.auth.signOut();
  redirect(paths.signIn);
}
