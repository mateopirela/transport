import { logisticsMarginCopy } from '@transport/shared';
import { describe, expect, it } from 'vitest';

import { decideMarginErrorMessage, setMinMarginErrorMessage } from './margin-errors';

const e = logisticsMarginCopy.errors;

describe('decideMarginErrorMessage', () => {
  it('says what happened to the request, never the database text', () => {
    expect(
      decideMarginErrorMessage({ code: '42501', message: 'only the principal of Logística' }),
    ).toBe(e.notAllowed);
    expect(decideMarginErrorMessage({ code: '42501', message: 'offer not found' })).toBe(e.gone);
    expect(decideMarginErrorMessage({ code: 'P0002', message: 'request not found' })).toBe(
      e.notFound,
    );
    expect(decideMarginErrorMessage({ code: '55000', message: 'request already answered' })).toBe(
      e.answered,
    );
    expect(
      decideMarginErrorMessage({
        code: '55000',
        message: 'offer is no longer pending (status rejected)',
      }),
    ).toBe(e.gone);
    expect(decideMarginErrorMessage({ code: '22023', message: 'note is too long' })).toBe(
      logisticsMarginCopy.decide.noteTooLong,
    );
    expect(decideMarginErrorMessage({ code: 'XX000', message: 'boom' })).toBe(e.generic);
    expect(decideMarginErrorMessage(null)).toBe(e.generic);
  });
});

describe('setMinMarginErrorMessage', () => {
  it('maps the known codes', () => {
    const p = logisticsMarginCopy.policy.errors;
    expect(setMinMarginErrorMessage({ code: '42501' })).toBe(p.notAllowed);
    expect(setMinMarginErrorMessage({ code: '22023' })).toBe(p.invalid);
    expect(setMinMarginErrorMessage({ code: '57014' })).toBe(p.generic);
  });
});
