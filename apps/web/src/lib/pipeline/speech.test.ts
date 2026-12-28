import { describe, expect, it } from 'vitest';

import { appendTranscript } from './speech';

describe('appendTranscript', () => {
  it('starts the text with what was dictated', () => {
    expect(appendTranscript('', '  agregar un filtro ', 100)).toBe('agregar un filtro');
  });

  it('adds dictation after what is already written, one space apart', () => {
    expect(appendTranscript('Cambiar el logo  ', 'por el nuevo', 100)).toBe(
      'Cambiar el logo por el nuevo',
    );
  });

  it('ignores silence and keeps the limit', () => {
    expect(appendTranscript('Hola', '   ', 100)).toBe('Hola');
    expect(appendTranscript('abc', 'defgh', 6)).toBe('abc de');
  });
});
