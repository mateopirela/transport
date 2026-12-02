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
  commitSha?: string;
  body?: string;
  metadata?: { headSha?: string };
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

/**
 * Ask Greptile to review the PR's head commit and wait for it. A repo with
 * automatic reviews off is unknown to Greptile ("not found") until the first
 * trigger, so that error just means "not yet". Only the comments of this
 * review count; older rounds' comments are not handed to the fixer again.
 */
export async function runGreptileReview(input: {
  owner: string;
  repo: string;
  prNumber: number;
  apiKey: string;
  githubToken: string;
  threshold: number;
}): Promise<ReviewResult> {
  const repo = { owner: input.owner, name: input.repo };
  const pr = await readPullRequest(repo, input.prNumber, input.githubToken);
  const args = {
    name: `${input.owner}/${input.repo}`,
    remote: 'github',
    defaultBranch: pr.defaultBranch,
    prNumber: input.prNumber,
  };
  const client = greptileClient(input.apiKey);
  await client.connect();

  const deadline = Date.now() + REVIEW_DEADLINE_MS;
  let requested = false;
  let finished: Review | undefined;
  while (Date.now() < deadline) {
    let review: Review | undefined;
    try {
      const { codeReviews } = await client.call<{ codeReviews: Review[] }>('list_code_reviews', {
        ...args,
        limit: 20,
      });
      review = codeReviews.find((item) => (item.metadata?.headSha ?? item.commitSha) === pr.head);
    } catch (error) {
      if (!/not found/i.test(error instanceof Error ? error.message : String(error))) throw error;
    }
    if (review?.status === 'COMPLETED') {
      finished = review;
      break;
    }
    if (!requested && (!review || ['FAILED', 'SKIPPED'].includes(review.status))) {
      const trigger = await client.call<{ success: boolean }>('trigger_code_review', args);
      if (!trigger.success) throw new Error('Greptile did not queue a review.');
      requested = true;
      log(`[reviewer] Greptile review requested for PR #${String(input.prNumber)}`);
    }
    await pause(POLL_MS);
  }
  if (!finished) throw new Error('Greptile did not complete a review for this PR commit.');

  const { codeReview } = await client.call<{ codeReview: Review }>('get_code_review', {
    codeReviewId: finished.id,
  });
  const confidence = confidenceScore(codeReview.body);
  if (confidence === null)
    throw new Error('The completed Greptile review has no confidence score.');
  const { comments } = await client.call<{ comments: RawComment[] }>(
    'list_merge_request_comments',
    {
      ...args,
      greptileGenerated: true,
      addressed: false,
      ...(finished.createdAt ? { createdAfter: finished.createdAt } : {}),
    },
  );
  if ((await readPullRequest(repo, input.prNumber, input.githubToken)).head !== pr.head) {
    throw new Error('The PR changed while Greptile was reviewing it.');
  }
  return {
    ...reviewVerdict(confidence, toReviewComments(comments), input.threshold),
    headSha: pr.head,
  };
}
