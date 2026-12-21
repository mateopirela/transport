'use server';

import { authErrors, loadsCopy, uuidField, validationMessages, type Json } from '@transport/shared';
import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';

import { formEntries, refillValues, type FormState } from '../forms';
import { loadPath, paths } from '../routing';
import { createClient } from '../supabase/server';
import { loadErrorMessage } from './errors';
import {
  isBrokeredForm,
  newLoadIntent,
  parseBrokeredLoadForm,
  parseDraftForPlatform,
  parseLoadForm,
} from './form';

const notConfigured: FormState = { error: authErrors.notConfigured };

/** Load id from a hidden input; anything malformed is treated as not found. */
function loadIdOf(formData: FormData): string | null {
  const parsed = uuidField.safeParse(formData.get('loadId'));
  return parsed.success ? parsed.data : null;
}

/**
 * Creates (as draft, optionally publishing it), sends to the platform or
 * updates a load. Every new load goes to the platform unless the admin opened
 * direct publishing (W2, D39-E1): the form says which. The RPCs are
 * the authority: they check the shipper, the company status, the load status
 * and the payload again; this only validates for clear field errors.
 */
export async function saveLoad(_prev: FormState, formData: FormData): Promise<FormState> {
  const entries = formEntries(formData);
  const requirements = formData.getAll('specialRequirements').filter((v) => typeof v === 'string');
  const intent = formData.has('loadId') ? null : newLoadIntent(entries, entries.intent);
  // A new load the client sends to the platform (I6): its own RPC.
  if (intent === 'send') return requestBrokeredLoad(entries, requirements);
  const parsed =
    intent === 'draft' && isBrokeredForm(entries)
      ? parseDraftForPlatform(entries, requirements)
      : parseLoadForm(entries, requirements);
  if (!parsed.success) return { ...parsed.state, error: loadsCopy.form.fixErrors };
  const supabase = await createClient();
  if (!supabase) return notConfigured;
  const payload = parsed.data as unknown as Json;
  const failed = (error: Parameters<typeof loadErrorMessage>[0]): FormState => ({
    error: loadErrorMessage(error),
    values: { ...refillValues(entries), specialRequirements: requirements.join(',') },
  });

  let loadId = loadIdOf(formData);
  let publishFailed = false;
  if (formData.has('loadId')) {
    if (!loadId) return { error: loadsCopy.errors.notFound };
    // update_client_load applies the per-status editing rules and the
    // publish_loads permission. A major change after the quote is accepted
    // becomes a change request for Transport instead of an in-place edit.
    const { data, error } = await supabase.rpc('update_client_load', {
      p_load_id: loadId,
      p_load: payload,
    });
    if (error) return failed(error);
    const result = data as { status?: string } | null;
    if (result && typeof result === 'object' && result.status === 'review') {
      revalidatePath(paths.shipper, 'layout');
      redirect(`${loadPath(loadId)}?aviso=cambio-en-revision`);
    }
  } else {
    const { data, error } = await supabase.rpc('create_load', { p_load: payload });
    if (error) return failed(error);
    loadId = data;
    if (intent === 'publish') {
      // The draft exists already: on failure, show it instead of an error that
      // would invite a second submit (and a duplicate draft).
      const { error: publishError } = await supabase.rpc('publish_load', { p_load_id: loadId });
      publishFailed = publishError !== null;
    }
  }

  revalidatePath(paths.shipper, 'layout');
  redirect(publishFailed ? `${loadPath(loadId)}?aviso=no-publicada` : loadPath(loadId));
}

/**
 * Sends a new load to the platform (I6, D39): request_brokered_load with the
 * client's target price, or none ("Por cotizar"). Transport prices it.
 */
async function requestBrokeredLoad(
  entries: Record<string, string>,
  requirements: string[],
): Promise<FormState> {
  const parsed = parseBrokeredLoadForm(entries, requirements);
  if (!parsed.success) return { ...parsed.state, error: loadsCopy.form.fixErrors };
  const supabase = await createClient();
  if (!supabase) return notConfigured;
  const { data, error } = await supabase.rpc('request_brokered_load', {
    p_load: parsed.data as unknown as Json,
    p_target_price_cents: parsed.targetPriceCents ?? undefined,
  });
  if (error) {
    return {
      error: loadErrorMessage(error),
      values: { ...refillValues(entries), specialRequirements: requirements.join(',') },
    };
  }
  revalidatePath(paths.shipper, 'layout');
  redirect(loadPath(data));
}

