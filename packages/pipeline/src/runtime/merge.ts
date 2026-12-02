export interface MergeRepo {
  readonly owner: string;
  readonly name: string;
}

export interface MergeOptions {
  /** The PR head commit Greptile approved; any other head is not merged. */
  readonly approvedSha: string;
  readonly maxWaitMs: number;
  readonly pollMs?: number;
  readonly sleep?: (ms: number) => Promise<void>;
  readonly now?: () => number;
}

const PASSING = new Set(['success', 'neutral', 'skipped']);
const PAGE_SIZE = 100;
const MAX_PAGES = 10;

type ChecksState = 'pass' | 'fail' | 'pending';

/** CI cannot be read; the merge is refused rather than assumed safe. */
class ChecksUnreadable extends Error {}
/** A read failed in a way that may pass on the next poll (5xx, 429, network). */
class Transient extends Error {}

async function github<T>(token: string, path: string, init: RequestInit = {}): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`https://api.github.com${path}`, {
      ...init,
      headers: {
        accept: 'application/vnd.github+json',
        authorization: `Bearer ${token}`,
        'content-type': 'application/json',
      },
      signal: AbortSignal.timeout(30_000),
    });
  } catch (error) {
    throw new Transient(error instanceof Error ? error.message : String(error));
  }
  if (response.status === 429 || response.status >= 500) {
    throw new Transient(`GitHub returned ${String(response.status)} for ${path}`);
  }
  if (!response.ok) {
    const hint =
      response.status === 403
        ? ' (the token needs "Checks: Read-only" and "Commit statuses: Read-only")'
        : '';
    throw new ChecksUnreadable(`GitHub returned ${String(response.status)} for ${path}${hint}`);
  }
  return (await response.json()) as T;
}

interface CheckRun {
  status: string;
  conclusion: string | null;
}

async function allCheckRuns(token: string, base: string): Promise<CheckRun[]> {
  const runs: CheckRun[] = [];
  for (let page = 1; page <= MAX_PAGES; page++) {
    const body = await github<{ total_count?: number; check_runs?: CheckRun[] }>(
      token,
      `${base}/check-runs?per_page=${String(PAGE_SIZE)}&page=${String(page)}`,
    );
    const batch = body.check_runs ?? [];
    runs.push(...batch);
    const total = body.total_count ?? runs.length;
    if (runs.length >= total || batch.length < PAGE_SIZE) return runs;
  }
  throw new ChecksUnreadable(`more than ${String(PAGE_SIZE * MAX_PAGES)} check runs`);
}

async function checksState(token: string, repo: MergeRepo, sha: string): Promise<ChecksState> {
  const base = `/repos/${repo.owner}/${repo.name}/commits/${sha}`;
  const checks = await allCheckRuns(token, base);
  const statuses = await github<{ state?: string; total_count?: number }>(token, `${base}/status`);
  const statusCount = statuses.total_count ?? 0;
  const statusState = statuses.state ?? 'pending';

  if (checks.some((c) => c.status === 'completed' && !PASSING.has(c.conclusion ?? ''))) {
    return 'fail';
  }
  if (statusCount > 0 && (statusState === 'failure' || statusState === 'error')) return 'fail';
  if (checks.some((c) => c.status !== 'completed')) return 'pending';
  if (statusCount > 0 && statusState !== 'success') return 'pending';
  // No checks at all yet: CI has not reported, so keep waiting.
  return checks.length > 0 || statusCount > 0 ? 'pass' : 'pending';
}

/**
 * Squash-merge an approved PR once every check run and commit status on the
 * approved commit passed. Returns null when the PR is merged, or the reason it
 * was not. Anything that cannot be confirmed is a reason not to merge.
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
  const pr = `PR #${String(prNumber)}`;
  const prPath = `/repos/${repo.owner}/${repo.name}/pulls/${String(prNumber)}`;
  let lastTransient = '';

  for (;;) {
    try {
      const current = await github<{ state?: string; merged?: boolean; head?: { sha?: string } }>(
        token,
        prPath,
      );
      if (current.merged) return null;
      if (current.state !== 'open') return `${pr} is ${current.state ?? 'unknown'}; not merging.`;
      if (current.head?.sha !== options.approvedSha) {
        return `${pr} has commits after the approved one; not merging without a new review.`;
      }
      const state = await checksState(token, repo, options.approvedSha);
      if (state === 'fail') return `CI failed on ${pr}; not merging.`;
      if (state === 'pass') {
        const merge = await github<{ merged?: boolean; message?: string }>(
          token,
          `${prPath}/merge`,
          {
            method: 'PUT',
            body: JSON.stringify({ merge_method: 'squash', sha: options.approvedSha }),
          },
        );
        return merge.merged ? null : `GitHub did not merge ${pr}: ${merge.message ?? 'no reason'}`;
      }
    } catch (error) {
      if (error instanceof ChecksUnreadable) return `Not merging ${pr}: ${error.message}.`;
      if (!(error instanceof Transient)) throw error;
      lastTransient = error.message;
    }
    if (now() + pollMs > deadline) {
      const minutes = String(Math.round(options.maxWaitMs / 60_000));
      const why = lastTransient ? ` (last error: ${lastTransient})` : '';
      return `CI on ${pr} could not be confirmed within ${minutes} min${why}; not merging.`;
    }
    await sleep(pollMs);
  }
}
