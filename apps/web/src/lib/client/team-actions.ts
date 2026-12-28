'use server';

import {
  authErrors,
  clientEmployeeInviteSchema,
  clientEmployeePermissionsSchema,
  clientTeamCopy,
  clientTeamErrorText,
  invitationUrl,
  uuidField,
} from '@transport/shared';
import { revalidatePath } from 'next/cache';
import { headers } from 'next/headers';

import { siteUrl } from '../env';
import { formEntries, invalidForm, type FormState } from '../forms';
import { paths } from '../routing';
import { createClient } from '../supabase/server';

// Server actions of /cliente/equipo (N8). Every write is an RPC that checks in
// Postgres who the caller is and what they may give: nothing here decides it.

const c = clientTeamCopy;
const notConfigured: FormState = { error: authErrors.notConfigured };

/** State of the invitation form: the link to share, shown only once. */
export interface ClientInvitationState extends FormState {
  link?: string;
  expiresAt?: string;
}

function revalidateTeam(): void {
  revalidatePath(paths.shipperTeam, 'layout');
}

/** create_client_employee_invitation: the plain token only travels in this response. */
export async function inviteClientEmployee(
  _prev: ClientInvitationState,
  formData: FormData,
): Promise<ClientInvitationState> {
  const entries = formEntries(formData);
  const parsed = clientEmployeeInviteSchema.safeParse({
    inviteeName: entries.inviteeName,
    permissions: formData.getAll('permissions'),
  });
  if (!parsed.success) return invalidForm(parsed.error, entries);
  const supabase = await createClient();
  if (!supabase) return notConfigured;
  const { data, error } = await supabase.rpc('create_client_employee_invitation', {
    p_invitee_name: parsed.data.inviteeName,
    p_perms: parsed.data.permissions,
  });
  const row = data?.[0];
  if (error || !row) {
    return {
      error: clientTeamErrorText(error?.message, error?.details),
      values: { inviteeName: parsed.data.inviteeName },
    };
  }
  revalidateTeam();
  const origin = (await headers()).get('origin');
  return { link: invitationUrl(siteUrl(origin), row.token), expiresAt: row.expires_at };
}

export async function revokeClientInvitation(
  _prev: FormState,
  formData: FormData,
): Promise<FormState> {
  const id = uuidField.safeParse(formData.get('invitationId'));
  if (!id.success) return { error: c.errors.generic };
  const supabase = await createClient();
  if (!supabase) return notConfigured;
  const { error } = await supabase.rpc('revoke_client_employee_invitation', {
    p_invitation_id: id.data,
  });
  if (error) return { error: clientTeamErrorText(error.message, error.details) };
  revalidateTeam();
  return {};
}

/** set_client_employee_permissions: the full set the form holds, replacing the old one. */
export async function saveClientPermissions(
  _prev: FormState,
  formData: FormData,
): Promise<FormState> {
  const parsed = clientEmployeePermissionsSchema.safeParse({
    userId: formData.get('userId'),
    permissions: formData.getAll('permissions'),
  });
  if (!parsed.success) return { error: c.errors.generic };
  const supabase = await createClient();
  if (!supabase) return notConfigured;
  const { error } = await supabase.rpc('set_client_employee_permissions', {
    p_user_id: parsed.data.userId,
    p_perms: parsed.data.permissions,
  });
  if (error) return { error: clientTeamErrorText(error.message, error.details) };
  revalidateTeam();
  return { message: c.member.saved };
}

/** deactivate_client_employee / reactivate_client_employee, by the button pressed. */
export async function setClientEmployeeAccess(
  _prev: FormState,
  formData: FormData,
): Promise<FormState> {
  const id = uuidField.safeParse(formData.get('userId'));
  if (!id.success) return { error: c.errors.generic };
  const on = formData.get('access') === 'reactivate';
  const supabase = await createClient();
  if (!supabase) return notConfigured;
  const { error } = await supabase.rpc(
    on ? 'reactivate_client_employee' : 'deactivate_client_employee',
    { p_user_id: id.data },
  );
  if (error) return { error: clientTeamErrorText(error.message, error.details) };
  revalidateTeam();
  return { message: on ? c.member.reactivated : c.member.deactivated };
}
