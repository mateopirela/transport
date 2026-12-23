'use server';

import {
  authErrors,
  companyInviteSchema,
  csfCheckCopy,
  endOfDayInMexicoCity,
  invitationUrl,
  logisticsCompanyReviewSchema,
  logisticsDocumentReviewSchema,
  logisticsVerificationCopy,
  logisticsVerificationErrorText,
  uuidField,
} from '@transport/shared';
import { revalidatePath } from 'next/cache';
import { headers } from 'next/headers';

import { siteUrl } from '../env';
import { formEntries, invalidForm, refillValues, type FormState } from '../forms';
import { logisticsDirectoryCompanyPath, paths } from '../routing';
import { createClient } from '../supabase/server';

// Server actions of the verification and the invitations of the Directorio
// (L9). Every write is an RPC that checks in Postgres that the caller is the
// principal or an employee with the permission (and the second factor):
// nothing here decides who may do what, it only reads the form and words the
// answer in Spanish.

const c = logisticsVerificationCopy;
const notConfigured: FormState = { error: authErrors.notConfigured };

function revalidateVerification(companyId: string): void {
  revalidatePath(paths.logisticsVerification);
  revalidatePath(logisticsDirectoryCompanyPath(companyId));
  revalidatePath(paths.logisticsDirectory);
}

/** logistics_review_document: approve, reject or ask for a correction. */
export async function reviewDocumentAction(
  _prev: FormState,
  formData: FormData,
): Promise<FormState> {
  const entries = formEntries(formData);
  const parsed = logisticsDocumentReviewSchema.safeParse(entries);
  if (!parsed.success) return invalidForm(parsed.error, entries);
  const supabase = await createClient();
  if (!supabase) return notConfigured;
  const v = parsed.data;
  const { error } = await supabase.rpc('logistics_review_document', {
    p_document_id: v.documentId,
    p_decision: v.decision,
    p_notes: v.notes,
    p_expires_at: v.expiresOn ? endOfDayInMexicoCity(v.expiresOn) : undefined,
  });
  if (error) {
    return { error: logisticsVerificationErrorText(error.message), values: refillValues(entries) };
  }
  revalidateVerification(v.companyId);
  return { message: c.decisions.done[v.decision] };
}

/** logistics_revert_automatic_approval: back to the queue, with a reason (M3). */
export async function revertAutomaticApprovalAction(
  _prev: FormState,
  formData: FormData,
): Promise<FormState> {
  const documentId = uuidField.safeParse(formData.get('documentId'));
  const companyId = uuidField.safeParse(formData.get('companyId'));
  if (!documentId.success || !companyId.success) return { error: c.errors.generic };
  const raw = formData.get('notes');
  const notes = typeof raw === 'string' ? raw.trim() : '';
  if (!notes) return { fieldErrors: { notes: c.errors.reasonRequired } };
  const supabase = await createClient();
  if (!supabase) return notConfigured;
  const { error } = await supabase.rpc('logistics_revert_automatic_approval', {
    p_document_id: documentId.data,
    p_reason: notes,
  });
  if (error) return { error: logisticsVerificationErrorText(error.message), values: { notes } };
  revalidateVerification(companyId.data);
  return { message: csfCheckCopy.revert.done };
}

/** logistics_review_company: approve or reject (suspending stays the admin's). */
export async function reviewCompanyAction(
  _prev: FormState,
  formData: FormData,
): Promise<FormState> {
  const entries = formEntries(formData);
  const parsed = logisticsCompanyReviewSchema.safeParse(entries);
  if (!parsed.success) return invalidForm(parsed.error, entries);
  const supabase = await createClient();
  if (!supabase) return notConfigured;
  const v = parsed.data;
  const { error } = await supabase.rpc('logistics_review_company', {
    p_company_id: v.companyId,
    p_decision: v.decision,
    p_notes: v.notes,
  });
  if (error) {
    return { error: logisticsVerificationErrorText(error.message), values: refillValues(entries) };
  }
  revalidateVerification(v.companyId);
  return {
    message:
      v.decision === 'approve' ? c.decisions.done.companyApprove : c.decisions.done.companyReject,
  };
}

/** State of the invitation form: the link to share, shown only once. */
export interface CompanyInvitationState {
  error?: string;
  link?: string;
  expiresAt?: string;
  kind?: 'client_company' | 'carrier_company';
}

/** create_logistics_company_invitation: the plain token only travels in this response. */
export async function issueCompanyInvitationAction(
  _prev: CompanyInvitationState,
  formData: FormData,
): Promise<CompanyInvitationState> {
  const parsed = companyInviteSchema.safeParse(formEntries(formData));
  if (!parsed.success) return { error: c.errors.generic };
  const supabase = await createClient();
  if (!supabase) return { error: authErrors.notConfigured };
  const { data, error } = await supabase.rpc('create_logistics_company_invitation', {
    p_kind: parsed.data.kind,
    p_invitee_name: parsed.data.inviteeName,
    p_valid_for_hours: parsed.data.validForHours,
  });
  if (error) return { error: logisticsVerificationErrorText(error.message) };
  const row = data[0];
  if (!row) return { error: c.errors.generic };
  revalidatePath(paths.logisticsCompanyInvitations);
  const origin = (await headers()).get('origin');
  return {
    link: invitationUrl(siteUrl(origin), row.token),
    expiresAt: row.expires_at,
    kind: parsed.data.kind,
  };
}

export async function revokeCompanyInvitationAction(
  _prev: FormState,
  formData: FormData,
): Promise<FormState> {
  const id = uuidField.safeParse(formData.get('invitationId'));
  if (!id.success) return { error: c.errors.generic };
  const supabase = await createClient();
  if (!supabase) return notConfigured;
  const { error } = await supabase.rpc('revoke_logistics_company_invitation', {
    p_invitation_id: id.data,
  });
  if (error) return { error: logisticsVerificationErrorText(error.message) };
  revalidatePath(paths.logisticsCompanyInvitations);
  return { message: c.invitations.list.revoked };
}
