import {
  freightCopy,
  isValidSpeiReference,
  normalizeSpeiReference,
  parsePesosToCents,
  uuidField,
  type FreightPaymentDirection,
} from '@transport/shared';

const e = freightCopy.admin.errors;
const DATE = /^\d{4}-\d{2}-\d{2}$/u;

/** The arguments of admin_record_freight_payment and logistics_record_freight_payment. */
export interface FreightPaymentArgs {
  p_trip_id: string;
  p_direction: FreightPaymentDirection;
  p_amount_cents: number;
  p_paid_on: string;
  p_spei_reference: string;
  p_note?: string;
}

/**
 * Reads the form of a SPEI payment, the admin's or Logística's (M1b): what the
 * function receives, or the first thing that is missing, in Spanish. Postgres
 * applies the rule again in full.
 */
export function readFreightPaymentForm(
  formData: FormData,
): { args: FreightPaymentArgs; error?: undefined } | { args?: undefined; error: string } {
  const tripId = uuidField.safeParse(formData.get('tripId'));
  const direction = formData.get('direction');
  const amountCents = parsePesosToCents(String(formData.get('amount') ?? ''));
  const paidOn = String(formData.get('paidOn') ?? '');
  const reference = normalizeSpeiReference(String(formData.get('speiReference') ?? ''));
  const note = String(formData.get('note') ?? '').trim();
  if (!tripId.success || (direction !== 'client_to_fulmis' && direction !== 'fulmis_to_carrier')) {
    return { error: e.invalid };
  }
  if (!amountCents) return { error: e.amount };
  if (!DATE.test(paidOn)) return { error: e.date };
  if (!isValidSpeiReference(reference)) return { error: e.reference };
  if (note.length > 500) return { error: e.note };
  return {
    args: {
      p_trip_id: tripId.data,
      p_direction: direction,
      p_amount_cents: amountCents,
      p_paid_on: paidOn,
      p_spei_reference: reference,
      ...(note ? { p_note: note } : {}),
    },
  };
}
