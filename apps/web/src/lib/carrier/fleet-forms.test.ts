import { operatorDraftSchema, vehicleFormSchema } from '@transport/shared';
import { describe, expect, it } from 'vitest';

import {
  operatorFormValues,
  operatorSchemaInput,
  parseFleetFlash,
  parseOperatorTruckAssignment,
  parseNumberInput,
  vehicleFormValues,
  vehicleSchemaInput,
} from './fleet-forms';

describe('parseNumberInput', () => {
  it('reads numbers typed with separators and rejects garbage', () => {
    expect(parseNumberInput('28,000')).toBe(28000);
    expect(parseNumberInput(' 85.5 ')).toBe(85.5);
    expect(parseNumberInput('')).toBeUndefined();
    expect(parseNumberInput(undefined)).toBeUndefined();
    expect(parseNumberInput('abc')).toBeNaN();
  });
});

describe('vehicleSchemaInput', () => {
  it('builds a trailer the schema accepts', () => {
    const parsed = vehicleFormSchema.safeParse(
      vehicleSchemaInput(
        {
          truck: 'fifth_wheel',
          plate: 'ab-123 cd',
          fleetNumber: 'CS53-02',
          modelYear: '2021',
          bodyType: 'dry_van',
          bodyLength: '53',
          capacityTons: '28',
          doubleTrailer: 'no',
          axleConfiguration: 'T3-S2',
          hasCamera: 'yes',
          hasGps: 'no',
          capacityM3: '85',
        },
        ['tarp'],
      ),
    );
    expect(parsed.success).toBe(true);
    expect(parsed.data).toMatchObject({
      kind: 'trailer',
      plate: 'AB123CD',
      capacityKg: 28000,
      features: ['tarp'],
    });
  });

  it('drops the body, capacity and features of a tractor', () => {
    const input = vehicleSchemaInput(
      {
        truck: 'tractor',
        plate: 'XY1234',
        bodyType: 'dry_van',
        capacityTons: '1',
        doubleTrailer: 'no',
        axleConfiguration: 'T3-S2',
        hasCamera: 'no',
        hasGps: 'yes',
      },
      ['tarp'],
    );
    expect(input.bodyType).toBeUndefined();
    expect(input.capacityKg).toBeUndefined();
    expect(input.features).toEqual([]);
    expect(vehicleFormSchema.safeParse(input).success).toBe(true);
  });

  it('reads the real dimensions, the lengths in meters (X6)', () => {
    const typed = {
      heightM: '4.15',
      widthM: '2.6',
      lengthM: '12.05',
      tareKg: '9,100',
      maxGrossKg: '',
    };
    expect(vehicleSchemaInput({ truck: 'tractor', ...typed }, [])).toMatchObject({
      heightCm: 415,
      widthCm: 260,
      lengthCm: 1205,
      tareKg: 9100,
      maxGrossKg: undefined,
    });
  });

  it('reports a missing capacity on a rigid truck', () => {
    const parsed = vehicleFormSchema.safeParse(
      vehicleSchemaInput(
        {
          truck: 'torton',
          plate: 'XY1234',
          axleConfiguration: 'C3-10',
          hasCamera: 'no',
          hasGps: 'no',
        },
        [],
      ),
    );
    expect(parsed.success).toBe(false);
    expect(parsed.error?.issues.map((i) => i.path.join('.'))).toContain('capacityKg');
  });
});

describe('vehicleFormValues', () => {
  it('turns a row into the form values, blank when null', () => {
    expect(
      vehicleFormValues({
        kind: 'rigid',
        plate: '25AP8K',
        fleet_number: null,
        model_year: 2019,
        truck_type: 'torton',
        body_type: 'stake_bed',
        body_length_ft: 24,
        double_trailer: false,
        axle_configuration: 'C3-10',
        has_camera: null,
        has_gps: true,
        capacity_kg: 14000,
        capacity_m3: null,
        axle_count: 3,
        height_cm: 415,
        width_cm: null,
        length_cm: 1205,
        tare_kg: 9100,
        max_gross_kg: null,
      }),
    ).toEqual({
      truck: 'torton',
      bodyType: 'stake_bed',
      bodyLength: 'other',
      bodyLengthOther: '24',
      doubleTrailer: 'no',
      axleConfiguration: 'C3-10',
      axleCount: '',
      hasCamera: '',
      hasGps: 'yes',
      plate: '25AP8K',
      fleetNumber: '',
      modelYear: '2019',
      capacityTons: '14',
      capacityM3: '',
      heightM: '4.15',
      widthM: '',
      lengthM: '12.05',
      tareKg: '9100',
      maxGrossKg: '',
    });
  });
});

