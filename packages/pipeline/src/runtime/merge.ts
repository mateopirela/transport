export interface MergeRepo {
  readonly owner: string;
  readonly name: string;
}

export interface MergeOptions {
  readonly maxWaitMs: number;
  readonly pollMs?: number;
  readonly sleep?: (ms: number) => Promise<void>;
  readonly now?: () => number;
}

const PASSING = new Set(['success', 'neutral', 'skipped']);

type ChecksState = 'pass' | 'fail' | 'pending';

class ChecksUnreadable extends Error {}

async function github<T>(
  token: string,
  path: string,
  init: RequestInit = {},
): Promise<{ status: number; body: T }> {
  const response = await fetch(`https://api.github.com${path}`, {
    ...init,
    headers: {
      accept: 'application/vnd.github+json',
      authorization: `Bearer ${token}`,
      'content-type': 'application/json',
    },
    signal: AbortSignal.timeout(30_000),
  });
  const body = (await response.json().catch(() => ({}))) as T;
  return { status: response.status, body };
}

async function checksState(token: string, repo: MergeRepo, sha: string): Promise<ChecksState> {
  const base = `/repos/${repo.owner}/${repo.name}/commits/${sha}`;
  const runs = await github<{ check_runs?: { status: string; conclusion: string | null }[] }>(
    token,
    `${base}/check-runs?per_page=100`,
  );
  if (runs.status === 403) {
    throw new ChecksUnreadable('the GitHub token cannot read checks (needs "Checks: Read-only")');
  }
  const statuses = await github<{ state?: string; total_count?: number }>(token, `${base}/status`);
  if (statuses.status === 403) {
    throw new ChecksUnreadable(
      'the GitHub token cannot read commit statuses (needs "Commit statuses: Read-only")',
    );
  }
  const checks = runs.body.check_runs ?? [];
  const statusCount = statuses.body.total_count ?? 0;
  const statusState = statuses.body.state ?? 'pending';

  if (checks.some((c) => c.status === 'completed' && !PASSING.has(c.conclusion ?? ''))) {
    return 'fail';
  }
  if (statusCount > 0 && (statusState === 'failure' || statusState === 'error')) return 'fail';
  if (checks.some((c) => c.status !== 'completed')) return 'pending';
  if (statusCount > 0 && statusState === 'pending') return 'pending';
  // No checks at all yet: CI has not reported, so keep waiting.
  return checks.length > 0 || statusCount > 0 ? 'pass' : 'pending';
}

/**
 * Squash-merge an approved PR once every check run and commit status on its
 * head passed. Returns null when the PR is merged, or the reason it was not.
 */
export async function mergeWhenGreen(
  repo: MergeRepo,
  prNumber: number,
  token: string,
  options: MergeOptions,
): Promise<string | null> {
  const sleep = options.sleep ?? ((ms: number) => new Promise((r) => setTimeout(r, ms)));
  const now = options.now ?? Date.now;
  const pollMs = options.pollMs ?? 30_000;
  const deadline = now() + options.maxWaitMs;
  const prPath = `/repos/${repo.owner}/${repo.name}/pulls/${String(prNumber)}`;

  for (;;) {
    const pr = await github<{ state?: string; merged?: boolean; head?: { sha?: string } }>(
      token,
      prPath,
    );
    if (pr.body.merged) return null;
    if (pr.body.state !== 'open' || !pr.body.head?.sha) {
      return `PR #${String(prNumber)} is ${pr.body.state ?? 'unreadable'}; not merging.`;
    }
    const sha = pr.body.head.sha;

    let state: ChecksState;
    try {
      state = await checksState(token, repo, sha);
    } catch (error) {
      if (error instanceof ChecksUnreadable) {
        return `Not merging PR #${String(prNumber)}: ${error.message}.`;
      }
      throw error;
    }
    if (state === 'fail') return `CI failed on PR #${String(prNumber)}; not merging.`;
    if (state === 'pass') {
      const merge = await github<{ merged?: boolean; message?: string }>(token, `${prPath}/merge`, {
        method: 'PUT',
        body: JSON.stringify({ merge_method: 'squash', sha }),
      });
      if (merge.status === 200 && merge.body.merged) return null;
      return `GitHub refused to merge PR #${String(prNumber)}: ${merge.body.message ?? String(merge.status)}`;
    }
    if (now() + pollMs > deadline) {
      const minutes = String(Math.round(options.maxWaitMs / 60_000));
      return `CI on PR #${String(prNumber)} did not finish within ${minutes} min; not merging.`;
    }
    await sleep(pollMs);
  }
}
