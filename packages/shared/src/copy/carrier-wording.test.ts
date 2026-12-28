import { describe, expect, it } from 'vitest';

import { carrierLoadsCopy } from './carrier-loads';
import { carrierWebCopy } from './carrier-web';
import { freightCopy } from './freight';
import { freightInvoicesCopy } from './freight-invoices';
import { quickPayCopy } from './quick-pay';

/** Every text of a copy tree; its functions are called with sample words. */
function textsOf(value: unknown): string[] {
  if (typeof value === 'string') return [value];
  if (typeof value === 'function') {
    return textsOf((value as (...args: string[]) => unknown)('$1', '$2', '$3'));
  }
  if (value && typeof value === 'object') return Object.values(value).flatMap(textsOf);
  return [];
}

describe('the money the carrier reads (D34-E2)', () => {
  it('is a "Subtotal", never a "Neto"', () => {
    const texts = [
      freightCopy.collections,
      freightInvoicesCopy.fulmis,
      freightInvoicesCopy.carrier,
      quickPayCopy.carrier,
      quickPayCopy.errors,
    ].flatMap(textsOf);
    expect(texts.length).toBeGreaterThan(40);
    expect(texts.filter((text) => /\bnetos?\b/iu.test(text))).toEqual([]);
    expect(freightCopy.collections.net).toBe('Subtotal');
    expect(carrierWebCopy.dashboard.kpis.receivableHint(null)).toBe('Subtotal de tus viajes');
  });

  it('is the Total of the CFDI, which is what freight_invoice_failures compares', () => {
    for (const text of [freightInvoicesCopy.fulmis.help, freightInvoicesCopy.carrier.rules]) {
      expect(text).toMatch(/Total del CFDI.*igual al subtotal del viaje/u);
      // Adding IVA on top would make a Total that the check refuses.
      expect(text).not.toMatch(/\bIVA\b/u);
    }
  });
});

describe('the state of a negotiation', () => {
  it('names no client: Logística answers the offers (N-D4)', () => {
    const texts = [
      ...Object.values(carrierLoadsCopy.negotiation.states),
      ...Object.values(carrierWebCopy.negotiations.stateLabels),
    ];
    expect(texts.filter((text) => /cliente/iu.test(text))).toEqual([]);
  });
});
