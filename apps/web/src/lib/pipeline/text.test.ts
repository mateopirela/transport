import { describe, expect, it } from 'vitest';

import { truncate } from './text';

describe('truncate', () => {
  it('keeps text within the limit', () => {
    expect(truncate('Cambiar el logo', 15)).toBe('Cambiar el logo');
  });

  it('cuts longer text without a trailing space', () => {
    expect(truncate('Cambiar el logo del menú', 11)).toBe('Cambiar el…');
  });
});
