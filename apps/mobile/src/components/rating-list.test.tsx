import { ratingsCopy } from '@transport/shared';
import { act, type ReactElement } from 'react';
import { create, type ReactTestInstance, type ReactTestRenderer } from 'react-test-renderer';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

import type { CompanyRatings } from '../lib/ratings-api';
import { CompanyRatingSection } from './rating-list';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// react-test-renderer warns that it is deprecated on every render; nothing else is silenced.
const consoleError = console.error;
beforeAll(() => {
  vi.spyOn(console, 'error').mockImplementation((...args: unknown[]) => {
    if (String(args[0]).includes('react-test-renderer is deprecated')) return;
    consoleError(...args);
  });
});
afterAll(() => vi.restoreAllMocks());

let renderer: ReactTestRenderer | undefined;

async function render(element: ReactElement): Promise<ReactTestInstance> {
  const made = await act(async () => create(element));
  renderer = made;
  return made.root;
}

afterEach(() => {
  act(() => renderer?.unmount());
  renderer = undefined;
});

const c = ratingsCopy.company;
const reads = (root: ReactTestInstance, text: string) =>
  root.findAll((n) => String(n.type) === 'Text' && n.children.includes(text)).length > 0;

const rating: CompanyRatings = {
  summary: { average: 3.5, count: 3 },
  shared: 2,
  notShown: 1,
  latest: [
    { month: '2026-12-01', stars: 5, comment: 'Muy puntuales' },
    { month: '2026-11-01', stars: 2, comment: null },
  ],
  more: false,
};

describe('CompanyRatingSection', () => {
  it('shows the average, what the clients said by month, and how many are not shown', async () => {
    const root = await render(<CompanyRatingSection rating={rating} onOlder={vi.fn()} />);
    expect(reads(root, c.title)).toBe(true);
    expect(reads(root, ratingsCopy.summaryLabel(3.5, 3))).toBe(true);
    expect(reads(root, 'Muy puntuales')).toBe(true);
    expect(reads(root, 'diciembre de 2026')).toBe(true);
    expect(reads(root, ratingsCopy.staff.noComment)).toBe(true);
    expect(reads(root, `${c.description} ${c.notShown(1)}`)).toBe(true);
  });

  it('says that nobody rated the company yet', async () => {
    const root = await render(
      <CompanyRatingSection
        rating={{ summary: null, shared: 0, notShown: 0, latest: [], more: false }}
        onOlder={vi.fn()}
      />,
    );
    expect(reads(root, c.empty)).toBe(true);
    expect(reads(root, c.description)).toBe(true);
  });

  it('with only ratings from before, explains why there is nothing to read', async () => {
    const root = await render(
      <CompanyRatingSection
        rating={{ ...rating, shared: 0, notShown: 3, latest: [] }}
        onOlder={vi.fn()}
      />,
    );
    expect(reads(root, c.noneShared)).toBe(true);
    expect(reads(root, `${c.description} ${c.notShown(3)}`)).toBe(true);
  });
});
