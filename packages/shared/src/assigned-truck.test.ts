import { describe, expect, it } from 'vitest';

import { assignedTruckLines, type AssignedTruck } from './assigned-truck';

const truck: AssignedTruck = {
  truck_type: 'fifth_wheel',
  body_type: 'dry_van',
  body_length_ft: 53,
  double_trailer: false,
  plate: '82UR4C',
  carrier_name: 'Transportes Regios del Norte',
  operator_name: 'Raúl Garza',
  has_camera: true,
  has_gps: false,
};
const values = (over: Partial<AssignedTruck> = {}) =>
  Object.fromEntries(assignedTruckLines({ ...truck, ...over }).map((l) => [l.key, l.value]));

describe('the truck assigned to a client trip (N5)', () => {
  it('says the seven facts JP asked for, in his order', () => {
    expect(assignedTruckLines(truck).map((l) => l.key)).toEqual([
      'type',
      'size',
      'plate',
      'carrier',
      'operator',
      'camera',
      'gps',
    ]);
    expect(values()).toEqual({
      type: 'Quinta rueda · Caja seca',
      size: '53 pies',
      plate: '82UR4C',
      carrier: 'Transportes Regios del Norte',
      operator: 'Raúl Garza',
      camera: 'Sí',
      gps: 'No',
    });
  });

  it('says the length is of each trailer of a full', () => {
    expect(values({ double_trailer: true, body_length_ft: 40 }).size).toBe(
      'Full, dos remolques de 40 pies',
    );
    expect(values({ double_trailer: true, body_length_ft: null }).size).toBe(
      'Full (dos remolques)',
    );
  });

  it('leaves blank what a unit from before N1 does not have, never "No"', () => {
    const old = {
      truck_type: 'other',
      body_type: null,
      body_length_ft: null,
      double_trailer: null,
      has_camera: null,
      has_gps: null,
    } as const;
    expect(values(old)).toMatchObject({ type: null, size: null, camera: null, gps: null });
    expect(values({ ...old, truck_type: 'rabon' }).type).toBe('Rabón');
    expect(values({ ...old, body_type: 'flatbed' }).type).toBe('Plataforma');
  });
});
