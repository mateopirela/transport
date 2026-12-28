'use server';

import { authErrors, cancelTripSchema, logisticsTripsCopy, uuidField } from '@transport/shared';
import { revalidatePath } from 'next/cache';
import { z } from 'zod';

import { formEntries, invalidForm, refillValues, type FormState } from '../forms';
import { logisticsTripPath, paths } from '../routing';
import { createClient } from '../supabase/server';
import {
  cancelLogisticsTripErrorMessage,
  confirmCoverageErrorMessage,
  postTripMessageErrorMessage,
} from './trip-errors';

// Server actions of the trips of Logística (L7). Each write is an RPC that
// checks in Postgres who the caller is (the principal, or an employee with
// `trips.cancel`, `trips.chats` or `trips.coverage`): nothing here decides who may do what.

const notConfigured: FormState = { error: authErrors.notConfigured };

/** logistics_cancel_trip: the reason of the list and notes (required for "Otro"). */
export async function cancelLogisticsTripAction(
  _prev: FormState,
  formData: FormData,
): Promise<FormState> {
  const tripId = uuidField.safeParse(formData.get('tripId'));
  if (!tripId.success) return { error: logisticsTripsCopy.errors.tripNotFound };
  const entries = formEntries(formData);
  const parsed = cancelTripSchema.safeParse({
    reasonCode: entries.reasonCode,
    notes: entries.notes,
  });
  if (!parsed.success) return invalidForm(parsed.error, entries);
  const supabase = await createClient();
  if (!supabase) return notConfigured;
  const { error } = await supabase.rpc('logistics_cancel_trip', {
    p_trip_id: tripId.data,
    p_reason_code: parsed.data.reasonCode,
    p_notes: parsed.data.notes ?? '',
  });
  if (error) {
    return { error: cancelLogisticsTripErrorMessage(error), values: refillValues(entries) };
  }
  // The page reloads with the trip cancelled and its reason: that is the confirmation.
  revalidatePath(logisticsTripPath(tripId.data));
  revalidatePath(paths.logisticsTrips);
  return {};
}

const messageSchema = z.object({
  tripId: uuidField,
  body: z
    .string()
    .trim()
    .min(1, logisticsTripsCopy.chat.errors.empty)
    .max(4000, logisticsTripsCopy.chat.errors.tooLong),
});

/** logistics_post_trip_message: text only, while the trip has an open incident. */
export async function postTripMessageAction(
  _prev: FormState,
  formData: FormData,
): Promise<FormState> {
  const parsed = messageSchema.safeParse({
    tripId: formData.get('tripId'),
    body: formData.get('body'),
  });
  if (!parsed.success) {
    const body = parsed.error.issues.find((issue) => issue.path[0] === 'body');
    return { error: body?.message ?? logisticsTripsCopy.chat.errors.generic };
  }
  const supabase = await createClient();
  if (!supabase) return notConfigured;
  const { error } = await supabase.rpc('logistics_post_trip_message', {
    p_trip_id: parsed.data.tripId,
    p_body: parsed.data.body,
  });
  if (error)
    return { error: postTripMessageErrorMessage(error), values: { body: parsed.data.body } };
  revalidatePath(logisticsTripPath(parsed.data.tripId));
  return { message: logisticsTripsCopy.chat.sent };
}

/**
 * confirm_trip_coverage (N2): the policy that was on screen covers the trip.
 * Postgres refuses it if the client uploaded another one meanwhile.
 */
export async function confirmTripCoverageAction(
  _prev: FormState,
  formData: FormData,
): Promise<FormState> {
  const tripId = uuidField.safeParse(formData.get('tripId'));
  const documentId = uuidField.safeParse(formData.get('documentId'));
  if (!tripId.success || !documentId.success) {
    return { error: logisticsTripsCopy.errors.tripNotFound };
  }
  const supabase = await createClient();
  if (!supabase) return notConfigured;
  const { error } = await supabase.rpc('confirm_trip_coverage', {
    p_trip_id: tripId.data,
    p_document_id: documentId.data,
  });
  revalidatePath(logisticsTripPath(tripId.data));
  return error ? { error: confirmCoverageErrorMessage(error) } : {};
}
