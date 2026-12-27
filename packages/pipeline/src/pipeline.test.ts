import { describe, expect, it } from 'vitest';

import { createRequestSchema } from './schema';
import { isTerminal, validateTransition, VALID_TRANSITIONS } from './steps';
import { PIPELINE_STATUSES } from './types';

describe('createRequestSchema', () => {
  it('accepts a trimmed description and a known priority', () => {
    const parsed = createRequestSchema.parse({
      description: '  Cambiar el logo  ',
      priority: 'high',
    });
    expect(parsed).toEqual({ description: 'Cambiar el logo', priority: 'high' });
  });

  it('rejects short descriptions and unknown priorities', () => {
    expect(createRequestSchema.safeParse({ description: 'corto', priority: 'low' }).success).toBe(
      false,
    );
    expect(
      createRequestSchema.safeParse({ description: 'Una descripción válida', priority: 'normal' })
        .success,
    ).toBe(false);
  });
});

describe('pipeline state machine', () => {
  it('covers every status', () => {
    expect([...VALID_TRANSITIONS.keys()].sort()).toEqual([...PIPELINE_STATUSES].sort());
  });

  it('allows the happy path and the fix loop', () => {
    expect(validateTransition('pending', 'planning')).toBe(true);
    expect(validateTransition('reviewing', 'fixing')).toBe(true);
    expect(validateTransition('fixing', 'coded')).toBe(true);
    expect(validateTransition('notified', 'merged')).toBe(true);
  });

  it('refuses skips and moves out of terminal states', () => {
    expect(validateTransition('pending', 'coding')).toBe(false);
    expect(validateTransition('merged', 'pending')).toBe(false);
    expect(isTerminal('cancelled')).toBe(true);
    expect(isTerminal('reviewing')).toBe(false);
  });
});
