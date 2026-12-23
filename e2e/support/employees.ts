import { createHash } from 'node:crypto';

import { createClient } from '@supabase/supabase-js';
import {
  TERMS_VERSION,
  type ClientPermission,
  type Database,
  type LogisticsPermission,
} from '@transport/shared';

import { signInAsStaff, type Client } from './actors';
import { supabaseSettings } from './env';
import { waitForEmailCode } from './mailpit';
import { unusedCode } from './totp';

// Employees of Logística for the permission matrix (L14). Each one goes
// through what a real person does, without the screens: the principal issues
// the link (D43), the employee signs up with the role of employee, confirms
// the email with its code, joins the team with the link and enrolls the
// second factor (L-D7); then the principal gives the keys. Every call is the
// RPC or the Auth endpoint the web uses, with the anon key.

export interface Employee {
  /** The employee's own client, past the second factor (aal2). */
  client: Client;
  userId: string;
  email: string;
  password: string;
  /** The key of their authenticator app, to pass the challenge on the web. */
  totpKey: string;
}

const SUBJECT_CONFIRM = 'Confirma tu correo';

/** The principal's client: one per worker, since every sign-in spends a code. */
let principalClient: Promise<Client> | undefined;

export function principal(): Promise<Client> {
  principalClient ??= signInAsStaff('logistica');
  return principalClient;
}

export async function createEmployee(input: {
  /** Letters only: Equipo lists the employees of every earlier run by name. */
  fullName: string;
  email: string;
  phone: string;
  permissions: readonly LogisticsPermission[];
  password?: string;
}): Promise<Employee> {
  const password = input.password ?? 'Prueba1234';
  const desk = await principal();

  const invitation = await desk.rpc('create_logistics_employee_invitation', {
    p_invitee_name: input.fullName,
    p_valid_for_hours: 24,
  });
  const token = invitation.data?.[0]?.token;
  if (invitation.error || !token) {
    throw new Error(`Invitation failed: ${invitation.error?.message ?? 'no token'}`);
  }

  const { url, anonKey } = supabaseSettings();
  const client = createClient<Database>(url, anonKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const signUp = await client.auth.signUp({
    email: input.email,
    password,
    options: {
      data: {
        role: 'logistics_employee',
        full_name: input.fullName,
        phone: input.phone,
        terms_version: TERMS_VERSION,
      },
    },
  });
  if (signUp.error) throw new Error(`Sign-up failed: ${signUp.error.message}`);

  const mail = await waitForEmailCode(input.email, SUBJECT_CONFIRM);
  const verified = await client.auth.verifyOtp({
    email: input.email,
    token: mail.code,
    type: 'email',
  });
  const userId = verified.data.user?.id;
  if (verified.error || !userId) {
    throw new Error(`Confirmation failed: ${verified.error?.message ?? 'no user'}`);
  }

  const joined = await client.rpc('accept_logistics_employee_invitation', { p_token: token });
  if (joined.error) throw new Error(`Joining the team failed: ${joined.error.message}`);

  const enrolled = await client.auth.mfa.enroll({ factorType: 'totp' });
  if (enrolled.error) throw new Error(`Enrolling failed: ${enrolled.error.message}`);
  const totpKey = enrolled.data.totp.secret;
  const challenged = await client.auth.mfa.challengeAndVerify({
    factorId: enrolled.data.id,
    code: await unusedCode(totpKey),
  });
  if (challenged.error) throw new Error(`Second factor failed: ${challenged.error.message}`);

  const given = await desk.rpc('set_logistics_employee_permissions', {
    p_user_id: userId,
    p_perms: [...input.permissions],
  });
  if (given.error) throw new Error(`Permissions failed: ${given.error.message}`);

  return { client, userId, email: input.email, password, totpKey };
}

/** The principal changes the keys of an employee (the whole set, as the form does). */
export async function setPermissions(
  employee: Employee,
  permissions: readonly LogisticsPermission[],
): Promise<void> {
  const desk = await principal();
  const { error } = await desk.rpc('set_logistics_employee_permissions', {
    p_user_id: employee.userId,
    p_perms: [...permissions],
  });
  if (error) throw new Error(`Permissions failed: ${error.message}`);
}

/** Letters only, unique per run, for an employee's name. */
export function lettersFor(run: number, seed: string): string {
  return `${seed} ${String(run)
    .slice(-6)
    .replace(/\d/gu, (d) => 'abcdefghij'[Number(d)] ?? 'x')}`;
}

/**
 * An employee of a client company (N8): its administrator issues the link, the
 * employee signs up with it, confirms the email with its code and joins the
 * company with the permissions of the link. The screens of this are in
 * client-team.spec.ts.
 */
export async function createClientEmployee(
  administrator: Client,
  input: { fullName: string; email: string; password: string; permissions: ClientPermission[] },
): Promise<Client> {
  const invitation = await administrator.rpc('create_client_employee_invitation', {
    p_invitee_name: input.fullName,
    p_perms: input.permissions,
  });
  const token = invitation.data?.[0]?.token;
  if (invitation.error || !token) {
    throw new Error(`Invitation failed: ${invitation.error?.message ?? 'no token'}`);
  }
  const { url, anonKey } = supabaseSettings();
  const client = createClient<Database>(url, anonKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const signUp = await client.auth.signUp({
    email: input.email,
    password: input.password,
    options: {
      data: {
        role: 'shipper',
        full_name: input.fullName,
        terms_version: TERMS_VERSION,
        client_invitation: createHash('sha256').update(token).digest('hex'),
      },
    },
  });
  if (signUp.error) throw new Error(`Sign-up failed: ${signUp.error.message}`);
  const mail = await waitForEmailCode(input.email, SUBJECT_CONFIRM);
  const verified = await client.auth.verifyOtp({
    email: input.email,
    token: mail.code,
    type: 'email',
  });
  if (verified.error) throw new Error(`Confirmation failed: ${verified.error.message}`);
  const joined = await client.rpc('accept_client_employee_invitation', { p_token: token });
  if (joined.error) throw new Error(`Joining the company failed: ${joined.error.message}`);
  return client;
}
