import { describe, expect, it } from 'vitest';

import {
  ALL_BUSINESS_UNITS,
  businessUnitFilters,
  FLEET_SECTION_PARAMS,
  fleetSection,
  fleetSectionsFor,
  inBusinessUnit,
} from './fleet-view';

const row = (id: string, businessUnitId: string, businessUnitName: string | null) => ({
  id,
  businessUnitId,
  businessUnitName,
});

describe('the sections of Flota (T3, D52)', () => {
  it('gives the Gerente the units, the operators and the coordinators', () => {
    expect(fleetSectionsFor(true)).toEqual(['units', 'operators', 'coordinators']);
  });

  it('gives a Coordinador the units and the operators only', () => {
    expect(fleetSectionsFor(false)).toEqual(['units', 'operators']);
  });

  it('opens the section a link asks for', () => {
    expect(fleetSection(FLEET_SECTION_PARAMS.operators, false)).toBe('operators');
    expect(fleetSection(FLEET_SECTION_PARAMS.coordinators, true)).toBe('coordinators');
    expect(fleetSection(FLEET_SECTION_PARAMS.units, true)).toBe('units');
  });

  it('opens the units for anything else', () => {
    for (const param of [undefined, '', 'operators', ['operadores'], 3]) {
      expect(fleetSection(param, true)).toBe('units');
    }
  });

  it('never opens the coordinators for someone who is not the Gerente', () => {
    expect(fleetSection(FLEET_SECTION_PARAMS.coordinators, false)).toBe('units');
  });
});

describe('the business unit filter of Flota (D19-E2)', () => {
  it('lists the named business units of the rows, by name', () => {
    expect(
      businessUnitFilters([
        row('1', 'b', 'Regional Monterrey'),
        row('2', 'a', 'Corredor MTY–GDL'),
        row('3', 'b', 'Regional Monterrey'),
      ]),
    ).toEqual([
      { id: 'a', name: 'Corredor MTY–GDL' },
      { id: 'b', name: 'Regional Monterrey' },
    ]);
  });

  it('is not shown with a single business unit: there is nothing to choose', () => {
    expect(businessUnitFilters([row('1', 'a', 'Bajío'), row('2', 'a', 'Bajío')])).toEqual([]);
  });

  it('never offers the internal unit of a company that registered none (D19-E1)', () => {
    expect(businessUnitFilters([row('1', 'internal', null), row('2', 'internal', null)])).toEqual(
      [],
    );
    expect(businessUnitFilters([row('1', 'internal', null), row('2', 'a', 'Bajío')])).toEqual([]);
  });

  const rows = [row('1', 'a', 'Bajío'), row('2', 'b', 'Norte'), row('3', 'a', 'Bajío')];
  const filters = businessUnitFilters(rows);

  it('shows everything under "Todas"', () => {
    expect(inBusinessUnit(rows, ALL_BUSINESS_UNITS, filters)).toEqual(rows);
  });

  it('narrows the rows to the chosen business unit', () => {
    expect(inBusinessUnit(rows, 'a', filters).map((r) => r.id)).toEqual(['1', '3']);
  });

  it('shows everything when the chosen unit is no longer there', () => {
    expect(inBusinessUnit(rows, 'archived', filters)).toEqual(rows);
  });
});
