import { setTimeout as pause } from 'node:timers/promises';

import type { ReviewComment, ReviewResult } from '../types';
import { readPullRequest } from './github-snapshot';
import { log } from './log';

const REVIEW_DEADLINE_MS = 25 * 60_000;
const POLL_MS = 20_000;

interface Review {
  id: string;
  status: string;
  createdAt?: string;
  headCommitKey?: string;
  result?: { confidenceScore?: number | null; body?: string } | null;
}

/** The minimal client surface the review flow needs; tests pass a fake. */
export interface GreptileCaller {
  call<T>(name: string, args: Record<string, unknown>): Promise<T>;
}

export interface RawComment {
  filePath: string | null;
  lineStart: number | null;
  body: string;
  addressed: boolean;
  severity?: string;
}

interface RpcReply {
  id?: number;
  result?: unknown;
  error?: { code: number; message: string };
}

/** Greptile's 0-5 confidence score in a completed review's body, or null. */
export function confidenceScore(body: string | undefined): number | null {
  const score =
    /<!--\s*greptile_confidence_score:\s*([0-5])\s*-->/i.exec(body ?? '')?.[1] ??
    /\bconfidence(?:\s+score)?(?:\s|[:*])+([0-5])\s*\/\s*5\b/i.exec(body ?? '')?.[1];
  return score === undefined ? null : Number(score);
}

/** Same commit, tolerating abbreviated ids on either side. */
function sameCommit(key: string | undefined, sha: string): boolean {
  if (!key || key.length < 7) return false;
  const a = key.toLowerCase();
  const b = sha.toLowerCase();
  return a.startsWith(b) || b.startsWith(a);
}

/** Map Greptile's open comments onto the pipeline's review comments. */
export function toReviewComments(comments: readonly RawComment[]): ReviewComment[] {
  return comments.flatMap((comment) => {
    if (comment.addressed || comment.filePath === null) return [];
    const label = comment.severity ?? comment.body.slice(0, 160);
    const severity: ReviewComment['severity'] =
      /\b(P[01]|critical|high|security|logic|bug|error)\b/i.test(label)
        ? 'error'
        : /\b(P2|medium|warning)\b/i.test(label)
          ? 'warning'
          : 'info';
    return [{ file: comment.filePath, line: comment.lineStart, body: comment.body, severity }];
  });
}

/** Approved: confidence at or above the threshold and no error-level comment left. */
export function reviewVerdict(
  confidence: number,
  comments: readonly ReviewComment[],
  threshold: number,
): ReviewResult {
  return {
    approved: confidence >= threshold && !comments.some((comment) => comment.severity === 'error'),
    confidence,
    comments,
  };
}

function greptileClient(apiKey: string) {
  const headers: Record<string, string> = {
    authorization: `Bearer ${apiKey}`,
    accept: 'application/json, text/event-stream',
    'content-type': 'application/json',
  };
  let nextId = 1;

  async function readEventStream(response: Response, id: number): Promise<RpcReply | undefined> {
    const reader = response.body?.getReader();
    if (!reader) return undefined;
    const decoder = new TextDecoder();
    let buffer = '';
    try {
      for (;;) {
        const { value, done } = await reader.read();
        if (done) return undefined;
        buffer += decoder.decode(value, { stream: true });
        let boundary = /\r?\n\r?\n/.exec(buffer);
        while (boundary) {
          const event = buffer.slice(0, boundary.index);
          buffer = buffer.slice(boundary.index + boundary[0].length);
          const payload = event
            .split(/\r?\n/)
            .filter((line) => line.startsWith('data:'))
            .map((line) => line.slice(5).trimStart())
            .join('\n');
          if (payload) {
            const item = JSON.parse(payload) as RpcReply;
            if (item.id === id) return item;
          }
          boundary = /\r?\n\r?\n/.exec(buffer);
        }
      }
    } finally {
      await reader.cancel();
    }
  }

  async function rpc(
    method: string,
    params?: Record<string, unknown>,
    notify = false,
  ): Promise<unknown> {
    const id = notify ? undefined : nextId++;
    const response = await fetch('https://api.greptile.com/mcp', {
      method: 'POST',
      headers,
      body: JSON.stringify({ jsonrpc: '2.0', id, method, params }),
      redirect: 'error',
      signal: AbortSignal.timeout(25_000),
    });
    if (!response.ok)
      throw new Error(`Greptile ${method} failed with HTTP ${String(response.status)}`);
    const sessionId = response.headers.get('mcp-session-id');
    if (sessionId) headers['mcp-session-id'] = sessionId;
    if (id === undefined) return undefined;

    const message = response.headers.get('content-type')?.includes('text/event-stream')
      ? await readEventStream(response, id)
      : ((await response.json()) as RpcReply);
    if (message?.id !== id) throw new Error(`Missing Greptile response for ${method}`);
    if (message.error) throw new Error(`Greptile ${method}: ${message.error.message}`);
    return message.result;
  }

  return {
    async connect(): Promise<void> {
      const result = (await rpc('initialize', {
        protocolVersion: '2025-03-26',
        capabilities: {},
        clientInfo: { name: 'transport-pipeline', version: '1.0.0' },
      })) as { protocolVersion: string };
      headers['mcp-protocol-version'] = result.protocolVersion;
      await rpc('notifications/initialized', undefined, true);
    },
    async call<T>(name: string, args: Record<string, unknown>): Promise<T> {
      const result = (await rpc('tools/call', { name, arguments: args })) as {
        isError?: boolean;
        structuredContent?: T;
        content?: { type: string; text?: string }[];
      };
      const text = result.content?.find((block) => block.type === 'text')?.text;
      if (result.isError) throw new Error(`Greptile ${name} failed. ${text?.slice(0, 300) ?? ''}`);
      if (result.structuredContent) return result.structuredContent;
      if (text) return JSON.parse(text) as T;
      throw new Error(`Greptile ${name} returned no data.`);
    },
  };
}

