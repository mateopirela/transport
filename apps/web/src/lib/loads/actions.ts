'use server';

import { authErrors, loadsCopy, uuidField, validationMessages, type Json } from '@transport/shared';
import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';

import { formEntries, refillValues, type FormState } from '../forms';
import { loadPath, paths } from '../routing';
import { createClient } from '../supabase/server';
import { loadErrorMessage, needsNewQuote } from './errors';
import { newLoadIntent, parseBrokeredLoadForm, parseLoadForm } from './form';

const notConfigured: FormState = { error: authErrors.notConfigured };

/** Load id from a hidden input; anything malformed is treated as not found. */
function loadIdOf(formData: FormData): string | null {
  const parsed = uuidField.safeParse(formData.get('loadId'));
  return parsed.success ? parsed.data : null;
}

/** The version of a load the screen showed (N10), from a hidden input. */
function revisionOf(formData: FormData): number | null {
  const revision = Number(formData.get('revision'));
  return Number.isSafeInteger(revision) && revision > 0 ? revision : null;
}

/** What saving a load answers; `newQuote`: nothing was saved until the client accepts a new price. */
export interface LoadFormState extends FormState {
  newQuote?: true;
}

/**
 * Sends a new load to Logística (N-D4), keeps it as a draft or updates one:
 * the client never publishes a load itself. The RPCs are the authority: they
 * check the shipper, the company status, the load status and the payload
 * again; this only validates for clear field errors.
 */
export async function saveLoad(_prev: LoadFormState, formData: FormData): Promise<LoadFormState> {
  const entries = formEntries(formData);
  const requirements = formData.getAll('specialRequirements').filter((v) => typeof v === 'string');
  const intent = formData.has('loadId') ? null : newLoadIntent(entries.intent);
  // A new load the client sends to the platform (I6): its own RPC.
  if (intent === 'send') return requestBrokeredLoad(entries, requirements);
  // A load Logística already has (N10): the form carries its version.
  if (formData.has('revision')) return correctLoad(formData, entries, requirements);
  const parsed = parseLoadForm(entries, requirements);
  if (!parsed.success) return { ...parsed.state, error: loadsCopy.form.fixErrors };
  const supabase = await createClient();
  if (!supabase) return notConfigured;
  const payload = parsed.data as unknown as Json;
  const failed = (error: Parameters<typeof loadErrorMessage>[0]): FormState => ({
    error: loadErrorMessage(error),
    values: { ...refillValues(entries), specialRequirements: requirements.join(',') },
  });

  let loadId = loadIdOf(formData);
  if (formData.has('loadId')) {
    if (!loadId) return { error: loadsCopy.errors.notFound };
    const { error } = await supabase.rpc('update_load', { p_load_id: loadId, p_load: payload });
    if (error) return failed(error);
  } else {
    const { data, error } = await supabase.rpc('create_load', { p_load: payload });
    if (error) return failed(error);
    loadId = data;
  }

  revalidatePath(paths.shipper, 'layout');
  redirect(loadPath(loadId));
}

/**
 * Corrects a load already sent to Logística (N10). When the change makes the
 * price fall, correct_load saves nothing until the client accepts it: the form
 * asks and sends the same again with `acceptNewQuote`.
 */
async function correctLoad(
  formData: FormData,
  entries: Record<string, string>,
  requirements: string[],
): Promise<LoadFormState> {
  const loadId = loadIdOf(formData);
  const revision = revisionOf(formData);
  if (!loadId || revision === null) return { error: loadsCopy.errors.notFound };
  const parsed = parseBrokeredLoadForm(entries, requirements);
  if (!parsed.success) return { ...parsed.state, error: loadsCopy.form.fixErrors };
  const supabase = await createClient();
  if (!supabase) return notConfigured;
  const { error } = await supabase.rpc('correct_load', {
    p_load_id: loadId,
    p_load: parsed.data as unknown as Json,
    p_revision: revision,
    p_target_price_cents: parsed.targetPriceCents ?? undefined,
    p_accept_new_quote: formData.get('acceptNewQuote') === '1',
  });
  if (error) {
    const values = { ...refillValues(entries), specialRequirements: requirements.join(',') };
    return needsNewQuote(error)
      ? { newQuote: true, values }
      : { error: loadErrorMessage(error), values };
  }
  revalidatePath(paths.shipper, 'layout');
  redirect(loadPath(loadId));
}

/**
 * Sends a new load to the platform (I6, D39): request_brokered_load with the
 * client's target price, or none ("Por cotizar"). Transport prices it. With
 * the urgent box ticked (Q5) it then asks for the quote as urgent. The load is
 * already sent if that fails: its page says so and offers to ask again.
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
  const urgent = entries.urgent === '1';
  const notMarked =
    urgent && (await supabase.rpc('request_urgent_quote', { p_load_id: data })).error !== null;
  revalidatePath(paths.shipper, 'layout');
  redirect(notMarked ? `${loadPath(data)}?urgente=no` : loadPath(data));
}

/** Asks Logística for the pending quote of a load as urgent (Q5). Asking twice changes nothing. */
export async function requestUrgentQuote(_prev: FormState, formData: FormData): Promise<FormState> {
  const loadId = loadIdOf(formData);
  if (!loadId) return { error: loadsCopy.errors.notFound };
  const supabase = await createClient();
  if (!supabase) return notConfigured;
  const { error } = await supabase.rpc('request_urgent_quote', { p_load_id: loadId });
  revalidatePath(paths.shipper, 'layout');
  if (error) return { error: loadErrorMessage(error) };
  return {};
}

/**
 * Sends a draft to the platform (W2, D39-E1): request_brokered_draft, with the
 * draft's price on screen as the client's target, or none ("Por cotizar").
 */
export async function sendDraftToPlatform(
  _prev: FormState,
  formData: FormData,
): Promise<FormState> {
  const loadId = loadIdOf(formData);
  const raw = formData.get('targetPriceCents');
  const target = raw === null || raw === '' ? undefined : Number(raw);
  if (!loadId || (target !== undefined && (!Number.isSafeInteger(target) || target <= 0))) {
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
 */
export async function approveBrokeredQuote(
  _prev: FormState,
  formData: FormData,
): Promise<FormState> {
  const loadId = loadIdOf(formData);
  const price = Number(formData.get('priceCents'));
  const revision = revisionOf(formData);
  if (!loadId || revision === null || !Number.isSafeInteger(price) || price <= 0) {
    return { error: loadsCopy.errors.notFound };
  }
  const supabase = await createClient();
  if (!supabase) return notConfigured;
  const { error } = await supabase.rpc('approve_brokered_quote', {
    p_load_id: loadId,
    p_client_price_cents: price,
    p_revision: revision,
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
  const revision = revisionOf(formData);
  if (!loadId || revision === null || !Number.isSafeInteger(price) || price <= 0) {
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
    p_revision: revision,
  });
  revalidatePath(paths.shipper, 'layout');
  if (error) return { error: loadErrorMessage(error) };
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
