import { BROKERED_QUOTE_STATUSES, brokeredAdminStage, LOAD_STATUSES } from '@transport/shared';
import { describe, expect, it } from 'vitest';

import { BROKERED_STAGES, brokeredStageStatuses, parseBrokeredStage } from './stages';

describe('the stages of the brokered loads as a filter (W3)', () => {
  it('puts each load in the stage its pill says, and in no other', () => {
    for (const load of LOAD_STATUSES) {
      for (const quote of BROKERED_QUOTE_STATUSES) {
        const matching = BROKERED_STAGES.filter((stage) => {
          const statuses = brokeredStageStatuses(stage);
          return statuses.load.includes(load) && statuses.quote.includes(quote);
        });
        expect(matching, `${load} / ${quote}`).toEqual([brokeredAdminStage(quote, load)]);
      }
    }
  });

  it('reads the stage of the URL', () => {
    expect(parseBrokeredStage('toQuote')).toBe('toQuote');
    expect(parseBrokeredStage(['closed', 'toQuote'])).toBe('closed');
    expect(parseBrokeredStage('otra')).toBeNull();
    expect(parseBrokeredStage(undefined)).toBeNull();
  });
});
