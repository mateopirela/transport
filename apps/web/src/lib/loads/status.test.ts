import { brokeredCopy, loadStatusLabels } from '@transport/shared';
import { describe, expect, it } from 'vitest';

import { isQuoteFilter, LOAD_LIST_FILTERS, loadFilterLabel, parseStatusFilter } from './status';

describe('the filters of the loads list (B13, W3)', () => {
  it('puts the quote between the draft and the published load', () => {
    expect(LOAD_LIST_FILTERS.slice(0, 4)).toEqual(['draft', 'requested', 'quoted', 'published']);
    expect(new Set(LOAD_LIST_FILTERS).size).toBe(LOAD_LIST_FILTERS.length);
  });

  it('names each one as the list does', () => {
    expect(loadFilterLabel('quoted')).toBe(brokeredCopy.shipper.stage.quoted);
    expect(loadFilterLabel('published')).toBe(loadStatusLabels.published);
  });

  it('reads the filter of the URL', () => {
    expect(parseStatusFilter('requested')).toBe('requested');
    expect(parseStatusFilter('contracted')).toBe('contracted');
    expect(parseStatusFilter('searching')).toBeNull();
    expect(parseStatusFilter(undefined)).toBeNull();
    expect(isQuoteFilter('requested')).toBe(true);
    expect(isQuoteFilter('draft')).toBe(false);
  });
});
