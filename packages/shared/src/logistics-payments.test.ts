import { describe, expect, it } from 'vitest';

import { logisticsPaymentsCopy } from './copy/logistics-payments';
import {
  canApproveRequest,
  exposureUsage,
  groupPaymentInbox,
  isOverLimitError,
  logisticsPaymentErrorText,
  paymentBlockerText,
  pendingRequestCount,
  toPaymentInboxRow,
  type PaymentInboxRow,
} from './logistics-payments';

const c = logisticsPaymentsCopy;

const raw = {
  kind: 'quick_pay_request',
  ledger_id: 'l1',
  trip_id: 't1',
  carrier_name: 'Transportes Regios',
  amount_cents: '945750',
  fee_cents: 24250,
  due_on: '2026-12-30',
  requested_at: '2026-12-21T10:00:00Z',
  approved_at: null,
  carrier_invoice_blocker: null,
};

const row = (overrides: Partial<PaymentInboxRow> = {}): PaymentInboxRow => ({
  ...toPaymentInboxRow(raw),
  ...overrides,
});

describe('toPaymentInboxRow', () => {
  it('reads the amounts as numbers and keeps the dates', () => {
    expect(toPaymentInboxRow(raw)).toEqual({
      kind: 'quick_pay_request',
      ledgerId: 'l1',
      tripId: 't1',
      carrierName: 'Transportes Regios',
      amountCents: 945750,
      feeCents: 24250,
      dueOn: '2026-12-30',
      requestedAt: '2026-12-21T10:00:00Z',
      approvedAt: null,
      invoiceBlocker: null,
    });
  });

  it('reads a scheduled payment, and an unknown kind as a request that needs a person', () => {
    expect(toPaymentInboxRow({ ...raw, kind: 'scheduled' }).kind).toBe('scheduled');
    expect(toPaymentInboxRow({ ...raw, kind: 'something_new' }).kind).toBe('quick_pay_request');
  });

  it('keeps a request with a blocker we do not know blocked', () => {
    expect(
      toPaymentInboxRow({ ...raw, carrier_invoice_blocker: 'invoice_missing' }).invoiceBlocker,
    ).toBe('invoice_missing');
    expect(
      toPaymentInboxRow({ ...raw, carrier_invoice_blocker: 'new_reason' }).invoiceBlocker,
    ).toBe('invoice_unvalidated');
  });
});

describe('the groups of the inbox', () => {
  const rows = [
    row({ ledgerId: 'a' }),
    row({ ledgerId: 'b', kind: 'scheduled', approvedAt: '2026-12-20T10:00:00Z' }),
    row({ ledgerId: 'c' }),
  ];

  it('splits requests from authorized payments and keeps the order', () => {
    const groups = groupPaymentInbox(rows);
    expect(groups.requests.map((r) => r.ledgerId)).toEqual(['a', 'c']);
    expect(groups.scheduled.map((r) => r.ledgerId)).toEqual(['b']);
  });

  it('counts only the requests waiting', () => {
    expect(pendingRequestCount(rows)).toBe(2);
    expect(pendingRequestCount([])).toBe(0);
    expect(groupPaymentInbox([])).toEqual({ requests: [], scheduled: [] });
  });
});

describe('what a request allows', () => {
  it('approves a request with its CFDI validated', () => {
    expect(canApproveRequest(row())).toBe(true);
    expect(paymentBlockerText(row())).toBeNull();
  });

  it('does not approve a blocked request and says why in words', () => {
    for (const blocker of [
      'invoice_missing',
      'fulmis_rfc_missing',
      'invoice_unvalidated',
    ] as const) {
      const blocked = row({ invoiceBlocker: blocker });
      expect(canApproveRequest(blocked)).toBe(false);
      expect(paymentBlockerText(blocked)).toBe(c.blockers[blocker]);
    }
  });

  it('never approves what is already scheduled', () => {
    expect(canApproveRequest(row({ kind: 'scheduled' }))).toBe(false);
  });
});

describe('exposureUsage', () => {
  it('has no percentage without a limit', () => {
    expect(exposureUsage(500_000, null)).toEqual({ percent: null, over: false });
  });

  it('is the percent of the limit, and over only above it', () => {
    expect(exposureUsage(250_000, 1_000_000)).toEqual({ percent: 25, over: false });
    expect(exposureUsage(1_000_000, 1_000_000)).toEqual({ percent: 100, over: false });
    expect(exposureUsage(1_200_000, 1_000_000)).toEqual({ percent: 120, over: true });
  });
});

describe('logisticsPaymentErrorText', () => {
  it('says only the principal authorizes payments', () => {
    expect(logisticsPaymentErrorText({ code: '42501' })).toBe(c.errors.notAllowed);
  });

  it('asks for the confirmation over the limit', () => {
    const error = { code: '55000', details: 'over_limit' };
    expect(logisticsPaymentErrorText(error)).toBe(c.approve.overLimit);
    expect(isOverLimitError(error)).toBe(true);
    expect(isOverLimitError({ code: '55000', details: 'not_requested' })).toBe(false);
    expect(isOverLimitError({ code: '42501', details: 'over_limit' })).toBe(false);
  });

  it('says a request was already decided', () => {
    expect(logisticsPaymentErrorText({ code: '55000', details: 'not_requested' })).toBe(
      c.errors.notRequested,
    );
    expect(logisticsPaymentErrorText({ code: 'P0002' })).toBe(c.errors.notRequested);
  });

  it('says the CFDI that keeps the approval back', () => {
    expect(logisticsPaymentErrorText({ code: '55000', details: 'invoice_missing' })).toBe(
      c.blockers.invoice_missing,
    );
    expect(logisticsPaymentErrorText({ code: '55000', details: 'invoice_unvalidated' })).toBe(
      c.blockers.invoice_unvalidated,
    );
  });

  it('asks for the reason of a rejection', () => {
    expect(logisticsPaymentErrorText({ code: '22023' })).toBe(c.errors.reason);
  });

  it('never shows database text', () => {
    expect(
      logisticsPaymentErrorText({ code: '55000', details: 'weird', message: 'boom: secret' }),
    ).toBe(c.errors.generic);
    expect(logisticsPaymentErrorText({ code: 'XX000', message: 'boom' })).toBe(c.errors.generic);
  });
});
