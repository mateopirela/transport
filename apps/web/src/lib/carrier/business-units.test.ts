import { describe, expect, it } from 'vitest';

import {
  impliedBusinessUnitId,
  operableBusinessUnits,
  resolveFleetUnitFilter,
  visibleUnitName,
} from './business-units';

const CORRIDOR = {
  id: '00000000-0000-4000-8000-000000000001',
  name: 'Corredor MTY–GDL',
  isDefault: false,
};
const REGIONAL = {
  id: '00000000-0000-4000-8000-000000000002',
  name: 'Regional Monterrey',
  isDefault: false,
};
const INTERNAL = { id: '00000000-0000-4000-8000-000000000003', name: 'Principal', isDefault: true };

describe('operableBusinessUnits', () => {
  it('lists every operable unit sorted by name', () => {
    const units = operableBusinessUnits([REGIONAL, CORRIDOR]);
    expect(units.operable.map((u) => u.name)).toEqual([CORRIDOR.name, REGIONAL.name]);
    expect(units.ids).toEqual([CORRIDOR.id, REGIONAL.id]);
    expect(units.visible).toHaveLength(2);
  });

  it('reads by the internal unit but never names it', () => {
    const units = operableBusinessUnits([INTERNAL]);
    expect(units.ids).toEqual([INTERNAL.id]);
    expect(units.visible).toEqual([]);
    expect(visibleUnitName(units, INTERNAL.id)).toBeNull();
  });

  it('leaves a Coordinador without units with nothing to show', () => {
    const units = operableBusinessUnits([]);
    expect(units.ids).toEqual([]);
    expect(impliedBusinessUnitId(units)).toBeNull();
  });
});

describe('resolveFleetUnitFilter', () => {
  const units = operableBusinessUnits([CORRIDOR, REGIONAL]);

  it('lists everything the viewer operates without a parameter', () => {
    expect(resolveFleetUnitFilter(units, undefined)).toEqual({
      selected: null,
      ids: [CORRIDOR.id, REGIONAL.id],
    });
  });

  it('narrows to a unit the viewer operates', () => {
    const filter = resolveFleetUnitFilter(units, REGIONAL.id);
    expect(filter.selected).toEqual(REGIONAL);
    expect(filter.ids).toEqual([REGIONAL.id]);
    expect(resolveFleetUnitFilter(units, [CORRIDOR.id, REGIONAL.id]).ids).toEqual([CORRIDOR.id]);
  });

  it('ignores a unit that is not theirs, a malformed value and the internal unit', () => {
    const own = operableBusinessUnits([CORRIDOR]);
    expect(resolveFleetUnitFilter(own, REGIONAL.id)).toEqual({
      selected: null,
      ids: [CORRIDOR.id],
    });
    expect(resolveFleetUnitFilter(own, '../admin').ids).toEqual([CORRIDOR.id]);
    expect(resolveFleetUnitFilter(own, 'all').selected).toBeNull();
    const internal = operableBusinessUnits([INTERNAL]);
    expect(resolveFleetUnitFilter(internal, INTERNAL.id).selected).toBeNull();
    expect(resolveFleetUnitFilter(operableBusinessUnits([]), CORRIDOR.id).ids).toEqual([]);
  });
});

describe('impliedBusinessUnitId', () => {
  it('is the only unit the viewer operates, internal or not', () => {
    expect(impliedBusinessUnitId(operableBusinessUnits([INTERNAL]))).toBe(INTERNAL.id);
    expect(impliedBusinessUnitId(operableBusinessUnits([CORRIDOR]))).toBe(CORRIDOR.id);
  });

  it('is null when there are several to choose from', () => {
    expect(impliedBusinessUnitId(operableBusinessUnits([CORRIDOR, REGIONAL]))).toBeNull();
  });
});
