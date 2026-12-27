import type { RepoConfig } from './config';

export interface RepositorySnapshot {
  commit: string;
  tree: string;
}

interface GitTreeEntry {
  path: string;
  mode: string;
  type: string;
  sha: string;
}

export interface FileChange {
  path: string;
  content: string | null;
}

export interface CommandResult {
  exitCode: number;
  stdout?: string;
  stderr?: string;
}

class GitHubError extends Error {
  constructor(
    readonly status: number,
    action: string,
  ) {
    super(`GitHub ${action} failed with HTTP ${String(status)}`);
  }
}

function repositoryUrl(repo: Pick<RepoConfig, 'owner' | 'name'>): string {
  if (
    !/^[A-Za-z0-9-]+$/.test(repo.owner) ||
    !/^[A-Za-z0-9_.-]+$/.test(repo.name) ||
    repo.name === '.' ||
    repo.name === '..'
  ) {
    throw new Error('Invalid GitHub repository.');
  }
  return `https://api.github.com/repos/${repo.owner}/${repo.name}`;
}

function githubHeaders(token: string): Record<string, string> {
  return {
    accept: 'application/vnd.github+json',
    authorization: `Bearer ${token}`,
    'content-type': 'application/json',
  };
}

async function githubJson<T>(
  repo: Pick<RepoConfig, 'owner' | 'name'>,
  token: string,
  path: string,
  method = 'GET',
  body?: unknown,
): Promise<T> {
  const response = await fetch(repositoryUrl(repo) + path, {
    method,
    headers: githubHeaders(token),
    body: body === undefined ? null : JSON.stringify(body),
    redirect: 'error',
    signal: AbortSignal.timeout(30_000),
  });
  if (!response.ok) throw new GitHubError(response.status, `${method} ${path}`);
  return (await response.json()) as T;
}

export async function readPullRequest(
  repo: Pick<RepoConfig, 'owner' | 'name'>,
  number: number,
  token: string,
): Promise<{ head: string; defaultBranch: string }> {
  if (!Number.isSafeInteger(number) || number < 1) throw new Error('Invalid pull request number.');
  const pr = await githubJson<{
    head: { sha: string };
    base: { repo: { default_branch: string } };
  }>(repo, token, `/pulls/${String(number)}`);
  return { head: pr.head.sha, defaultBranch: pr.base.repo.default_branch };
}

export function shellArg(value: string): string {
  return `'${value.replaceAll("'", "'\\''")}'`;
}

function hasControlCharacter(value: string): boolean {
  for (const char of value) {
    const code = char.charCodeAt(0);
    if (code < 0x20 || code === 0x7f || char === '\\') return true;
  }
  return false;
}

/** The sandbox path of a repository file; rejects anything that could leave the checkout. */
export function repositoryPath(path: string): string {
  if (
    hasControlCharacter(path) ||
    path
      .split('/')
      .some((part) => !part || part === '.' || part === '..' || part.toLowerCase() === '.git')
  ) {
    throw new Error('Expected a relative repository file path.');
  }
  return `/workspace/${path}`;
}

export function assertPipelineBranch(branch: string, requestId: string): void {
  if (
    !/^[A-Za-z0-9][A-Za-z0-9/_-]*\/req-[a-f0-9]{8}$/.test(branch) ||
    !/^[a-f0-9]{8}-[a-f0-9-]+$/.test(requestId) ||
    !branch.endsWith(`/req-${requestId.slice(0, 8)}`)
  ) {
    throw new Error('Expected the feature branch assigned to this pipeline request.');
  }
}

async function head(
  repo: Pick<RepoConfig, 'owner' | 'name'>,
  branch: string,
  token: string,
): Promise<string> {
  const data = await githubJson<{ object: { sha: string } }>(
    repo,
    token,
    `/git/ref/heads/${encodeURIComponent(branch)}`,
  );
  return data.object.sha;
}

