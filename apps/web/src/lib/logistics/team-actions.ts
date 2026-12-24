'use server';

import {
  authErrors,
  invitationUrl,
  logisticsCopy,
  logisticsEmployeeInviteSchema,
  logisticsEmployeeLimitsSchema,
  logisticsEmployeePermissionsSchema,
  logisticsTeamErrorText,
  parsePesosToCents,
  uuidField,
  validationMessages,
} from '@transport/shared';
import { revalidatePath } from 'next/cache';
import { headers } from 'next/headers';

import { siteUrl } from '../env';
import { formEntries, invalidForm, type FormState } from '../forms';
import { paths } from '../routing';
import { createClient } from '../supabase/server';

// Server actions of the Equipo tab (L2). Every write is an RPC of L1 that
// checks in Postgres that the caller is the principal (is_logistics(), aal2):
// nothing here decides who may do what, it only reads the form and words the
// answer in Spanish.

const c = logisticsCopy.team;
const notConfigured: FormState = { error: authErrors.notConfigured };

/** State of the invitation form: the link to share, shown only once. */
export interface EmployeeInvitationState {
  error?: string;
  link?: string;
  expiresAt?: string;
}

function revalidateTeam(): void {
  revalidatePath(paths.logisticsTeam, 'layout');
}

/** create_logistics_employee_invitation: the plain token only travels in this response. */
export async function issueEmployeeInvitationAction(
  _prev: EmployeeInvitationState,
  formData: FormData,
): Promise<EmployeeInvitationState> {
  const parsed = logisticsEmployeeInviteSchema.safeParse(formEntries(formData));
  if (!parsed.success) return { error: logisticsCopy.errors.generic };
  const supabase = await createClient();
  if (!supabase) return { error: authErrors.notConfigured };
  const { data, error } = await supabase.rpc('create_logistics_employee_invitation', {
    p_invitee_name: parsed.data.inviteeName,
    p_valid_for_hours: parsed.data.validForHours,
  });
  if (error) return { error: logisticsTeamErrorText(error.message, error.details) };
  const row = data[0];
  if (!row) return { error: logisticsCopy.errors.generic };
  revalidateTeam();
  const origin = (await headers()).get('origin');
  return { link: invitationUrl(siteUrl(origin), row.token), expiresAt: row.expires_at };
}

export async function revokeEmployeeInvitationAction(
  _prev: FormState,
  formData: FormData,
): Promise<FormState> {
  const id = uuidField.safeParse(formData.get('invitationId'));
  if (!id.success) return { error: logisticsCopy.errors.generic };
  const supabase = await createClient();
  if (!supabase) return notConfigured;
  const { error } = await supabase.rpc('revoke_logistics_employee_invitation', {
    p_invitation_id: id.data,
  });
  if (error) return { error: logisticsTeamErrorText(error.message, error.details) };
  revalidateTeam();
  return { message: c.pending.revoked };
}

/**
 * set_logistics_employee_permissions: the full set the form holds, replacing the old one.
 * The keys are validated against the shared catalog by the schema (unknown keys are
 * rejected); Postgres still decides who may grant what.
 */
export async function savePermissionsAction(
  _prev: FormState,
  formData: FormData,
): Promise<FormState> {
  const parsed = logisticsEmployeePermissionsSchema.safeParse({
    userId: formData.get('userId'),
    permissions: [...new Set(formData.getAll('permissions'))],
  });
  if (!parsed.success) return { error: logisticsCopy.errors.generic };
  const supabase = await createClient();
  if (!supabase) return notConfigured;
  const { error } = await supabase.rpc('set_logistics_employee_permissions', {
    p_user_id: parsed.data.userId,
    p_perms: parsed.data.permissions,
  });
  if (error) return { error: logisticsTeamErrorText(error.message, error.details) };
  revalidateTeam();
  return { message: c.member.permissionsSaved };
}

/** set_logistics_employee_limits: the two amounts are typed in pesos and travel as cents. */
export async function saveLimitsAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const entries = formEntries(formData);
  // formEntries drops empty fields; a cleared margin must come back empty, not as the stored one.
  const values = {
    ...entries,
    rateLimit: entries.rateLimit ?? '',
    minMargin: entries.minMargin ?? '',
  };
  const rate = parsePesosToCents(entries.rateLimit ?? '0');
  const margin = entries.minMargin ? parsePesosToCents(entries.minMargin) : null;
  const fieldErrors: Record<string, string> = {};
  if (rate === null) fieldErrors.rateLimit = validationMessages.amount;
  if (entries.minMargin && margin === null) fieldErrors.minMargin = validationMessages.amount;
  if (Object.keys(fieldErrors).length > 0) {
    return { fieldErrors, values };
  }
  const parsed = logisticsEmployeeLimitsSchema.safeParse({
    userId: entries.userId,
    rateChangeLimitCents: rate,
    minMarginCents: margin,
  });
  if (!parsed.success) {
    // The schema names the cents fields; the form's fields are the pesos ones.
    const state = invalidForm(parsed.error, entries);
    const names: Record<string, string> = {
      rateChangeLimitCents: 'rateLimit',
      minMarginCents: 'minMargin',
    };
    const fieldErrors = Object.fromEntries(
      Object.entries(state.fieldErrors ?? {}).map(([key, message]) => [names[key] ?? key, message]),
    );
    return { ...state, fieldErrors, values };
  }
  const supabase = await createClient();
  if (!supabase) return notConfigured;
  const { error } = await supabase.rpc('set_logistics_employee_limits', {
    p_user_id: parsed.data.userId,
    p_rate_change_limit_cents: parsed.data.rateChangeLimitCents,
    p_min_margin_cents: parsed.data.minMarginCents ?? undefined,
  });
  if (error) return { error: logisticsTeamErrorText(error.message, error.details), values };
  revalidateTeam();
  return { message: c.member.limitsSaved, values };
}

/** deactivate_logistics_employee / reactivate_logistics_employee, by the button pressed. */
export async function setEmployeeAccessAction(
  _prev: FormState,
  formData: FormData,
): Promise<FormState> {
  const id = uuidField.safeParse(formData.get('userId'));
  const on = formData.get('access') === 'reactivate';
  if (!id.success) return { error: logisticsCopy.errors.generic };
  const supabase = await createClient();
  if (!supabase) return notConfigured;
  const { error } = await supabase.rpc(
    on ? 'reactivate_logistics_employee' : 'deactivate_logistics_employee',
    { p_user_id: id.data },
  );
  if (error) return { error: logisticsTeamErrorText(error.message, error.details) };
  revalidateTeam();
  return { message: on ? c.member.reactivated : c.member.deactivated };
}
