import { RATINGS_PAGE_SIZE, ratingsCopy } from '@transport/shared';
import { describe, expect, it, vi } from 'vitest';

import {
  loadCompanyRatings,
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

describe('loadCompanyRatings', () => {
  const rows = [
    { month: '2026-12-01', stars: 5, comment: 'Muy puntuales' },
    { month: '2026-11-01', stars: 2, comment: null },
  ];
  const answer = (shared: number, listError: unknown = null) => {
    const rpc = vi.fn((name: string, _args?: unknown) =>
      Promise.resolve(
        name === 'company_rating_summary'
          ? { data: [{ average: 3.5, ratings: shared + 1, shared }], error: null }
          : { data: listError ? null : rows, error: listError },
      ),
    );
    return { rpc, supabase: { rpc } as unknown as Supabase };
  };

  it('reads the average and every page asked for, and knows if there are older ones', async () => {
    const { rpc, supabase } = answer(5);
    const result = await loadCompanyRatings(supabase, 2);
    for (const p_offset of [0, RATINGS_PAGE_SIZE]) {
      expect(rpc).toHaveBeenCalledWith('company_ratings', { p_limit: RATINGS_PAGE_SIZE, p_offset });
    }
    expect(result).toEqual({
      summary: { average: 3.5, count: 6 },
      shared: 5,
      notShown: 1,
      latest: [...rows, ...rows],
      more: true,
    });
    expect((await loadCompanyRatings(answer(2).supabase)).more).toBe(false);
  });

  it('fails when the comments cannot be read', async () => {
    const { supabase } = answer(2, { code: '42501' });
    await expect(loadCompanyRatings(supabase)).rejects.toEqual({ code: '42501' });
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
