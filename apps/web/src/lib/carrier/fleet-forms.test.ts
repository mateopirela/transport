import { fleetCopy, operatorDraftSchema, vehicleFormSchema } from '@transport/shared';
import { describe, expect, it } from 'vitest';

import {
  NO_TRUCK,
  operatorFormValues,
  operatorSchemaInput,
  parseFleetFlash,
  parseNumberInput,
  parseOperatorTruck,
  truckName,
  trucksByOperator,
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

describe('parseOperatorTruck', () => {
  const operatorId = '5eed0003-0000-4000-8000-000000000001';
  const otherId = '5eed0003-0000-4000-8000-000000000002';
  const vehicleId = '5eed0004-0000-4000-8000-000000000001';

  it('reads the truck to give', () => {
    expect(parseOperatorTruck({ operatorId, vehicleId })).toEqual({
      ok: true,
      operatorId,
      vehicleId,
      replacesId: null,
    });
  });

  it('reads who the user agreed to take it from', () => {
    expect(parseOperatorTruck({ operatorId, vehicleId, replacesId: otherId })).toMatchObject({
      vehicleId,
      replacesId: otherId,
    });
    // A checkbox without its value confirms nothing.
    expect(parseOperatorTruck({ operatorId, vehicleId, replacesId: 'on' })).toMatchObject({
      replacesId: null,
    });
  });

  it('removes the truck only when asked to', () => {
    expect(parseOperatorTruck({ operatorId, vehicleId: NO_TRUCK })).toEqual({
      ok: true,
      operatorId,
      vehicleId: null,
      replacesId: null,
    });
    expect(parseOperatorTruck({ operatorId })).toEqual({ ok: false, invalid: 'truck' });
    expect(parseOperatorTruck({ operatorId, vehicleId: 'x' })).toEqual({
      ok: false,
      invalid: 'truck',
    });
  });

  it('refuses a missing or malformed operator', () => {
    expect(parseOperatorTruck({ vehicleId })).toEqual({ ok: false, invalid: 'operator' });
    expect(parseOperatorTruck({ operatorId: 'x', vehicleId: NO_TRUCK })).toEqual({
      ok: false,
      invalid: 'operator',
    });
  });
});

describe('trucksByOperator', () => {
  const row = (
    id: string,
    unit: string,
    operator: string | null,
    number: string | null = null,
  ) => ({
    id,
    plate: `PL${id}`,
    fleet_number: number,
    business_unit_id: unit,
    current_operator_id: operator,
  });

  it('names a truck by its plate and fleet number', () => {
    expect(truckName({ plate: '41AK7F', fleet_number: 'TRN-01' })).toBe('41AK7F · TRN-01');
    expect(truckName({ plate: '41AK7F', fleet_number: null })).toBe('41AK7F');
  });

  it('groups the trucks by business unit and by who drives them', () => {
    const { ofBusinessUnit, ofOperator } = trucksByOperator(
      [
        row('1', 'north', 'pedro', 'N-1'),
        row('2', 'south', null),
        row('3', 'north', 'raul'),
        row('4', 'north', 'pedro'),
      ],
      new Map([['pedro', 'Pedro López']]),
    );
    const pedro = { id: 'pedro', name: 'Pedro López' };
    expect(ofBusinessUnit.get('north')).toEqual([
      { id: '1', name: 'PL1 · N-1', holder: pedro },
      {
        id: '3',
        name: 'PL3',
        holder: { id: 'raul', name: fleetCopy.operators.truck.anotherOperator },
      },
      { id: '4', name: 'PL4', holder: pedro },
    ]);
    expect(ofBusinessUnit.get('south')).toEqual([{ id: '2', name: 'PL2', holder: null }]);
    expect(ofOperator.get('pedro')?.map((t) => t.id)).toEqual(['1', '4']);
    expect(ofOperator.get('nobody')).toBeUndefined();
  });
});
