import { afterEach, describe, expect, it, vi } from 'vitest';

import { mergeWhenGreen } from './merge';

const repo = { owner: 'acme', name: 'app' };
const SHA = 'abc123';

type Route = (init?: RequestInit) => { status: number; body: unknown };

function mockGithub(routes: Record<string, Route | Route[]>) {
  const calls: { path: string; init?: RequestInit }[] = [];
  const counters: Record<string, number> = {};
  vi.stubGlobal(
    'fetch',
    vi.fn((url: string, init?: RequestInit) => {
      const [path = ''] = url.replace('https://api.github.com', '').split('?');
      const key = `${init?.method ?? 'GET'} ${path}`;
      calls.push({ path: key, init });
      const entry = routes[key];
      if (!entry) throw new Error(`unexpected request ${key}`);
      const index = counters[key] ?? 0;
      counters[key] = index + 1;
      const route = Array.isArray(entry) ? entry[Math.min(index, entry.length - 1)] : entry;
      if (!route) throw new Error(`no response for ${key}`);
      const { status, body } = route(init);
      return Promise.resolve(new Response(JSON.stringify(body), { status }));
    }),
  );
  return calls;
}

const openPr = () => ({ status: 200, body: { state: 'open', merged: false, head: { sha: SHA } } });
const runs =
  (...items: [string, string | null][]) =>
  () => ({
    status: 200,
    body: { check_runs: items.map(([status, conclusion]) => ({ status, conclusion })) },
  });
const statuses =
  (state: string, total = 1) =>
  () => ({
    status: 200,
    body: { state, total_count: total },
  });

const PR = 'GET /repos/acme/app/pulls/7';
const RUNS = `GET /repos/acme/app/commits/${SHA}/check-runs`;
const STATUS = `GET /repos/acme/app/commits/${SHA}/status`;
const MERGE = 'PUT /repos/acme/app/pulls/7/merge';

function fakeClock() {
  let t = 0;
  return { now: () => t, sleep: (ms: number) => ((t += ms), Promise.resolve()) };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('mergeWhenGreen', () => {
  it('squash-merges the head commit when every check passed', async () => {
    const calls = mockGithub({
      [PR]: openPr,
      [RUNS]: runs(['completed', 'success'], ['completed', 'skipped']),
      [STATUS]: statuses('success'),
      [MERGE]: () => ({ status: 200, body: { merged: true } }),
    });
    await expect(mergeWhenGreen(repo, 7, 't', { maxWaitMs: 60_000 })).resolves.toBeNull();
    const merge = calls.find((c) => c.path === MERGE);
    expect(JSON.parse(String(merge?.init?.body))).toEqual({ merge_method: 'squash', sha: SHA });
  });

  it('does not merge when a check failed', async () => {
    const calls = mockGithub({
      [PR]: openPr,
      [RUNS]: runs(['completed', 'success'], ['completed', 'failure']),
      [STATUS]: statuses('success'),
    });
    await expect(mergeWhenGreen(repo, 7, 't', { maxWaitMs: 60_000 })).resolves.toMatch(/CI failed/);
    expect(calls.some((c) => c.path === MERGE)).toBe(false);
  });

  it('does not merge when a commit status failed', async () => {
    mockGithub({ [PR]: openPr, [RUNS]: runs(), [STATUS]: statuses('failure') });
    await expect(mergeWhenGreen(repo, 7, 't', { maxWaitMs: 60_000 })).resolves.toMatch(/CI failed/);
  });

  it('waits while checks run and gives up at the deadline', async () => {
    const clock = fakeClock();
    const calls = mockGithub({
      [PR]: openPr,
      [RUNS]: runs(['in_progress', null]),
      [STATUS]: statuses('pending', 0),
    });
    await expect(
      mergeWhenGreen(repo, 7, 't', { maxWaitMs: 90_000, pollMs: 30_000, ...clock }),
    ).resolves.toMatch(/did not finish within 2 min/);
    expect(calls.filter((c) => c.path === PR)).toHaveLength(4);
    expect(calls.some((c) => c.path === MERGE)).toBe(false);
  });

  it('merges once pending checks pass', async () => {
    const clock = fakeClock();
    mockGithub({
      [PR]: openPr,
      [RUNS]: [runs(['queued', null]), runs(['completed', 'success'])],
      [STATUS]: statuses('pending', 0),
      [MERGE]: () => ({ status: 200, body: { merged: true } }),
    });
    await expect(
      mergeWhenGreen(repo, 7, 't', { maxWaitMs: 600_000, pollMs: 30_000, ...clock }),
    ).resolves.toBeNull();
  });

  it('does not merge when the token cannot read checks', async () => {
    const calls = mockGithub({
      [PR]: openPr,
      [RUNS]: () => ({ status: 403, body: { message: 'Resource not accessible' } }),
    });
    await expect(mergeWhenGreen(repo, 7, 't', { maxWaitMs: 60_000 })).resolves.toMatch(
      /Checks: Read-only/,
    );
    expect(calls.some((c) => c.path === MERGE)).toBe(false);
  });

  it('treats an already merged PR as done', async () => {
    const calls = mockGithub({
      [PR]: () => ({ status: 200, body: { state: 'closed', merged: true, head: { sha: SHA } } }),
    });
    await expect(mergeWhenGreen(repo, 7, 't', { maxWaitMs: 60_000 })).resolves.toBeNull();
    expect(calls).toHaveLength(1);
  });

  it('does not merge a closed PR', async () => {
    mockGithub({
      [PR]: () => ({ status: 200, body: { state: 'closed', merged: false, head: { sha: SHA } } }),
    });
    await expect(mergeWhenGreen(repo, 7, 't', { maxWaitMs: 60_000 })).resolves.toMatch(/is closed/);
  });

  it('reports GitHub refusing the merge', async () => {
    mockGithub({
      [PR]: openPr,
      [RUNS]: runs(['completed', 'success']),
      [STATUS]: statuses('success'),
      [MERGE]: () => ({ status: 409, body: { message: 'Head branch was modified' } }),
    });
    await expect(mergeWhenGreen(repo, 7, 't', { maxWaitMs: 60_000 })).resolves.toMatch(
      /Head branch was modified/,
    );
  });
});
