'use server';

import {
  authErrors,
  logisticsMarginCopy,
  parsePesosToCents,
  uuidField,
  validationMessages,
} from '@transport/shared';
import { revalidatePath } from 'next/cache';

import type { FormState } from '../forms';
import { logisticsLoadPath, paths } from '../routing';
import { createClient } from '../supabase/server';
import { decideMarginErrorMessage, setMinMarginErrorMessage } from './margin-errors';

const c = logisticsMarginCopy;

/**
 * Granular permission keys that gate the margin actions. They mirror the shared
 * catalog; the database (has_logistics_permission, which the principal always
 * satisfies) stays the source of truth, this only denies early with a clear state.
 */
const PERMISSION_DECIDE_APPROVAL = 'loads';
const PERMISSION_MIN_MARGIN = 'team';

type PermissionRpc = (
  fn: string,
  args: Record<string, unknown>,
) => Promise<{ data: unknown; error: unknown }>;

/** True when the caller holds the permission. Fails closed on any error. */
async function hasPermission(
  supabase: NonNullable<Awaited<ReturnType<typeof createClient>>>,
  key: string,
): Promise<boolean> {
  const rpc = (supabase as unknown as { rpc: PermissionRpc }).rpc.bind(supabase);
  const { data, error } = await rpc('has_logistics_permission', { p_key: key });
  return !error && data === true;
}

/** Longest note of an answer (the RPC refuses more). */
const NOTE_MAX = 1000;

/**
 * The principal answers a request of approval (logistics_decide_margin_approval):
 * "approve" contracts the offer, "reject" leaves it pending. Only the principal
 * passes the RPC; an employee gets 42501 there whatever this form sends.
 */
export async function decideMarginApprovalAction(
  _prev: FormState,
  formData: FormData,
): Promise<FormState> {
  const approvalId = uuidField.safeParse(formData.get('approvalId'));
  const loadId = uuidField.safeParse(formData.get('loadId'));
  const decision = formData.get('decision');
  if (!approvalId.success || !loadId.success) return { error: c.errors.generic };
  if (decision !== 'approve' && decision !== 'reject') return { error: c.errors.generic };
  const raw = formData.get('note');
  const note = typeof raw === 'string' ? raw.trim() : '';
  if (note.length > NOTE_MAX) return { error: c.decide.noteTooLong };

  const supabase = await createClient();
  if (!supabase) return { error: authErrors.notConfigured };
  if (!(await hasPermission(supabase, PERMISSION_DECIDE_APPROVAL))) {
    return { error: c.errors.generic };
  }
  const { error } = await supabase.rpc('logistics_decide_margin_approval', {
    p_approval_id: approvalId.data,
    p_approve: decision === 'approve',
    ...(note === '' ? {} : { p_note: note }),
  });
  if (error) return { error: decideMarginErrorMessage(error) };
  revalidatePath(logisticsLoadPath(loadId.data));
  revalidatePath(paths.logisticsLoads);
  revalidatePath(paths.logistics, 'layout');
  return { message: decision === 'approve' ? c.decide.approved : c.decide.rejected };
}

/** The global minimum margin, typed in pesos (set_logistics_min_margin: the principal only). */
export async function setMinMarginAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const raw = String(formData.get('minMargin') ?? '').trim();
  const values = { minMargin: raw };
  const cents = raw === '' ? 0 : parsePesosToCents(raw);
  if (cents === null) return { fieldErrors: { minMargin: validationMessages.amount }, values };

  const supabase = await createClient();
  if (!supabase) return { error: authErrors.notConfigured, values };
  if (!(await hasPermission(supabase, PERMISSION_MIN_MARGIN))) {
    return { error: c.errors.generic, values };
  }
  const { error } = await supabase.rpc('set_logistics_min_margin', { p_min_margin_cents: cents });
  if (error) return { error: setMinMarginErrorMessage(error), values };
  revalidatePath(paths.logisticsTeam);
  return { message: c.policy.saved, values };
}
