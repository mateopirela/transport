import { brokeredCopy, loadsCopy, logisticsMarginCopy } from '@transport/shared';
import { describe, expect, it } from 'vitest';

import { loadErrorMessage, needsNewQuote } from '../loads/errors';
import { brokeredAdminErrorMessage } from './errors';

const e = brokeredCopy.errors;

describe('brokeredAdminErrorMessage', () => {
  it('explains the price rules of a brokered load', () => {
    expect(
      brokeredAdminErrorMessage({
        code: '22023',
        message: 'invalid quote: the carrier price cannot be over the client price',
      }),
    ).toBe(e.carrierOverClient);
    expect(
      brokeredAdminErrorMessage({
        code: '22023',
        message: 'the carrier price cannot be over the client price',
      }),
    ).toBe(e.overClientPrice);
    expect(
      brokeredAdminErrorMessage({
        code: '55000',
        message: 'the client already approved its price',
      }),
    ).toBe(e.clientApproved);
    expect(
      brokeredAdminErrorMessage({
        code: '55000',
        message: 'cannot quote a load in status contracted',
      }),
    ).toBe(e.notQuotable);
    expect(
      brokeredAdminErrorMessage({ code: '55000', message: 'pickup window already ended' }),
    ).toBe(loadsCopy.errors.pickupEnded);
  });

  it('never shows database text', () => {
    expect(brokeredAdminErrorMessage({ code: 'XX000', message: 'boom' })).toBe(e.generic);
    expect(brokeredAdminErrorMessage(null)).toBe(e.generic);
    expect(
      brokeredAdminErrorMessage({
        code: '55000',
        message: 'offer is no longer pending (status x)',
      }),
    ).toBe(loadsCopy.errors.invalidStatus);
  });
});

describe('loadErrorMessage for brokered loads', () => {
  it('sends the client to Logística: direct publishing is closed (N-D4)', () => {
    expect(
      loadErrorMessage({
        code: '55000',
        message: 'direct publishing is closed',
        details: 'direct_publishing_closed',
      }),
    ).toBe(e.directPublishingClosed);
    expect(
      loadErrorMessage({ code: '55000', message: 'the load was already sent to the platform' }),
    ).toBe(e.alreadySent);
  });

  it('tells the client its quote changed or cannot be approved', () => {
    expect(loadErrorMessage({ code: '55000', message: 'the quote changed' })).toBe(e.quoteChanged);
    expect(loadErrorMessage({ code: '55000', message: 'there is no quote to approve' })).toBe(
      e.noQuote,
    );
  });

  it('tells each side the load changed under it (N10)', () => {
    const stale = { code: '55000', message: 'the load changed since it was read' };
    expect(loadErrorMessage(stale)).toBe(e.loadChanged);
    expect(brokeredAdminErrorMessage(stale)).toBe(e.loadChanged);
  });

  it('asks before a change that needs another price (N10)', () => {
    expect(needsNewQuote({ code: '55000', message: 'the change needs a new quote' })).toBe(true);
    expect(needsNewQuote({ code: '55000', message: 'the load changed since it was read' })).toBe(
      false,
    );
    expect(needsNewQuote({ code: 'P0001', message: 'the change needs a new quote' })).toBe(false);
    expect(needsNewQuote(null)).toBe(false);
  });
});

describe('brokeredAdminErrorMessage, minimum margin (L5)', () => {
  it('explains what an employee cannot do under their minimum', () => {
    expect(
      brokeredAdminErrorMessage({
        code: '55000',
        message: 'the counteroffer leaves the margin under the minimum',
      }),
    ).toBe(logisticsMarginCopy.errors.belowMinimum);
    expect(
      brokeredAdminErrorMessage({
        code: '55000',
        message: 'the principal did not approve this margin',
      }),
    ).toBe(logisticsMarginCopy.errors.notApproved);
    expect(
      brokeredAdminErrorMessage({ code: '42501', message: 'not allowed to answer offers' }),
    ).toBe(logisticsMarginCopy.errors.notAllowed);
  });
});
