import { describe, expect, it } from 'vitest';

import { freightCopy } from './copy/freight';
import { logisticsFinanceCopy } from './copy/logistics-finance';
import {
  logisticsRecordPaymentErrorText,
  MOVEMENTS_PAGE_SIZE,
  movementsPageCount,
} from './logistics-movements';

describe('pages of Cobros y pagos', () => {
  it('counts the pages', () => {
    expect(movementsPageCount(0)).toBe(1);
    expect(movementsPageCount(MOVEMENTS_PAGE_SIZE)).toBe(1);
    expect(movementsPageCount(MOVEMENTS_PAGE_SIZE + 1)).toBe(2);
  });
});

describe('errors of recording a payment from Logística', () => {
  it('says who may in its own words, and the rule in the same ones as the admin', () => {
    expect(logisticsRecordPaymentErrorText({ code: '42501' })).toBe(
      logisticsFinanceCopy.movements.notAllowed,
    );
    expect(
      logisticsRecordPaymentErrorText({
        code: '55000',
        message: 'the client has not paid this trip yet',
      }),
    ).toBe(freightCopy.admin.errors.clientUnpaid);
    expect(logisticsRecordPaymentErrorText({ code: '23505' })).toBe(
      freightCopy.admin.errors.duplicateReference,
    );
  });
});
