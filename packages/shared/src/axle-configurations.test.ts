import { describe, expect, it } from 'vitest';

import {
  AXLE_CONFIGURATIONS,
  axleConfiguration,
  BODY_TYPES,
  configurationAxles,
  configurationsFor,
  grossCeilingKg,
  kgToTons,
  matchingUnitType,
  tonsToKg,
  truckChoiceOf,
  truckChoicesFor,
} from './axle-configurations';
import { axleConfigurationLabel } from './copy';
import {
  parseNumberInput,
  parseTonsInput,
  truckFormTexts,
  truckSchemaInput,
  vehicleFormSchema,
  vehicleTruckColumns,
  type TruckRow,
} from './schemas/vehicle';

const codes = (list: readonly { code: string }[]) => list.map((c) => c.code);

function catalog(code: string) {
  const found = axleConfiguration(code);
  if (!found) throw new Error(`${code} is not in the catalog`);
  return found;
}

describe('the catalog (NOM-012, table B-2)', () => {
  it("has the axles and gross tons of JP's table", () => {
    const jp: [string, number, number][] = [
      ['C2', 2, 19],
      ['C3-8', 3, 24],
      ['C3-10', 3, 27.5],
      ['C2-R2', 4, 37.5],
      ['C3-R2', 5, 44.5],
      ['T2-S1', 3, 30],
      ['T2-S2', 4, 38],
      ['T3-S2', 5, 46.5],
      ['T3-S3', 6, 54],
      ['T3-S2-R4', 9, 66.5],
    ];
    for (const [code, axles, tons] of jp) {
      const found = axleConfiguration(code);
      expect(found, code).toBeDefined();
      if (!found) continue;
      expect([configurationAxles(found), found.maxGrossKg / 1_000], code).toEqual([axles, tons]);
    }
  });

  it('has each code once, with axles the toll class knows', () => {
    expect(new Set(codes(AXLE_CONFIGURATIONS)).size).toBe(AXLE_CONFIGURATIONS.length);
    for (const c of AXLE_CONFIGURATIONS) {
      expect(configurationAxles(c)).toBeGreaterThanOrEqual(2);
      expect(configurationAxles(c)).toBeLessThanOrEqual(9);
    }
  });

  it('offers the configurations of the truck', () => {
    expect(codes(configurationsFor('fifth_wheel', false))).toEqual([
      'T2-S1',
      'T2-S2',
      'T3-S1',
      'T2-S3',
      'T3-S2',
      'T3-S3',
    ]);
    expect(codes(configurationsFor('fifth_wheel', true))).toContain('T3-S2-R4');
    expect(codes(configurationsFor('fifth_wheel', true))).not.toContain('T3-S2');
    expect(codes(configurationsFor('rabon', false))).toEqual(['C2', 'C2-R2', 'C2-R3']);
    // Two trailers are only asked of a fifth wheel.
    expect(configurationsFor('torton', true)).toEqual(configurationsFor('torton', false));
  });

  it('leaves a full the increase it may be authorized', () => {
    expect(grossCeilingKg(catalog('T3-S3'))).toBe(54_000);
    expect(grossCeilingKg(catalog('T3-S2-R4'))).toBe(75_500);
  });

  it('is named with its axles and gross weight', () => {
    expect(axleConfigurationLabel(catalog('T3-S2'))).toBe('5 ejes (3 + 2) · hasta 46.5 t · T3-S2');
    expect(axleConfigurationLabel(catalog('C3-8'))).toBe('3 ejes (8 llantas) · hasta 24 t · C3');
    expect(axleConfigurationLabel(catalog('C2'))).toBe('2 ejes · hasta 19 t · C2');
  });
});

