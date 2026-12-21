import { describe, expect, it } from 'vitest';

import {
  hasTruckFilters,
  isTrucksView,
  parseTruckFilters,
  truckFilterParams,
  TRUCK_LOCATION_MAX,
} from './trucks';

describe('parseTruckFilters', () => {
  it('reads a unit type and a location', () => {
    expect(parseTruckFilters({ tipo: 'dry_van', ubicacion: ' Monterrey ' })).toEqual({
      unitType: 'dry_van',
      location: 'Monterrey',
    });
  });

  it('ignores a unit type that does not exist', () => {
    expect(parseTruckFilters({ tipo: 'spaceship' }).unitType).toBeNull();
    expect(parseTruckFilters({ tipo: ['flatbed', 'tanker'] }).unitType).toBe('flatbed');
  });

  it('drops a blank location and cuts a long one', () => {
    expect(parseTruckFilters({ ubicacion: '   ' }).location).toBeNull();
    expect(parseTruckFilters({ ubicacion: 'x'.repeat(500) }).location).toHaveLength(
      TRUCK_LOCATION_MAX,
    );
  });
});

describe('truck filters as parameters', () => {
  it('leaves out what is not set', () => {
    expect(truckFilterParams({ unitType: null, location: null })).toEqual({});
    expect(hasTruckFilters({ unitType: null, location: null })).toBe(false);
  });

  it('round-trips', () => {
    const filters = parseTruckFilters({ tipo: 'tanker', ubicacion: 'Jalisco' });
    expect(truckFilterParams(filters)).toEqual({ tipo: 'tanker', ubicacion: 'Jalisco' });
    expect(hasTruckFilters(filters)).toBe(true);
  });
});

describe('isTrucksView', () => {
  it('is only the trucks value', () => {
    expect(isTrucksView({ vista: 'camiones' })).toBe(true);
    expect(isTrucksView({ vista: 'otra' })).toBe(false);
    expect(isTrucksView({})).toBe(false);
  });
});
