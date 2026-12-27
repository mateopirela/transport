import {
  documentGateCopy,
  fleetErrorCopy,
  mobileErrorCopy,
  vehicleFormSchema,
} from '@transport/shared';
import { describe, expect, it } from 'vitest';

import { fleetErrorMessage } from './fleet-errors';
import {
  EMPTY_VEHICLE_FORM,
  parseNumberInput,
  photoResize,
  toggleItem,
  vehicleColumns,
  vehicleFormFromRow,
  vehicleSchemaInput,
} from './fleet-forms';
import { validateForm } from './forms';

describe('parseNumberInput', () => {
  it('reads blanks as undefined, thousands separators and decimals', () => {
    expect(parseNumberInput('  ')).toBeUndefined();
    expect(parseNumberInput('30,000')).toBe(30000);
    expect(parseNumberInput('72.5')).toBe(72.5);
  });

  it('turns garbage into NaN so the schema rejects it', () => {
    expect(parseNumberInput('12a')).toBeNaN();
    expect(parseNumberInput('-5')).toBeNaN();
  });
});

describe('vehicle form', () => {
  it('validates a trailer and maps it to columns', () => {
    const parsed = validateForm(
      vehicleFormSchema,
      vehicleSchemaInput({
        ...EMPTY_VEHICLE_FORM,
        plate: 'abc-12-34',
        bodyType: 'dry_van',
        bodyLength: '53',
        capacityTons: '30',
        doubleTrailer: 'no',
        axleConfiguration: 'T3-S2',
        hasCamera: 'yes',
        hasGps: 'no',
        features: ['tarp'],
      }),
    );
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(vehicleColumns(parsed.data)).toEqual({
      plate: 'ABC1234',
      fleet_number: null,
      model_year: null,
      unit_type: 'dry_van',
      capacity_kg: 30000,
      capacity_m3: null,
      features: ['tarp'],
      truck_type: 'fifth_wheel',
      body_type: 'dry_van',
      body_length_ft: 53,
      double_trailer: false,
      axle_configuration: 'T3-S2',
      axle_count: 5,
      has_camera: true,
      has_gps: false,
      height_cm: null,
      width_cm: null,
      length_cm: null,
      tare_kg: null,
      max_gross_kg: null,
    });
  });

  it('reads the real dimensions, the lengths in meters (X6)', () => {
    const typed = {
      heightM: '4.15',
      widthM: '2.6',
      lengthM: '12.05',
      tareKg: '9,100',
      maxGrossKg: '',
    };
    expect(vehicleSchemaInput({ ...EMPTY_VEHICLE_FORM, ...typed })).toMatchObject({
      heightCm: 415,
      widthCm: 260,
      lengthCm: 1205,
      tareKg: 9100,
      maxGrossKg: undefined,
    });
  });

  it('drops body and capacity typed before switching to a tractor', () => {
    const input = vehicleSchemaInput({
      ...EMPTY_VEHICLE_FORM,
      truck: 'tractor',
      plate: 'TRC1234',
      bodyType: 'dry_van',
      bodyLength: '53',
      capacityTons: '30',
      doubleTrailer: 'yes',
      axleConfiguration: 'T3-S2-R4',
      hasCamera: 'no',
      hasGps: 'no',
    });
    expect(input).toMatchObject({
      bodyType: undefined,
      bodyLengthFt: undefined,
      capacityKg: undefined,
    });
    expect(validateForm(vehicleFormSchema, input).ok).toBe(true);
  });

  it('reports missing capacity on a rigid truck', () => {
    const parsed = validateForm(
      vehicleFormSchema,
      vehicleSchemaInput({
        ...EMPTY_VEHICLE_FORM,
        truck: 'torton',
        plate: 'RIG1234',
        axleConfiguration: 'C3-10',
        hasCamera: 'no',
        hasGps: 'no',
      }),
    );
    expect(parsed.ok).toBe(false);
    if (!parsed.ok) expect(parsed.errors.capacityKg).toBeDefined();
  });

  it('round-trips a stored row into the form', () => {
    expect(
      vehicleFormFromRow({
        id: 'v1',
        kind: 'rigid',
        plate: 'RIG1234',
        fleet_number: null,
        model_year: 2020,
        unit_type: 'torton',
        truck_type: 'torton',
        body_type: 'stake_bed',
        body_length_ft: 24,
        double_trailer: false,
        axle_configuration: 'C3-10',
        has_camera: null,
        has_gps: true,
        capacity_kg: 12000,
        capacity_m3: 45.5,
        features: [],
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
      plate: 'RIG1234',
      fleetNumber: '',
      modelYear: '2020',
      capacityTons: '12',
      capacityM3: '45.5',
      features: [],
      heightM: '4.15',
      widthM: '',
      lengthM: '12.05',
      tareKg: '9100',
      maxGrossKg: '',
    });
  });
});

describe('photoResize', () => {
  it('keeps small photos and scales the longest side of large ones', () => {
    expect(photoResize(1600, 1200)).toBeNull();
    expect(photoResize(4032, 3024)).toEqual({ width: 2000 });
    expect(photoResize(3024, 4032)).toEqual({ height: 2000 });
  });
});

describe('toggleItem', () => {
  it('adds and removes values', () => {
    expect(toggleItem(['a'], 'b')).toEqual(['a', 'b']);
    expect(toggleItem(['a', 'b'], 'a')).toEqual(['b']);
  });
});

describe('fleetErrorMessage', () => {
  it('maps fleet constraint and RPC errors to Spanish copy', () => {
    expect(
      fleetErrorMessage({
        code: '23505',
        message: 'duplicate key value violates unique constraint "vehicles_company_plate_key"',
      }),
    ).toBe(fleetErrorCopy.plateTaken);
    // R4 (D45): the gate names what blocks the unit.
    expect(
      fleetErrorMessage({ message: 'vehicle has expired documents: vehicle_insurance_policy' }),
    ).toBe(`Venció: Seguro vigente. ${documentGateCopy.errors.availability}`);
    expect(
      fleetErrorMessage({
        message: 'operator has missing documents: operator_official_id: José Sánchez Medina',
      }),
    ).toBe(
      `Falta aprobar: Identificación oficial de José Sánchez Medina. ${documentGateCopy.errors.availability}`,
    );
    expect(fleetErrorMessage({ message: 'operator already has an account' })).toBe(
      fleetErrorCopy.operatorHasAccount,
    );
  });

  it('falls back to the app errors and never shows raw messages', () => {
    expect(fleetErrorMessage({ message: 'Network request failed' })).toBe(mobileErrorCopy.network);
    expect(fleetErrorMessage(new Error('boom'))).toBe(mobileErrorCopy.unknown);
    expect(fleetErrorMessage(new Error('boom'), fleetErrorCopy.uploadFailed)).toBe(
      fleetErrorCopy.uploadFailed,
    );
    expect(fleetErrorMessage('text')).toBe(mobileErrorCopy.unknown);
  });
});