/** Resolve and download one immutable tree. Only its expiring download URL enters the sandbox. */
export async function checkoutRepository(
  repo: Pick<RepoConfig, 'owner' | 'name'>,
  branch: string,
  token: string,
  run: (command: string) => Promise<CommandResult>,
): Promise<RepositorySnapshot> {
  const commit = await head(repo, branch, token);
  if (!/^[a-f0-9]{40}$/.test(commit)) throw new Error('Invalid GitHub commit SHA.');
  const info = await githubJson<{ tree: { sha: string } }>(repo, token, `/git/commits/${commit}`);
  const archive = await fetch(`${repositoryUrl(repo)}/tarball/${commit}`, {
    headers: githubHeaders(token),
    redirect: 'manual',
    signal: AbortSignal.timeout(30_000),
  });
  const location = archive.headers.get('location');
  if (archive.status !== 302 || !location) {
    throw new GitHubError(archive.status, 'archive redirect');
  }
  const download = new URL(location);
  if (download.origin !== 'https://codeload.github.com' || download.username || download.password) {
    throw new Error('Unexpected GitHub archive download host.');
  }
  const url = shellArg(download.href);
  const command = [
    'mkdir -p /workspace',
    `(curl --fail --silent --show-error --max-time 120 --output /tmp/pipeline-source.tar.gz ${url} 2>&1 || wget -q --timeout=120 -O /tmp/pipeline-source.tar.gz ${url} 2>&1)`,
    'tar -xzf /tmp/pipeline-source.tar.gz --strip-components=1 -C /workspace',
    'rm /tmp/pipeline-source.tar.gz',
  ].join(' && ');
  const result = await run(command);
  if (result.exitCode !== 0) {
    const detail = [result.stdout, result.stderr].filter(Boolean).join('\n').slice(0, 500);
    throw new Error(`Could not unpack the GitHub snapshot. ${detail}`);
  }
  return { commit, tree: info.tree.sha };
}

/** Publish only explicit file edits from the agent. The sandbox never sees this credential. */
export async function publishRepositoryChanges(input: {
  repo: Pick<RepoConfig, 'owner' | 'name'>;
  snapshot: RepositorySnapshot;
  branch: string;
  token: string;
  message: string;
  changes: readonly FileChange[];
  createBranch?: boolean;
}): Promise<string | null> {
  const { repo, snapshot, branch, token, message, changes, createBranch } = input;
  const baseTree = await githubJson<{ tree: GitTreeEntry[]; truncated: boolean }>(
    repo,
    token,
    `/git/trees/${snapshot.tree}?recursive=1`,
  );
  if (baseTree.truncated) throw new Error('The GitHub tree is too large to validate these edits.');

  const byPath = new Map(baseTree.tree.map((entry) => [entry.path, entry]));
  const edits = [...new Map(changes.map((change) => [change.path, change])).values()];
  const tree = edits.flatMap((change) => {
    repositoryPath(change.path);
    const parts = change.path.split('/');
    for (let length = 1; length < parts.length; length++) {
      const parent = byPath.get(parts.slice(0, length).join('/'));
      if (parent && parent.type !== 'tree') {
        throw new Error('Generated edits must stay inside repository directories.');
      }
    }
    const existing = byPath.get(change.path);
    const mode = existing?.mode ?? '100644';
    if (mode !== '100644' && mode !== '100755') {
      throw new Error('Generated edits must target regular files.');
    }
    if (change.content === null && !existing) return [];
    return [
      {
        path: change.path,
        mode,
        type: 'blob',
        ...(change.content === null ? { sha: null } : { content: change.content }),
      },
    ];
  });
  if (!tree.length) return null;

  const nextTree = await githubJson<{ sha: string }>(repo, token, '/git/trees', 'POST', {
    base_tree: snapshot.tree,
    tree,
  });
  if (nextTree.sha === snapshot.tree) return null;

  if (createBranch) {
    let existing: string | undefined;
    try {
      existing = await head(repo, branch, token);
    } catch (error) {
      if (!(error instanceof GitHubError) || error.status !== 404) throw error;
    }
    if (existing) {
      const prior = await githubJson<{ tree: { sha: string }; parents: { sha: string }[] }>(
        repo,
        token,
        `/git/commits/${existing}`,
      );
      if (
        prior.tree.sha === nextTree.sha &&
        prior.parents.length === 1 &&
        prior.parents[0]?.sha === snapshot.commit
      ) {
        return existing;
      }
      throw new Error('The pipeline branch already exists with different changes.');
    }
  } else if ((await head(repo, branch, token)) !== snapshot.commit) {
    throw new Error('The branch changed during validation. Retry from its new head.');
  }

  const commit = await githubJson<{ sha: string }>(repo, token, '/git/commits', 'POST', {
    message,
    tree: nextTree.sha,
    parents: [snapshot.commit],
  });
  if (createBranch) {
    await githubJson(repo, token, '/git/refs', 'POST', {
      ref: `refs/heads/${branch}`,
      sha: commit.sha,
    });
  } else {
    await githubJson(repo, token, `/git/refs/heads/${encodeURIComponent(branch)}`, 'PATCH', {
      sha: commit.sha,
      force: false,
    });
  }
  return commit.sha;
}
