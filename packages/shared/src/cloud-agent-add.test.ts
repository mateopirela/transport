import { describe, expect, it } from 'vitest';

import { add } from './cloud-agent-add';

describe('add', () => {
  it('adds two numbers', () => {
    expect(add(1, 2)).toBe(3);
  });
});
