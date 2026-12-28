import { describe, expect, it } from 'vitest';

import {
  confidenceScore,
  resolveRepositoryId,
  reviewVerdict,
  reviewWithClient,
  toReviewComments,
} from './greptile';

describe('confidenceScore', () => {
  it('reads the hidden score marker', () => {
    expect(confidenceScore('x <!-- greptile_confidence_score: 4 --> y')).toBe(4);
  });

  it('reads a "Confidence score: n/5" line', () => {
    expect(confidenceScore('**Confidence Score: 3/5**')).toBe(3);
  });

  it('returns null without a score', () => {
    expect(confidenceScore('no score here')).toBeNull();
    expect(confidenceScore(undefined)).toBeNull();
  });
});

describe('toReviewComments', () => {
  it('maps priorities to severities and drops addressed or file-less comments', () => {
    const comments = toReviewComments([
      { filePath: 'a.ts', lineStart: 1, body: 'logic bug', addressed: false, severity: 'P1' },
      { filePath: 'b.ts', lineStart: null, body: 'style', addressed: false, severity: 'P2' },
      { filePath: 'c.ts', lineStart: 3, body: 'nit', addressed: false },
      { filePath: 'd.ts', lineStart: 4, body: 'done', addressed: true, severity: 'P1' },
      { filePath: null, lineStart: null, body: 'summary', addressed: false },
    ]);
    expect(comments.map((comment) => [comment.file, comment.severity])).toEqual([
      ['a.ts', 'error'],
      ['b.ts', 'warning'],
      ['c.ts', 'info'],
    ]);
  });
});

describe('reviewVerdict', () => {
  const warning = { file: 'a.ts', line: null, body: 'x', severity: 'warning' as const };
  const error = { ...warning, severity: 'error' as const };

  it('approves at the threshold without error comments', () => {
    expect(reviewVerdict(4, [warning], 4).approved).toBe(true);
  });

  it('rejects below the threshold or with an error comment', () => {
    expect(reviewVerdict(3, [], 4).approved).toBe(false);
    expect(reviewVerdict(5, [error], 4).approved).toBe(false);
  });
});

const HEAD = 'a'.repeat(40);

function fakeClient(replies: Record<string, unknown[]>) {
  const calls: { name: string; args: Record<string, unknown> }[] = [];
  return {
    calls,
    call<T>(name: string, args: Record<string, unknown>): Promise<T> {
      calls.push({ name, args });
      const next = replies[name]?.shift();
      if (next instanceof Error) return Promise.reject(next);
      return Promise.resolve(next as T);
    },
  };
}

const base = {
  owner: 'o',
  repo: 'r',
  prNumber: 7,
  threshold: 4,
  head: HEAD,
  defaultBranch: 'main',
  pollMs: 1,
  stillAtHead: () => Promise.resolve(true),
};

describe('resolveRepositoryId', () => {
  it('looks the id up once and caches it', async () => {
    const client = fakeClient({
      list_repositories: [{ repositories: [{ repositoryId: '99', name: 'cache/me' }] }],
    });
    expect(await resolveRepositoryId(client, 'cache/me')).toBe('99');
    expect(await resolveRepositoryId(client, 'cache/me')).toBe('99');
    expect(client.calls).toHaveLength(1);
    expect(client.calls[0]?.args).toMatchObject({ nameContains: 'cache/me' });
  });

  it('prefers the explicit id', async () => {
    const client = fakeClient({});
    expect(await resolveRepositoryId(client, 'x/y', { repositoryId: '5' })).toBe('5');
    expect(client.calls).toHaveLength(0);
  });
});

describe('reviewWithClient', () => {
  it('creates a review when none exists, then reads score and comments', async () => {
    const done = {
      id: 'rev1',
      status: 'COMPLETED',
      headCommitKey: HEAD,
      createdAt: '2026-01-01T00:00:00Z',
    };
    const client = fakeClient({
      list_repositories: [{ repositories: [{ repositoryId: '1', name: 'o/r' }] }],
      list_code_reviews: [{ items: [] }, { items: [done] }],
      create_code_review: [{ review: { id: 'rev1', status: 'PENDING' } }],
      get_code_review: [{ review: { ...done, result: { confidenceScore: 5, body: 'x' } } }],
      list_merge_request_comments: [
        { comments: [{ filePath: 'a.ts', lineStart: 1, body: 'nit', addressed: false }] },
      ],
    });
    const result = await reviewWithClient(client, base);
    expect(result).toMatchObject({ approved: true, confidence: 5, headSha: HEAD });
    expect(result.comments).toHaveLength(1);
    const byName = Object.fromEntries(client.calls.map((c) => [c.name, c.args]));
    expect(byName['list_code_reviews']).toMatchObject({ repositoryId: '1', mergeRequestKey: '7' });
    expect(byName['create_code_review']).toEqual({
      repositoryId: '1',
      changeType: 'MERGE_REQUEST',
      mergeRequestKey: '7',
      post: true,
    });
    expect(byName['get_code_review']).toEqual({ id: 'rev1' });
    expect(byName['list_merge_request_comments']).toMatchObject({
      name: 'o/r',
      remote: 'github',
      defaultBranch: 'main',
      prNumber: 7,
      createdAfter: '2026-01-01T00:00:00Z',
    });
  });

  it('falls back to the score in the body', async () => {
    const done = { id: 'r', status: 'COMPLETED', headCommitKey: HEAD };
    const client = fakeClient({
      list_code_reviews: [{ items: [done] }],
      get_code_review: [{ review: { ...done, result: { body: 'Confidence Score: 2/5' } } }],
      list_merge_request_comments: [{ comments: [] }],
    });
    const result = await reviewWithClient(client, { ...base, repositoryId: '1' });
    expect(result).toMatchObject({ approved: false, confidence: 2 });
  });

  it('ignores reviews of other commits', async () => {
    const other = { id: 'o', status: 'COMPLETED', headCommitKey: 'b'.repeat(40) };
    const client = fakeClient({
      list_code_reviews: Array.from({ length: 50 }, () => ({ items: [other] })),
      create_code_review: [{}],
    });
    await expect(
      reviewWithClient(client, { ...base, repositoryId: '1', deadlineMs: 5 }),
    ).rejects.toThrow(/did not complete/);
    expect(client.calls.some((c) => c.name === 'create_code_review')).toBe(true);
  });
});
