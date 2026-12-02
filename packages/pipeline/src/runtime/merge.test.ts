import { afterEach, describe, expect, it, vi } from 'vitest';

import { mergeWhenGreen } from './merge';

const repo = { owner: 'acme', name: 'app' };
const SHA = 'abc123';

interface Reply {
  status: number;
  body: unknown;
}
type Route = (url: string, init?: RequestInit) => Reply | Error;

function mockGithub(routes: Record<string, Route | Route[]>) {
  const calls: { key: string; url: string; init?: RequestInit }[] = [];
  const counters: Record<string, number> = {};
  vi.stubGlobal(
    'fetch',
    vi.fn((url: string, init?: RequestInit) => {
      const [path = ''] = url.replace('https://api.github.com', '').split('?');
      const key = `${init?.method ?? 'GET'} ${path}`;
      calls.push({ key, url, init });
      const entry = routes[key];
      if (!entry) throw new Error(`unexpected request ${key}`);
      const index = counters[key] ?? 0;
      counters[key] = index + 1;
      const route = Array.isArray(entry) ? entry[Math.min(index, entry.length - 1)] : entry;
      if (!route) throw new Error(`no response for ${key}`);
      const reply = route(url, init);
      if (reply instanceof Error) return Promise.reject(reply);
      return Promise.resolve(new Response(JSON.stringify(reply.body), { status: reply.status }));
    }),
  );
  return calls;
}

const openPr =
  (sha = SHA): Route =>
  () => ({ status: 200, body: { state: 'open', merged: false, head: { sha } } });
const runs =
  (...items: [string, string | null][]): Route =>
  () => ({
    status: 200,
    body: {
      total_count: items.length,
      check_runs: items.map(([status, conclusion]) => ({ status, conclusion })),
    },
  });
const statuses =
  (state: string, total = 1): Route =>
  () => ({ status: 200, body: { state, total_count: total } });
const reply =
  (status: number, body: unknown = {}): Route =>
  () => ({ status, body });

const PR = 'GET /repos/acme/app/pulls/7';
const RUNS = `GET /repos/acme/app/commits/${SHA}/check-runs`;
const STATUS = `GET /repos/acme/app/commits/${SHA}/status`;
const MERGE = 'PUT /repos/acme/app/pulls/7/merge';
const merged = reply(200, { merged: true });

