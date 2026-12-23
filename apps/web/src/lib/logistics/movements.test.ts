import { describe, expect, it, vi } from 'vitest';

import { pageOrFirst } from './movements';

vi.mock('server-only', () => ({}));

describe('pageOrFirst', () => {
  const list = (rows: number) => async (page: number) => {
    const all = Array.from({ length: rows }, (_, i) => i);
    const slice = all.slice((page - 1) * 2, page * 2);
    return { rows: slice, total: slice.length > 0 ? rows : 0 };
  };

  it('keeps a page that has rows', async () => {
    expect(await pageOrFirst(2, list(3))).toEqual({ rows: [2], total: 3, page: 2 });
  });

  it('goes back to the first when the page is gone', async () => {
    expect(await pageOrFirst(5, list(3))).toEqual({ rows: [0, 1], total: 3, page: 1 });
  });

  it('says it is empty only when the first page is', async () => {
    expect(await pageOrFirst(4, list(0))).toEqual({ rows: [], total: 0, page: 1 });
  });
});