describe('the type of truck', () => {
  it('is apart from the body', () => {
    expect(BODY_TYPES).not.toContain('torton');
    expect(BODY_TYPES).toContain('dry_van');
    expect(matchingUnitType('torton', 'dry_van')).toBe('torton');
    expect(matchingUnitType('fifth_wheel', 'dry_van')).toBe('dry_van');
    expect(matchingUnitType('other', undefined)).toBeUndefined();
  });

  it('keeps the kind of a registered unit', () => {
    expect(truckChoicesFor('trailer')).toEqual(['fifth_wheel']);
    expect(truckChoicesFor('rigid')).toEqual(['torton', 'rabon', 'pickup_3_5t', 'other']);
    expect(truckChoicesFor(null)).toHaveLength(6);
    expect(truckChoiceOf('tractor', 'fifth_wheel')).toBe('tractor');
    expect(truckChoiceOf('rigid', null)).toBe('other');
  });
});

describe('the form', () => {
  const row: TruckRow = {
    kind: 'trailer',
    truck_type: 'fifth_wheel',
    body_type: 'flatbed',
    body_length_ft: 40,
    capacity_kg: 30_500,
    double_trailer: false,
    axle_configuration: 'T3-S3',
    axle_count: 6,
    has_camera: true,
    has_gps: false,
  };
  const roundTrip = (from: TruckRow) =>
    vehicleTruckColumns(
      vehicleFormSchema.parse({ plate: 'ABC1234', ...truckSchemaInput(truckFormTexts(from)) }),
    );

  it('goes to its columns and back', () => {
    const { kind: _kind, capacity_kg: _capacity, ...columns } = row;
    expect(roundTrip(row)).toEqual({ ...columns, unit_type: 'flatbed' });
    // A length that is not usual and a configuration that is not in the catalog.
    const odd = { body_length_ft: 45, axle_configuration: null, axle_count: 7 };
    expect(truckFormTexts({ ...row, ...odd })).toMatchObject({
      bodyLength: 'other',
      bodyLengthOther: '45',
      axleConfiguration: 'other',
      axleCount: '7',
    });
    expect(roundTrip({ ...row, ...odd })).toMatchObject(odd);
  });

  it('asks a unit from before N1 for what it never answered', () => {
    const before = {
      ...row,
      body_length_ft: null,
      double_trailer: null,
      axle_configuration: null,
      has_camera: null,
      has_gps: null,
    };
    expect(truckFormTexts(before)).toMatchObject({
      bodyLength: '',
      doubleTrailer: '',
      axleConfiguration: '',
      hasCamera: '',
      hasGps: '',
    });
  });

  it('declares camera and GPS as ticked or not, and only a save turns blank into no', () => {
    // Reading a unit that never answered keeps it blank; the form it sends says no.
    const texts = truckFormTexts({ ...row, has_camera: null, has_gps: true });
    expect(texts).toMatchObject({ hasCamera: '', hasGps: 'yes' });
    expect(truckSchemaInput(texts)).toMatchObject({ hasCamera: false, hasGps: true });
    // A browser does not send a checkbox left unticked.
    expect(truckSchemaInput({ truck: 'torton' })).toMatchObject({
      hasCamera: false,
      hasGps: false,
    });
  });

  it('reads tons as kilograms', () => {
    expect(tonsToKg(30.5)).toBe(30_500);
    expect(tonsToKg(undefined)).toBeUndefined();
    expect(kgToTons(30_500)).toBe('30.5');
    expect(kgToTons(null)).toBe('');
    expect(parseNumberInput('1,200')).toBe(1_200);
    expect(parseNumberInput('doce')).toBeNaN();
    // Tons: the comma is the decimal one.
    expect(['2,5', '2.5', ' 46 ', '28,000'].map(parseTonsInput)).toEqual([2.5, 2.5, 46, 28]);
    expect(parseTonsInput('')).toBeUndefined();
    expect(['1,234.5', '2,', 'dos'].map(parseTonsInput)).toEqual([NaN, NaN, NaN]);
    expect(truckSchemaInput({ truck: 'torton', capacityTons: '2,5' }).capacityKg).toBe(2_500);
  });
});
