import { RATINGS_PAGE_SIZE, ratingsCopy } from '@transport/shared';
import { describe, expect, it, vi } from 'vitest';

import {
  loadCompanyRatingSummary,
  loadRatingQuestions,
  loadStaffRatings,
  ratingErrorMessage,
} from './ratings-api';
import type { Supabase } from './supabase';

const row = (n: number) => ({
  id: `r${n}`,
  trip_id: `t${n}`,
  coordinator_id: null,
  operator_id: 'pedro',
  stars: 4,
  comment: null,
  created_at: '2026-12-20T12:00:00Z',
});

function client(rows: unknown[], error: unknown = null) {
  const range = vi.fn((_from: number, _to: number) => Promise.resolve({ data: rows, error }));
  const query = {
    select: () => query,
    in: vi.fn(() => query),
    order: () => query,
    range,
  };
  const people = [
    {
      subject: 'operator',
      subject_id: 'pedro',
      subject_name: 'Pedro López',
      average: 4,
      ratings: 21,
    },
    {
      subject: 'coordinator',
      subject_id: 'andrea',
      subject_name: 'Andrea',
      average: null,
      ratings: 0,
    },
  ];
  const rpc = vi.fn(() => Promise.resolve({ data: people, error: null }));
  return { range, query, supabase: { rpc, from: () => query } as unknown as Supabase };
}

describe('loadStaffRatings', () => {
  it('reads one more than it shows, to offer the older ones', async () => {
    const rows = Array.from({ length: RATINGS_PAGE_SIZE + 1 }, (_, n) => row(n));
    const { range, query, supabase } = client(rows);
    const result = await loadStaffRatings(supabase);
    expect(range).toHaveBeenCalledWith(0, RATINGS_PAGE_SIZE);
    expect(query.in).toHaveBeenCalledWith('subject', ['coordinator', 'operator']);
    expect(result.latest).toHaveLength(RATINGS_PAGE_SIZE);
    expect(result.latest[0]).toMatchObject({ tripId: 't0', personId: 'pedro', stars: 4 });
    expect(result.more).toBe(true);
    expect(result.people.map((p) => p.summary)).toEqual([{ average: 4, count: 21 }, null]);
  });

  it('fails when the ratings cannot be read', async () => {
    const { supabase } = client([], { code: 'XX000' });
    await expect(loadStaffRatings(supabase)).rejects.toEqual({ code: 'XX000' });
  });
});

describe('loadCompanyRatingSummary', () => {
  it('reads the summary of the ratings the clients gave the company', async () => {
    const rpc = vi.fn(() =>
      Promise.resolve({
        data: {
          average: 4.5,
          count: 2,
          distribution: { '1': 0, '2': 0, '3': 0, '4': 1, '5': 1 },
          recent: [
            { stars: 5, comment: 'Muy puntuales', created_at: '2026-12-20T12:00:00Z' },
            { stars: 4, comment: null, created_at: '2026-12-19T12:00:00Z' },
          ],
        },
        error: null,
      }),
    );
    const result = await loadCompanyRatingSummary({ rpc } as unknown as Supabase);
    expect(rpc).toHaveBeenCalledWith('carrier_company_rating_summary');
    expect(result.average).toBe(4.5);
    expect(result.count).toBe(2);
    expect(result.comments).toHaveLength(2);
    expect(result.comments[0]).toMatchObject({ stars: 5, comment: 'Muy puntuales' });
  });

  it('returns an empty summary when the company has no ratings yet', async () => {
    const rpc = vi.fn(() =>
      Promise.resolve({
        data: { average: null, count: 0, distribution: {}, recent: [] },
        error: null,
      }),
    );
    const result = await loadCompanyRatingSummary({ rpc } as unknown as Supabase);
    expect(result.average).toBeNull();
    expect(result.count).toBe(0);
    expect(result.comments).toEqual([]);
  });

  it('fails when the summary cannot be read', async () => {
    const rpc = vi.fn(() => Promise.resolve({ data: null, error: { code: 'XX000' } }));
    await expect(loadCompanyRatingSummary({ rpc } as unknown as Supabase)).rejects.toEqual({
      code: 'XX000',
    });
  });
});

describe('loadRatingQuestions', () => {
  it('leaves the trip without the section when it cannot be read', async () => {
    const rpc = vi.fn(() => Promise.resolve({ data: null, error: { code: 'XX000' } }));
    expect(await loadRatingQuestions({ rpc } as unknown as Supabase, 't1')).toEqual([]);
  });
});

describe('ratingErrorMessage', () => {
  it('never shows the text of the server', () => {
    expect(ratingErrorMessage({ code: 'XX000', message: 'raw' })).toBe(ratingsCopy.errors.generic);
    expect(ratingErrorMessage({ code: '55000', details: 'rating_trip_not_finished' })).toBe(
      ratingsCopy.errors.notFinished,
    );
  });
});