function clock() {
  let t = 0;
  return {
    now: () => t,
    sleep: (ms: number) => {
      t += ms;
      return Promise.resolve();
    },
  };
}
const options = (maxWaitMs = 60_000) => ({
  approvedSha: SHA,
  maxWaitMs,
  pollMs: 30_000,
  ...clock(),
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('mergeWhenGreen', () => {
  it('squash-merges the approved commit when every check passed', async () => {
    const calls = mockGithub({
      [PR]: openPr(),
      [RUNS]: runs(['completed', 'success'], ['completed', 'skipped']),
      [STATUS]: statuses('success'),
      [MERGE]: merged,
    });
    await expect(mergeWhenGreen(repo, 7, 't', options())).resolves.toBeNull();
    const merge = calls.find((c) => c.key === MERGE);
    expect(JSON.parse(String(merge?.init?.body))).toEqual({ merge_method: 'squash', sha: SHA });
  });

  it('does not merge when a check failed', async () => {
    const calls = mockGithub({
      [PR]: openPr(),
      [RUNS]: runs(['completed', 'success'], ['completed', 'failure']),
      [STATUS]: statuses('success'),
    });
    await expect(mergeWhenGreen(repo, 7, 't', options())).resolves.toMatch(/CI failed/);
    expect(calls.some((c) => c.key === MERGE)).toBe(false);
  });

  it('does not merge when a commit status failed', async () => {
    mockGithub({ [PR]: openPr(), [RUNS]: runs(), [STATUS]: statuses('failure') });
    await expect(mergeWhenGreen(repo, 7, 't', options())).resolves.toMatch(/CI failed/);
  });

  it('does not merge a head that differs from the approved commit', async () => {
    const calls = mockGithub({ [PR]: openPr('newer') });
    await expect(mergeWhenGreen(repo, 7, 't', options())).resolves.toMatch(
      /commits after the approved one/,
    );
    expect(calls).toHaveLength(1);
  });

  it('waits while checks run and gives up at the deadline', async () => {
    const calls = mockGithub({
      [PR]: openPr(),
      [RUNS]: runs(['in_progress', null]),
      [STATUS]: statuses('pending', 0),
    });
    await expect(mergeWhenGreen(repo, 7, 't', options(90_000))).resolves.toMatch(
      /could not be confirmed within 2 min/,
    );
    expect(calls.filter((c) => c.key === PR)).toHaveLength(4);
    expect(calls.some((c) => c.key === MERGE)).toBe(false);
  });

  it('merges once pending checks pass', async () => {
    mockGithub({
      [PR]: openPr(),
      [RUNS]: [runs(['queued', null]), runs(['completed', 'success'])],
      [STATUS]: statuses('pending', 0),
      [MERGE]: merged,
    });
    await expect(mergeWhenGreen(repo, 7, 't', options(600_000))).resolves.toBeNull();
  });

  it('never merges when the statuses read keeps failing', async () => {
    const calls = mockGithub({
      [PR]: openPr(),
      [RUNS]: runs(['completed', 'success']),
      [STATUS]: reply(500),
    });
    await expect(mergeWhenGreen(repo, 7, 't', options(90_000))).resolves.toMatch(
      /could not be confirmed.*returned 500/,
    );
    expect(calls.some((c) => c.key === MERGE)).toBe(false);
  });

  it('retries after a network error', async () => {
    mockGithub({
      [PR]: [() => new TypeError('fetch failed'), openPr()],
      [RUNS]: runs(['completed', 'success']),
      [STATUS]: statuses('success'),
      [MERGE]: merged,
    });
    await expect(mergeWhenGreen(repo, 7, 't', options(600_000))).resolves.toBeNull();
  });

  it('does not merge when the token cannot read checks', async () => {
    const calls = mockGithub({ [PR]: openPr(), [RUNS]: reply(403, { message: 'nope' }) });
    await expect(mergeWhenGreen(repo, 7, 't', options())).resolves.toMatch(/Checks: Read-only/);
    expect(calls.some((c) => c.key === MERGE)).toBe(false);
  });

  it('reads every page of check runs before deciding', async () => {
    const passing = Array.from({ length: 100 }, () => ({
      status: 'completed',
      conclusion: 'success',
    }));
    const calls = mockGithub({
      [PR]: openPr(),
      [RUNS]: (url) =>
        url.includes('page=2')
          ? {
              status: 200,
              body: {
                total_count: 101,
                check_runs: [{ status: 'completed', conclusion: 'failure' }],
              },
            }
          : { status: 200, body: { total_count: 101, check_runs: passing } },
      [STATUS]: statuses('success'),
    });
    await expect(mergeWhenGreen(repo, 7, 't', options())).resolves.toMatch(/CI failed/);
    expect(calls.filter((c) => c.key === RUNS)).toHaveLength(2);
  });

  it('treats an already merged PR as done', async () => {
    const calls = mockGithub({ [PR]: reply(200, { state: 'closed', merged: true }) });
    await expect(mergeWhenGreen(repo, 7, 't', options())).resolves.toBeNull();
    expect(calls).toHaveLength(1);
  });

  it('does not merge a closed PR', async () => {
    mockGithub({ [PR]: reply(200, { state: 'closed', merged: false, head: { sha: SHA } }) });
    await expect(mergeWhenGreen(repo, 7, 't', options())).resolves.toMatch(/is closed/);
  });

  it('reports GitHub refusing the merge', async () => {
    mockGithub({
      [PR]: openPr(),
      [RUNS]: runs(['completed', 'success']),
      [STATUS]: statuses('success'),
      [MERGE]: reply(409, { message: 'Head branch was modified' }),
    });
    await expect(mergeWhenGreen(repo, 7, 't', options())).resolves.toMatch(/returned 409/);
  });
});
