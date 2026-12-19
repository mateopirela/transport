import { describe, expect, it } from 'vitest';

import { encodeCursor, parseCursor } from './activity-cursor';

const id = '11111111-1111-4111-8111-111111111111';
const at = '2026-12-18T10:00:00.123456+00:00';

describe('activity cursor', () => {
  it('survives a round trip', () => {
    expect(parseCursor(encodeCursor({ at, id }))).toEqual({ at, id });
  });
  it('refuses what is not a cursor', () => {
    for (const value of [
      undefined,
      '',
      'x',
      `${at}|`,
      `|${id}`,
      `${at}|nope`,
      `not a date|${id}`,
      `${at}|${id}|extra`,
    ]) {
      expect(parseCursor(value)).toBeNull();
    }
  });
});
