import { freightCopy } from '@transport/shared';
import { describe, expect, it } from 'vitest';

import { readFreightPaymentForm } from './payment-form';

const e = freightCopy.admin.errors;
const good = {
  tripId: '5eed0008-0000-4000-8000-000000000001',
  direction: 'client_to_fulmis',
  amount: '1,250.50',
  paidOn: '2026-12-22',
  speiReference: 'mban 0100 abc',
  note: '  ',
};
const read = (changes: Partial<Record<keyof typeof good, string>> = {}) => {
  const data = new FormData();
  for (const [key, value] of Object.entries({ ...good, ...changes })) data.set(key, value);
  return readFreightPaymentForm(data);
};

describe('readFreightPaymentForm', () => {
  it('gives the arguments in cents with the reference normalized and no empty note', () => {
    expect(read()).toEqual({
      args: {
        p_trip_id: good.tripId,
        p_direction: 'client_to_fulmis',
        p_amount_cents: 125_050,
        p_paid_on: '2026-12-22',
        p_spei_reference: 'MBAN0100ABC',
      },
    });
    expect(read({ note: ' Parcial ' }).args?.p_note).toBe('Parcial');
  });

  it.each([
    [{ tripId: 'x' }, e.invalid],
    [{ direction: 'other' }, e.invalid],
    [{ amount: '0' }, e.amount],
    [{ amount: '-5' }, e.amount],
    [{ amount: 'mil' }, e.amount],
    [{ paidOn: '22/12/2026' }, e.date],
    [{ speiReference: '' }, e.reference],
    [{ speiReference: 'A'.repeat(31) }, e.reference],
    [{ note: 'x'.repeat(501) }, e.note],
  ])('refuses %j', (changes, error) => {
    expect(read(changes)).toEqual({ error });
  });
});
