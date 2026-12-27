import { describe, expect, it } from 'vitest';

import { assertPipelineBranch, repositoryPath } from './github-snapshot';

describe('repositoryPath', () => {
  it('maps a relative repository path into the sandbox workspace', () => {
    expect(repositoryPath('apps/web/src/a.ts')).toBe('/workspace/apps/web/src/a.ts');
  });

  it('rejects paths that escape or touch git internals', () => {
    for (const path of [
      '',
      '/etc/passwd',
      '../x',
      'a/../b',
      'a//b',
      './a',
      '.git/config',
      'a/.GIT/x',
      'a\nb',
    ]) {
      expect(() => repositoryPath(path)).toThrow();
    }
  });
});

describe('assertPipelineBranch', () => {
  const id = '0123abcd-1111-2222-3333-444455556666';

  it('accepts the branch assigned to the request', () => {
    expect(() => assertPipelineBranch('pipeline/req-0123abcd', id)).not.toThrow();
  });

  it('rejects another request branch, main, or a malformed id', () => {
    expect(() => assertPipelineBranch('pipeline/req-ffffffff', id)).toThrow();
    expect(() => assertPipelineBranch('main', id)).toThrow();
    expect(() => assertPipelineBranch('pipeline/req-0123abcd', 'not-a-uuid')).toThrow();
    expect(() => assertPipelineBranch('-x/req-0123abcd', id)).toThrow();
  });
});
