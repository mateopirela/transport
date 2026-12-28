import { describe, expect, it } from 'vitest';

import { planOutputSchema } from './schema';

const plan = {
  files: [
    { path: 'apps/web/src/a.ts', action: 'modify', description: 'Change a' },
    { path: 'apps/web/src/b.ts', action: 'create', description: 'Add b' },
  ],
  approach: 'Do the thing',
  complexity: 'low',
  risks: [],
};

describe('planOutputSchema', () => {
  it('accepts a plan and counts its files as estimatedChanges', () => {
    const parsed = planOutputSchema.parse(plan);
    expect(parsed.estimatedChanges).toBe(2);
    expect(parsed.files[1]?.action).toBe('create');
  });

  it('recomputes estimatedChanges instead of trusting the model', () => {
    expect(planOutputSchema.parse({ ...plan, estimatedChanges: 99 }).estimatedChanges).toBe(2);
  });

  it('rejects a plan without files', () => {
    expect(planOutputSchema.safeParse({ ...plan, files: [] }).success).toBe(false);
  });

  it('rejects malformed files and fields', () => {
    const bad = [
      { ...plan, files: [{ path: '', action: 'modify', description: 'x' }] },
      { ...plan, files: [{ path: 'a.ts', action: 'rename', description: 'x' }] },
      { ...plan, files: [{ path: 'a.ts', action: 'modify', description: '' }] },
      { ...plan, approach: '' },
      { ...plan, complexity: 'huge' },
      { ...plan, risks: 'none' },
    ];
    for (const input of bad) expect(planOutputSchema.safeParse(input).success).toBe(false);
  });
});