const repositoryIds = new Map<string, string>();

/** Greptile's id for the repository: env override, else list_repositories (cached). */
export async function resolveRepositoryId(
  client: GreptileCaller,
  fullName: string,
  options: { repositoryId?: string; organization?: string } = {},
): Promise<string> {
  if (options.repositoryId) return options.repositoryId;
  const cached = repositoryIds.get(fullName);
  if (cached) return cached;
  const { repositories } = await client.call<{
    repositories: { repositoryId: string; name: string }[];
  }>('list_repositories', {
    nameContains: fullName,
    limit: 100,
    ...(options.organization ? { organization: options.organization } : {}),
  });
  const match = repositories.find((item) => item.name.toLowerCase() === fullName.toLowerCase());
  if (!match) throw new Error(`Greptile does not know the repository ${fullName}.`);
  repositoryIds.set(fullName, match.repositoryId);
  return match.repositoryId;
}

/**
 * Ask Greptile to review the PR's head commit and wait for it. A repo with
 * automatic reviews off may have no review yet, so a missing one (or a
 * "not found" error) just means "not yet". Only the comments of this
 * review count; older rounds' comments are not handed to the fixer again.
 */
export async function reviewWithClient(
  client: GreptileCaller,
  input: {
    owner: string;
    repo: string;
    prNumber: number;
    threshold: number;
    head: string;
    defaultBranch: string;
    repositoryId?: string;
    organization?: string;
    deadlineMs?: number;
    pollMs?: number;
    stillAtHead: () => Promise<boolean>;
  },
): Promise<ReviewResult> {
  const fullName = `${input.owner}/${input.repo}`;
  const org = input.organization ? { organization: input.organization } : {};
  const repositoryId = await resolveRepositoryId(client, fullName, input);
  const mergeRequestKey = String(input.prNumber);

  const deadline = Date.now() + (input.deadlineMs ?? REVIEW_DEADLINE_MS);
  let requested = false;
  let finished: Review | undefined;
  while (Date.now() < deadline) {
    let review: Review | undefined;
    try {
      const { items } = await client.call<{ items: Review[] }>('list_code_reviews', {
        repositoryId,
        mergeRequestKey,
        pageSize: 20,
        ...org,
      });
      review = items.find((item) => sameCommit(item.headCommitKey, input.head));
    } catch (error) {
      if (!/not found/i.test(error instanceof Error ? error.message : String(error))) throw error;
    }
    if (review?.status === 'COMPLETED') {
      finished = review;
      break;
    }
    if (!requested && (!review || ['FAILED', 'SKIPPED'].includes(review.status))) {
      await client.call('create_code_review', {
        repositoryId,
        changeType: 'MERGE_REQUEST',
        mergeRequestKey,
        post: true,
        ...org,
      });
      requested = true;
      log(`[reviewer] Greptile review requested for PR #${String(input.prNumber)}`);
    }
    await pause(input.pollMs ?? POLL_MS);
  }
  if (!finished) throw new Error('Greptile did not complete a review for this PR commit.');

  const { review: detail } = await client.call<{ review: Review }>('get_code_review', {
    id: finished.id,
    ...org,
  });
  const result = detail.result ?? finished.result;
  const confidence =
    typeof result?.confidenceScore === 'number'
      ? result.confidenceScore
      : confidenceScore(result?.body);
  if (confidence === null || confidence === undefined)
    throw new Error('The completed Greptile review has no confidence score.');
  const { comments } = await client.call<{ comments: RawComment[] }>(
    'list_merge_request_comments',
    {
      name: fullName,
      remote: 'github',
      defaultBranch: input.defaultBranch,
      prNumber: input.prNumber,
      greptileGenerated: true,
      addressed: false,
      ...(finished.createdAt ? { createdAfter: finished.createdAt } : {}),
      ...org,
    },
  );
  if (!(await input.stillAtHead())) {
    throw new Error('The PR changed while Greptile was reviewing it.');
  }
  return {
    ...reviewVerdict(confidence, toReviewComments(comments), input.threshold),
    headSha: input.head,
  };
}

export async function runGreptileReview(input: {
  owner: string;
  repo: string;
  prNumber: number;
  apiKey: string;
  githubToken: string;
  threshold: number;
  repositoryId?: string;
  organization?: string;
}): Promise<ReviewResult> {
  const repo = { owner: input.owner, name: input.repo };
  const pr = await readPullRequest(repo, input.prNumber, input.githubToken);
  const client = greptileClient(input.apiKey);
  await client.connect();
  return reviewWithClient(client, {
    ...input,
    head: pr.head,
    defaultBranch: pr.defaultBranch,
    stillAtHead: async () =>
      (await readPullRequest(repo, input.prNumber, input.githubToken)).head === pr.head,
  });
}
