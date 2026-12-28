'use server';

import { authErrors, rateTripSchema, ratingErrorText } from '@transport/shared';
import { revalidatePath } from 'next/cache';

import { formEntries, invalidForm, refillValues, type FormState } from '../forms';
import { carrierTripPath, paths, tripPath } from '../routing';
import { createClient } from '../supabase/server';

/**
 * rate_trip (N7): the client rates the carrier; the Gerente, the coordinator;
 * the coordinator, the operator. Postgres checks that the caller took part,
 * that the trip was delivered and that it was not rated before.
 */
export async function rateTripAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const entries = formEntries(formData);
  const parsed = rateTripSchema.safeParse(entries);
  if (!parsed.success) return invalidForm(parsed.error, entries);
  const supabase = await createClient();
  if (!supabase) return { error: authErrors.notConfigured, values: refillValues(entries) };
  const v = parsed.data;
  const { error } = await supabase.rpc('rate_trip', {
    p_trip_id: v.tripId,
    p_subject: v.subject,
    p_subject_id: v.subjectId,
    p_stars: v.stars,
    p_comment: v.comment,
    p_shared_with_carrier: v.sharedWithCarrier,
  });
  if (error) return { error: ratingErrorText(error), values: refillValues(entries) };
  // The form gives way to what was sent.
  if (v.subject === 'carrier') {
    revalidatePath(tripPath(v.tripId));
  } else {
    revalidatePath(carrierTripPath(v.tripId));
    revalidatePath(paths.carrierRatings);
  }
  return {};
}