/**
 * Sends a draft to the platform (W2, D39-E1): request_brokered_draft, with the
 * draft's price on screen as the client's target.
 */
export async function sendDraftToPlatform(
  _prev: FormState,
  formData: FormData,
): Promise<FormState> {
  const loadId = loadIdOf(formData);
  const target = Number(formData.get('targetPriceCents'));
  if (!loadId || !Number.isSafeInteger(target) || target <= 0) {
    return { error: loadsCopy.errors.notFound };
  }
  const supabase = await createClient();
  if (!supabase) return notConfigured;
  const { error } = await supabase.rpc('request_brokered_draft', {
    p_load_id: loadId,
    p_target_price_cents: target,
  });
  revalidatePath(paths.shipper, 'layout');
  if (error) return { error: loadErrorMessage(error) };
  return {};
}

/**
 * Approves the price Transport quoted for a brokered load (I6): the one the
 * client saw, so a price changed meanwhile is refused and shown again.
 * The RPC checks the accept_quotes permission of the team member; a missing
 * permission comes back as an error mapped by loadErrorMessage.
 */
export async function approveBrokeredQuote(
  _prev: FormState,
  formData: FormData,
): Promise<FormState> {
  const loadId = loadIdOf(formData);
  const price = Number(formData.get('priceCents'));
  if (!loadId || !Number.isSafeInteger(price) || price <= 0) {
    return { error: loadsCopy.errors.notFound };
  }
  const supabase = await createClient();
  if (!supabase) return notConfigured;
  const { error } = await supabase.rpc('approve_brokered_quote', {
    p_load_id: loadId,
    p_client_price_cents: price,
  });
  revalidatePath(paths.shipper, 'layout');
  if (error) return { error: loadErrorMessage(error) };
  return {};
}

/**
 * Rejects the price Transport quoted (L4): the one the client saw, with an
 * optional reason. The load stays a draft and is quoted again.
 */
export async function rejectBrokeredQuote(
  _prev: FormState,
  formData: FormData,
): Promise<FormState> {
  const loadId = loadIdOf(formData);
  const price = Number(formData.get('priceCents'));
  if (!loadId || !Number.isSafeInteger(price) || price <= 0) {
    return { error: loadsCopy.errors.notFound };
  }
  const reason = formData.get('reason');
  const text = typeof reason === 'string' ? reason.trim() : '';
  if (text.length > 1000) return { fieldErrors: { reason: validationMessages.tooLong(1000) } };
  const supabase = await createClient();
  if (!supabase) return notConfigured;
  const { error } = await supabase.rpc('reject_brokered_quote', {
    p_load_id: loadId,
    p_client_price_cents: price,
    p_reason: text || undefined,
  });
  revalidatePath(paths.shipper, 'layout');
  if (error) return { error: loadErrorMessage(error) };
  return {};
}

/** Publishes a draft (draft → published). */
export async function publishLoad(_prev: FormState, formData: FormData): Promise<FormState> {
  const loadId = loadIdOf(formData);
  if (!loadId) return { error: loadsCopy.errors.notFound };
  const supabase = await createClient();
  if (!supabase) return notConfigured;
  const { error } = await supabase.rpc('publish_load', { p_load_id: loadId });
  if (error) return { error: loadErrorMessage(error) };
  revalidatePath(paths.shipper, 'layout');
  return {};
}

/** Cancels a load that is not contracted yet; pending offers are rejected by the RPC. */
export async function cancelLoad(_prev: FormState, formData: FormData): Promise<FormState> {
  const loadId = loadIdOf(formData);
  if (!loadId) return { error: loadsCopy.errors.notFound };
  const reason = formData.get('reason');
  const text = typeof reason === 'string' ? reason.trim() : '';
  if (text.length > 1000) return { fieldErrors: { reason: validationMessages.tooLong(1000) } };
  const supabase = await createClient();
  if (!supabase) return notConfigured;
  const { error } = await supabase.rpc('cancel_load', {
    p_load_id: loadId,
    p_reason: text || undefined,
  });
  if (error) return { error: loadErrorMessage(error) };
  revalidatePath(paths.shipper, 'layout');
  return {};
}
