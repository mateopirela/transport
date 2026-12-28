import { describe, expect, it } from 'vitest';

import { loadMatchingCopy } from './load-matching';

const { assign, carrier, logistics } = loadMatchingCopy;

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

  it('names what does not match of a unit (Y4)', () => {
    expect(assign.tag(['truck_type', 'length', 'weight'])).toBe(
      'No cumple: tipo de camión, tamaño y capacidad de carga',
    );
    expect(assign.refused(['volume'])).toContain('lo que pide la carga: volumen. Elige otra');
    // Nothing to name, or something this version does not know.
    for (const conflicts of [[], ['something_new']]) {
      expect(assign.tag(conflicts)).toBe('No cumple con la carga');
      expect(assign.refused(conflicts)).toContain('lo que pide la carga. Elige otra');
    }
  });

  it('counts the carriers a load reaches', () => {
    expect(logistics.count(0, 4)).toBe('0 de 4 transportistas');
    expect(logistics.count(1, 1)).toBe('1 de 1 transportista');
    expect(logistics.incomplete(1)).toMatch(/^1 la ve /);
    expect(logistics.incomplete(3)).toMatch(/^3 la ven /);
  });
});
