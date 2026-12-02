import { describe, expect, it } from 'vitest';

import { applyEdits, isLockfile, lockfileToPublish } from './edits';

const block = (search: string, replace: string) =>
  `<<<<<<< SEARCH\n${search}\n=======\n${replace}\n>>>>>>> REPLACE`;

describe('applyEdits', () => {
  const file = 'a\nb\nc\nd\n';

  it('replaces a block that matches once', () => {
    expect(applyEdits(file, block('b\nc', 'B\nC'))).toEqual({
      content: 'a\nB\nC\nd\n',
      applied: 1,
      failed: 0,
    });
  });

  it('applies several blocks in order', () => {
    const result = applyEdits(file, `${block('a', 'A')}\n\n${block('d', 'D\nE')}`);
    expect(result.content).toBe('A\nb\nc\nD\nE\n');
    expect(result.applied).toBe(2);
  });

  it('leaves the file alone when the search text is missing', () => {
    expect(applyEdits(file, block('zz', 'x'))).toEqual({ content: file, applied: 0, failed: 1 });
  });

  it('does not apply an ambiguous block', () => {
    expect(applyEdits('x\nx\n', block('x', 'y')).failed).toBe(1);
  });
});

describe('isLockfile', () => {
  it('recognises lockfiles at any depth', () => {
    expect(isLockfile('pnpm-lock.yaml')).toBe(true);
    expect(isLockfile('apps/web/package-lock.json')).toBe(true);
    expect(isLockfile('package.json')).toBe(false);
  });
});

describe('lockfileToPublish', () => {
  it('publishes the regenerated lockfile when a manifest changed', () => {
    expect(lockfileToPublish(['apps/web/package.json'], 'old', 'new')).toEqual({
      path: 'pnpm-lock.yaml',
      content: 'new',
    });
  });

  it('ignores a rewrite when no manifest changed', () => {
    expect(lockfileToPublish(['src/a.ts'], 'old', 'new')).toBeNull();
  });

  it('ignores an unchanged or missing lockfile', () => {
    expect(lockfileToPublish(['package.json'], 'same', 'same')).toBeNull();
    expect(lockfileToPublish(['package.json'], 'old', null)).toBeNull();
  });
});
