import { logisticsOwnerCopy } from '@transport/shared';
import { describe, expect, it } from 'vitest';

import { assignResponsibleErrorMessage } from './responsible-errors';

const e = logisticsOwnerCopy.responsible.errors;

describe('assignResponsibleErrorMessage', () => {
  it('maps the codes of the RPC to their Spanish message', () => {
    expect(assignResponsibleErrorMessage({ code: '42501' })).toBe(e.notAllowed);
    expect(assignResponsibleErrorMessage({ code: 'P0002' })).toBe(e.loadNotFound);
    expect(assignResponsibleErrorMessage({ code: '22023' })).toBe(e.notOnTeam);
  });
  it('never shows database text', () => {
    expect(assignResponsibleErrorMessage({ code: 'XX000', message: 'select * from secrets' })).toBe(
      e.generic,
    );
    expect(assignResponsibleErrorMessage(null)).toBe(e.generic);
  });
});
