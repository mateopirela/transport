import { describe, expect, it } from 'vitest';

import { UNIT_TYPES } from '../enums';
import * as catalogs from './catalogs';
import { toOptions, unitTypeLabels } from './catalogs';
import * as managerCompany from './manager-company';

function collectStrings(value: unknown): string[] {
  if (typeof value === 'string') return [value];
  if (value && typeof value === 'object') {
    return Object.values(value as Record<string, unknown>).flatMap(collectStrings);
  }
  return [];
}

describe('catalog labels', () => {
  it('has a non-empty Spanish label for every value', () => {
    const records = Object.entries(catalogs).filter(([name]) => name.endsWith('Labels'));
    expect(records.length).toBeGreaterThan(10);
    for (const [, labels] of records) {
      for (const label of Object.values(labels as Record<string, string>)) {
        expect(label.trim()).not.toBe('');
      }
    }
  });

  it('includes the unit types from the plan', () => {
    const labels = Object.values(unitTypeLabels);
    for (const expected of ['Caja seca', 'Plataforma', 'Tolva', 'Redilas', 'Camioneta 3.5 t']) {
      expect(labels).toContain(expected);
    }
  });

  it('has non-empty company form placeholder examples', () => {
    const groups = Object.entries(managerCompany).filter(([name]) =>
      name.toLowerCase().endsWith('placeholders'),
    );
    expect(groups.length).toBeGreaterThan(0);
    const strings = groups.flatMap(([, group]) => collectStrings(group));
    expect(strings.length).toBeGreaterThan(0);
    for (const text of strings) {
      expect(text.trim()).not.toBe('');
    }
    expect(strings).toContain('U.O 1 pago por viaje');
  });

  it('builds select options in enum order', () => {
    const options = toOptions(UNIT_TYPES, unitTypeLabels);
    expect(options).toHaveLength(UNIT_TYPES.length);
    expect(options[0]).toEqual({ value: 'dry_van', label: 'Caja seca' });
  });
});
