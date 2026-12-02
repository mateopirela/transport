import { describe, expect, it } from 'vitest';

import { confidenceScore, reviewVerdict, toReviewComments } from './greptile';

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
