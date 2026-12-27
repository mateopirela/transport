import { describe, expect, it } from 'vitest';

import { loadMatchingCopy } from './load-matching';

const { carrier, logistics } = loadMatchingCopy;

describe('loadMatchingCopy', () => {
  it('names what is missing of a unit', () => {
    expect(carrier.body(['length'])).toContain('Falta registrar: tamaño.');
    expect(carrier.body(['length', 'axles'])).toContain('tamaño y configuración de ejes.');
    expect(carrier.body(['truck_type', 'length', 'axles'])).toContain(
      'tipo de camión, tamaño y configuración de ejes.',
    );
  });

  it('asks only for the trailer while it is not registered', () => {
    const text = carrier.body(['trailer', 'double_trailer', 'axles']);
    expect(text).toContain('no su remolque');
    expect(text).not.toContain('ejes');
  });

  it('leaves out what this version does not know', () => {
    expect(carrier.body(['something_new'])).not.toMatch(/Falta registrar|undefined/);
    expect(carrier.body(['something_new', 'length'])).toContain('Falta registrar: tamaño.');
  });

  it('counts the carriers a load reaches', () => {
    expect(logistics.count(0, 4)).toBe('0 de 4 transportistas');
    expect(logistics.count(1, 1)).toBe('1 de 1 transportista');
    expect(logistics.incomplete(1)).toMatch(/^1 la ve /);
    expect(logistics.incomplete(3)).toMatch(/^3 la ven /);
  });
});