describe('operator form', () => {
  it('round-trips a row through the draft schema', () => {
    const values = operatorFormValues({
      full_name: 'Pedro López',
      email: 'pedro@demo.test',
      phone: null,
      license_number: 'nl 123',
      license_type: 'E',
      license_expires_on: '2099-01-01',
    });
    expect(values.phone).toBe('');
    const parsed = operatorDraftSchema.safeParse(operatorSchemaInput(values));
    expect(parsed.success).toBe(true);
    expect(parsed.data).toMatchObject({ licenseNumber: 'NL123', licenseType: 'E' });
  });

  it('leaves the optional license fields out when blank', () => {
    const cases: Record<string, string>[] = [
      { fullName: 'Ana', email: 'ana@demo.test', licenseType: '' },
      { fullName: 'Ana', email: 'ana@demo.test' },
    ];
    for (const entries of cases) {
      const parsed = operatorDraftSchema.safeParse(operatorSchemaInput(entries));
      expect(parsed.success).toBe(true);
      expect(parsed.data?.licenseType).toBeUndefined();
    }
  });
});

describe('parseFleetFlash', () => {
  it('reads the add, archive and release flashes', () => {
    expect(parseFleetFlash('alta')).toBe('alta');
    expect(parseFleetFlash('baja')).toBe('baja');
    expect(parseFleetFlash('liberada')).toBe('liberada');
  });

  it('takes the first value of a repeated parameter', () => {
    expect(parseFleetFlash(['baja', 'alta'])).toBe('baja');
    expect(parseFleetFlash(['otro', 'alta'])).toBeNull();
  });

  it('ignores missing and unsupported values', () => {
    expect(parseFleetFlash(undefined)).toBeNull();
    expect(parseFleetFlash([])).toBeNull();
    expect(parseFleetFlash('')).toBeNull();
    expect(parseFleetFlash('ALTA')).toBeNull();
    expect(parseFleetFlash('<script>')).toBeNull();
  });
});

describe('parseOperatorTruckAssignment', () => {
  const operatorId = '3f2b8c1e-5a47-4d0e-9b6a-1c2d3e4f5a6b';
  const vehicleId = '9d8c7b6a-5e4f-4a3b-8c2d-1e0f9a8b7c6d';

  it('accepts an operator and a vehicle', () => {
    expect(parseOperatorTruckAssignment({ operatorId, vehicleId })).toEqual({
      ok: true,
      operatorId,
      vehicleId,
    });
  });

  it('treats an empty or missing vehicle as unassign', () => {
    expect(parseOperatorTruckAssignment({ operatorId, vehicleId: '' })).toEqual({
      ok: true,
      operatorId,
      vehicleId: null,
    });
    expect(parseOperatorTruckAssignment({ operatorId })).toEqual({
      ok: true,
      operatorId,
      vehicleId: null,
    });
  });

  it('rejects a missing or invalid operator id', () => {
    expect(parseOperatorTruckAssignment({ vehicleId }).ok).toBe(false);
    expect(parseOperatorTruckAssignment({ operatorId: '', vehicleId }).ok).toBe(false);
    expect(parseOperatorTruckAssignment({ operatorId: 'not-a-uuid', vehicleId }).ok).toBe(false);
  });

  it('rejects an invalid vehicle id', () => {
    expect(parseOperatorTruckAssignment({ operatorId, vehicleId: 'not-a-uuid' }).ok).toBe(false);
    expect(parseOperatorTruckAssignment({ operatorId, vehicleId: "1'; drop table" }).ok).toBe(
      false,
    );
  });
});
