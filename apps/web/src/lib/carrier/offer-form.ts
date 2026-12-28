// Offer and counteroffer form of the carrier web (G10a) <-> offerFormSchema
// (packages/shared). Pure, so it is unit-tested; make_offer and counter_offer
// validate the amount, the conditions and the unit again.
import { offerFormSchema, parsePesosToCents, type OfferFormValues } from '@transport/shared';

import { invalidForm, type FormState } from '../forms';

/**
 * Parses the offer fields: `amount` in pesos as typed, optional `conditions`
 * and optional `vehicleId` (an empty select counts as missing). The business
 * unit is never asked (D19-E2): make_offer takes the truck's. Errors are
 * keyed by the form's field names.
 */
export function parseCarrierOfferForm(
  entries: Record<string, string>,
): { success: true; data: OfferFormValues } | { success: false; state: FormState } {
  // An amount that does not parse is NaN, so the schema reports "monto no válido".
  const amountCents = entries.amount
    ? (parsePesosToCents(entries.amount) ?? Number.NaN)
    : undefined;
  const parsed = offerFormSchema.safeParse({
    amountCents,
    conditions: entries.conditions,
    vehicleId: entries.vehicleId || undefined,
  });
  if (parsed.success) return { success: true, data: parsed.data };
  const state: FormState = invalidForm(parsed.error, entries);
  state.fieldErrors ??= {};
  // The input is called `amount`, the schema field `amountCents`.
  const amountError = state.fieldErrors.amountCents;
  if (amountError) {
    delete state.fieldErrors.amountCents;
    state.fieldErrors.amount = amountError;
  }
  return { success: false, state };
}
