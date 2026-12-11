import { describe, expect, it } from 'vitest';

import { satListsCopy } from './copy/identity';
import { satListingNotices, type SatListingRow } from './sat-lists';

const row = (list: string, extra: Partial<SatListingRow> = {}): SatListingRow => ({
  list,
  listed: false,
  status: null,
  published_on: null,
  list_date: '2025-12-31',
  imported_at: '2026-12-10T09:20:05+00:00',
  ...extra,
});

describe('satListingNotices', () => {
  it('warns of a company on the 69-B list, with its situation and dates', () => {
    const [notice] = satListingNotices([
      row('69b', { listed: true, status: 'definitive', published_on: '2025-05-05' }),
    ]);
    expect(notice).toEqual({
      list: '69b',
      tone: 'alert',
      title: 'RFC en lista 69-B del SAT',
      detail: satListsCopy.status.definitive,
      publishedOn: '2025-05-05',
      listDate: '2025-12-31',
    });
  });

  it('does not alarm about a company the SAT or a court cleared', () => {
    for (const status of ['cleared', 'favorable_ruling']) {
      expect(satListingNotices([row('69b', { listed: true, status })])[0]?.tone).toBe('info');
    }
  });

  it('a situation it does not know is to be checked', () => {
    const [notice] = satListingNotices([row('69b', { listed: true, status: 'nueva' })]);
    expect(notice?.tone).toBe('alert');
    expect(notice?.detail).toBe(satListsCopy.status.other);
  });

  it('tells a company that is not listed from a list that was never loaded', () => {
    const notices = satListingNotices([
      row('not_located', { list_date: null, imported_at: null }),
      row('69b', { list_date: null }),
      row('otra', { listed: true }),
    ]);
    expect(notices.map(({ list, tone, listDate }) => [list, tone, listDate])).toEqual([
      ['69b', 'clear', '2026-12-10'],
      ['not_located', 'unknown', null],
    ]);
  });
});
