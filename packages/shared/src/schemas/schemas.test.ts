import { describe, expect, it } from 'vitest';
import type { z } from 'zod';

import { companyAddressCopy } from '../copy/identity';
import { validationMessages as m } from '../copy/validation';
import { emailField, phoneField, placeSchema, timeWindowSchema } from './common';
import {
  BUSINESS_UNIT_NAME_MAX,
  BUSINESS_UNITS_AT_REGISTRATION_MAX,
  addressFromFiscal,
  COMPANY_ADDRESS_MAX,
  companyAddressSchema,
  companyFiscalSchema,
  companyRegistrationSchema,
  companyRegistrationWithAddressSchema,
  registerCompanyPayload,
  rfcField,
} from './company';
import { loadFormSchema, type LoadFormInput } from './load';
import { adminContractSchema, offerFormSchema } from './offer';
import { operatorFormSchema, todayInMexicoCity } from './operator';
import {
  metersToCm,
  vehicleFormSchema,
  vehicleMeasureColumns,
  vehicleMeasureTexts,
  type VehicleFormInput,
} from './vehicle';

/** Messages of a failed parse, keyed by dotted path. */
function issues(schema: z.ZodType, input: unknown): Record<string, string> {
  const result = schema.safeParse(input);
  if (result.success) return {};
  return Object.fromEntries(result.error.issues.map((i) => [i.path.join('.'), i.message]));
}

const MTY = {
  address: 'Av. Constitución 100',
  city: 'Monterrey',
  state: 'Nuevo León',
  lat: 25.67,
  lng: -100.31,
};
const GDL = {
  address: 'Av. Vallarta 200',
  city: 'Guadalajara',
  state: 'Jalisco',
  lat: 20.67,
  lng: -103.35,
};

describe('Spanish messages (D02)', () => {
  const known = new Set(
    (Object.values(m) as unknown[]).filter((value): value is string => typeof value === 'string'),
  );
  const isCopy = (message: string) =>
    known.has(message) || /^(Máximo \d+ caracteres|El valor máximo es [\d,]+)\.$/u.test(message);

  it.each([
    ['load', loadFormSchema],
    ['offer', offerFormSchema],
    ['admin contract', adminContractSchema],
    ['vehicle', vehicleFormSchema],
    ['company', companyRegistrationSchema],
    ['company fiscal data', companyFiscalSchema],
    ['operator', operatorFormSchema],
  ] as const)(
    '%s form reports only copy/ messages for incomplete or malformed input',
    (_, schema) => {
      const inputs: unknown[] = [
        undefined,
        null,
        'texto',
        {},
        Object.fromEntries(
          [
            'origin',
            'destination',
            'pickupWindow',
            'deliveryWindow',
            'specialRequirements',
            'features',
            'notes',
            'managerNotes',
            'conditions',
            'fleetNumber',
            'tradeName',
            'modelYear',
            'weightKg',
            'capacityKg',
          ].map((key) => [key, 42]),
        ),
        { origin: {}, pickupWindow: {}, specialRequirements: [1], features: 'x', weightKg: 1e9 },
      ];
      for (const input of inputs) {
        const result = schema.safeParse(input);
        expect(result.success).toBe(false);
        for (const issue of result.error?.issues ?? []) {
          expect(isCopy(issue.message), `${issue.path.join('.')}: ${issue.message}`).toBe(true);
        }
      }
    },
  );
});

describe('common fields', () => {
  it('normalizes emails and Mexican phones', () => {
    expect(emailField.parse('  Ana@Example.COM ')).toBe('ana@example.com');
    expect(phoneField.parse('+52 (81) 1234-5678')).toBe('8112345678');
    expect(phoneField.parse('52 8112345678')).toBe('8112345678');
    expect(issues(phoneField, '12345')).toEqual({ '': m.phone });
    expect(issues(emailField, 'nope')).toEqual({ '': m.email });
  });

  it('rejects places outside Mexico', () => {
    expect(placeSchema.safeParse(MTY).success).toBe(true);
    expect(issues(placeSchema, { ...MTY, lat: 40.7, lng: -74 })).toEqual({ lat: m.outsideMexico });
  });

  it('requires ordered time windows', () => {
    const window = { start: '2026-10-20T08:00:00-06:00', end: '2026-10-20T07:00:00-06:00' };
    expect(issues(timeWindowSchema, window)).toEqual({ end: m.windowOrder });
    expect(issues(timeWindowSchema, { ...window, end: '2026-10-20' })).toEqual({
      end: m.dateTime,
    });
  });
});

describe('loadFormSchema', () => {
  const valid: LoadFormInput = {
    origin: MTY,
    destination: GDL,
    pickupWindow: { start: '2026-10-20T08:00:00-06:00', end: '2026-10-20T12:00:00-06:00' },
    deliveryWindow: { start: '2026-10-21T08:00:00-06:00', end: '2026-10-21T18:00:00-06:00' },
    cargoType: 'palletized',
    description: '20 tarimas de refrescos',
    weightKg: 22_000,
    truckType: 'fifth_wheel',
    bodyType: 'dry_van',
    bodyLengthFt: 53,
    axleConfiguration: 'T3-S2',
    declaredValueCents: 90_000_000,
    proposedPriceCents: 3_500_000,
  };

  it('accepts a MTY → GDL load and defaults optional lists', () => {
    const load = loadFormSchema.parse({ ...valid, managerNotes: '   ' });
    expect(load.specialRequirements).toEqual([]);
    expect(load.managerNotes).toBeUndefined();
    expect(load.doubleTrailer).toBe(false);
  });

  it('derives what units are matched with from the truck and the body (N2)', () => {
    expect(loadFormSchema.parse(valid).unitType).toBe('dry_van');
    const torton = { ...valid, truckType: 'torton', axleConfiguration: 'any', weightKg: 10_000 };
    const load = loadFormSchema.parse(torton);
    expect(load.unitType).toBe('torton');
    // Logística chooses: no configuration travels.
    expect(load.axleConfiguration).toBeUndefined();
  });

  it('leaves the price out to ask for a quote, and never the declared value', () => {
    expect(
      loadFormSchema.parse({ ...valid, proposedPriceCents: undefined }).proposedPriceCents,
    ).toBeUndefined();
    expect(issues(loadFormSchema, { ...valid, declaredValueCents: undefined })).toEqual({
      declaredValueCents: m.amount,
    });
  });

  it('keeps the tolls inside the price', () => {
    expect(loadFormSchema.parse({ ...valid, tollsCents: 400_000 }).tollsCents).toBe(400_000);
    expect(issues(loadFormSchema, { ...valid, tollsCents: 3_500_000 })).toEqual({
      tollsCents: m.tollsOverPrice,
    });
    // An estimate without a price has nothing to compare with.
    expect(
      loadFormSchema.safeParse({ ...valid, tollsCents: 400_000, proposedPriceCents: undefined })
        .success,
    ).toBe(true);
  });

  it('refuses the axles of another truck, two trailers without a tractor and too much cargo', () => {
    expect(issues(loadFormSchema, { ...valid, truckType: 'rabon', weightKg: 5_000 })).toEqual({
      axleConfiguration: m.loadAxles,
    });
    expect(
      issues(loadFormSchema, {
        ...valid,
        truckType: 'rabon',
        doubleTrailer: true,
        axleConfiguration: 'any',
      }),
    ).toEqual({ truckType: m.invalidOption });
    const heavy = issues(loadFormSchema, { ...valid, weightKg: 46_500 });
    expect(Object.keys(heavy)).toEqual(['axleConfiguration']);
  });

  it('rejects inconsistent windows, same places and bad amounts', () => {
    expect(
      issues(loadFormSchema, {
        ...valid,
        deliveryWindow: { start: '2026-10-19T08:00:00-06:00', end: '2026-10-19T09:00:00-06:00' },
      }),
    ).toEqual({ 'deliveryWindow.end': m.deliveryBeforePickup });
    expect(issues(loadFormSchema, { ...valid, destination: { ...MTY, address: 'Otra' } })).toEqual({
      destination: m.sameOriginDestination,
    });
    expect(issues(loadFormSchema, { ...valid, proposedPriceCents: 3500.5 })).toEqual({
      proposedPriceCents: m.amount,
    });
    expect(issues(loadFormSchema, { ...valid, proposedPriceCents: 0 })).toEqual({
      proposedPriceCents: m.positiveNumber,
    });
  });

  it('rejects unknown catalog values, duplicates and empty text', () => {
    expect(
      issues(loadFormSchema, {
        ...valid,
        bodyType: 'spaceship',
        specialRequirements: ['tarp', 'tarp'],
        description: '  ',
      }),
    ).toEqual({
      bodyType: m.invalidOption,
      specialRequirements: m.duplicateItems,
      description: m.required,
    });
  });
});

describe('offerFormSchema', () => {
  it('accepts an amount with optional unit and conditions', () => {
    expect(offerFormSchema.parse({ amountCents: 3_200_000 })).toEqual({ amountCents: 3_200_000 });
    expect(
      offerFormSchema.safeParse({
        amountCents: 3_200_000,
        conditions: 'Incluye maniobras',
        vehicleId: '7f0d4a4e-3b8c-4f7a-9d55-2f1e7c1b9a10',
      }).success,
    ).toBe(true);
  });

  it('rejects bad amounts and ids', () => {
    expect(issues(offerFormSchema, { amountCents: 10_000_000_001, vehicleId: 'x' })).toEqual({
      amountCents: m.amountTooHigh,
      vehicleId: m.uuid,
    });
  });
});

describe('adminContractSchema', () => {
  const carrierCompanyId = '7f0d4a4e-3b8c-4f7a-9d55-2f1e7c1b9a10';

  it('accepts a carrier, an amount and whether to contract at once', () => {
    expect(
      adminContractSchema.parse({ carrierCompanyId, amountCents: 3_200_000, accept: true }),
    ).toEqual({ carrierCompanyId, amountCents: 3_200_000, accept: true });
  });

  it('requires the carrier and the amount', () => {
    expect(issues(adminContractSchema, { carrierCompanyId: 'x', accept: false })).toEqual({
      carrierCompanyId: m.uuid,
      amountCents: m.amount,
    });
  });
});

describe('vehicleFormSchema', () => {
  const trailer: VehicleFormInput = {
    kind: 'trailer',
    truckType: 'fifth_wheel',
    plate: 'abc-12-34',
    bodyType: 'refrigerated',
    bodyLengthFt: 53,
    doubleTrailer: false,
    axleConfiguration: 'T3-S2',
    hasCamera: true,
    hasGps: false,
    capacityKg: 25_000,
    capacityM3: 70,
    features: ['temperature_control'],
  };

  it('normalizes plates and accepts a trailer with body and capacity', () => {
    expect(vehicleFormSchema.parse(trailer).plate).toBe('ABC1234');
  });

  it('accepts a tractor without body', () => {
    expect(
      vehicleFormSchema.safeParse({
        kind: 'tractor',
        truckType: 'fifth_wheel',
        plate: '12AB34',
        modelYear: 2020,
        doubleTrailer: false,
        axleConfiguration: 'T3-S3',
        hasCamera: false,
        hasGps: true,
      }).success,
    ).toBe(true);
  });

  it('requires body and capacity on rigid trucks and trailers', () => {
    const { bodyType: _b, bodyLengthFt: _l, capacityKg: _c, ...bare } = trailer;
    const rigid = { ...bare, kind: 'rigid', truckType: 'torton', axleConfiguration: 'C3-10' };
    expect(issues(vehicleFormSchema, rigid)).toEqual({
      bodyType: m.unitTypeRequired,
      bodyLengthFt: m.bodyLength,
      capacityKg: m.capacityRequired,
    });
  });

  it('asks for the truck, its axles, camera and GPS (N1)', () => {
    expect(issues(vehicleFormSchema, { kind: 'trailer', plate: 'ABC1234' })).toEqual({
      truckType: m.invalidOption,
      doubleTrailer: m.yesOrNo,
      axleConfiguration: m.axleConfiguration,
      hasCamera: m.yesOrNo,
      hasGps: m.yesOrNo,
    });
    // A rigid truck is never a fifth wheel, and a trailer always is.
    expect(issues(vehicleFormSchema, { ...trailer, truckType: 'torton' })).toMatchObject({
      truckType: m.invalidOption,
    });
    // The configuration is one of its truck: a single trailer has no R4.
    for (const change of [
      { axleConfiguration: 'T3-S2-R4' },
      { axleConfiguration: 'C2' },
      { axleConfiguration: 'T9-S9' },
      { doubleTrailer: true },
    ]) {
      expect(issues(vehicleFormSchema, { ...trailer, ...change })).toEqual({
        axleConfiguration: m.axleConfiguration,
      });
    }
    expect(issues(vehicleFormSchema, { ...trailer, axleConfiguration: 'other' })).toEqual({
      axleCount: m.axleCount,
    });
  });

  it('refuses a capacity that with the empty unit passes the gross weight (N-D3)', () => {
    const over = (gross: string, tare: string, load: string, typicalTare = false) => ({
      capacityKg: m.capacityOverGross({ gross, tare, load, typicalTare }),
    });
    const dryVan = { ...trailer, bodyType: 'dry_van' } as const;
    // JP's table says 46.5 t for a T3-S2: truck, trailer and load together.
    expect(issues(vehicleFormSchema, { ...dryVan, capacityKg: 46_500 })).toEqual(
      over('46.5', '16', '30.5', true),
    );
    // Without its empty weight, the usual one of its body counts.
    expect(vehicleFormSchema.safeParse({ ...dryVan, capacityKg: 30_500 }).success).toBe(true);
    expect(issues(vehicleFormSchema, { ...dryVan, capacityKg: 40_000 })).toEqual(
      over('46.5', '16', '30.5', true),
    );
    expect(
      vehicleFormSchema.safeParse({ ...dryVan, capacityKg: 32_000, tareKg: 14_500 }).success,
    ).toBe(true);
    expect(issues(vehicleFormSchema, { ...trailer, capacityKg: 31_000, tareKg: 16_000 })).toEqual(
      over('46.5', '16', '30.5'),
    );
    expect(
      vehicleFormSchema.safeParse({ ...trailer, capacityKg: 30_500, tareKg: 16_000 }).success,
    ).toBe(true);
    // A full may be authorized over the table (NOM-012, 6.1.2.2).
    const full = { ...trailer, doubleTrailer: true, axleConfiguration: 'T3-S2-R4', tareKg: 25_000 };
    expect(vehicleFormSchema.safeParse({ ...full, capacityKg: 50_500 }).success).toBe(true);
    expect(issues(vehicleFormSchema, { ...full, capacityKg: 50_501 })).toEqual(
      over('75.5', '25', '50.5'),
    );
  });

  it('holds the capacity to the gross weight the carrier declares, when it is lower', () => {
    const over = (gross: string, tare: string, load: string, typicalTare = false) => ({
      capacityKg: m.capacityOverGross({ gross, tare, load, typicalTare }),
    });
    const declared = { ...trailer, bodyType: 'dry_van', maxGrossKg: 40_000 } as const;
    const measured = { ...declared, tareKg: 16_000 };
    expect(issues(vehicleFormSchema, { ...measured, capacityKg: 30_000 })).toEqual(
      over('40', '16', '24'),
    );
    expect(vehicleFormSchema.safeParse({ ...measured, capacityKg: 24_000 }).success).toBe(true);
    // Over the catalog, the catalog rules.
    expect(
      issues(vehicleFormSchema, { ...measured, maxGrossKg: 60_000, capacityKg: 31_000 }),
    ).toEqual(over('46.5', '16', '30.5'));
    // Another configuration has only the declared limit, or none.
    const other = { ...declared, axleConfiguration: 'other', axleCount: 5 };
    expect(issues(vehicleFormSchema, { ...other, capacityKg: 24_001 })).toEqual(
      over('40', '16', '24', true),
    );
    expect(
      vehicleFormSchema.safeParse({ ...other, maxGrossKg: undefined, capacityKg: 60_000 }).success,
    ).toBe(true);
    // A rigid truck, alone and with a trailer of its own.
    const torton = { ...trailer, kind: 'rigid', truckType: 'torton', capacityKg: 40_000 };
    expect(issues(vehicleFormSchema, { ...torton, axleConfiguration: 'C3-10' })).toEqual(
      over('27.5', '11', '16.5', true),
    );
    expect(issues(vehicleFormSchema, { ...torton, axleConfiguration: 'C3-R2' })).toEqual(
      over('44.5', '20', '24.5', true),
    );
    // Another truck weighs by its own axles, not by those of its trailer.
    const twoAxles = { ...torton, truckType: 'other', axleConfiguration: 'C2-R2' };
    expect(vehicleFormSchema.safeParse({ ...twoAxles, capacityKg: 20_500 }).success).toBe(true);
    expect(issues(vehicleFormSchema, { ...twoAxles, capacityKg: 20_501 })).toEqual(
      over('37.5', '17', '20.5', true),
    );
    const typed = { ...twoAxles, axleConfiguration: 'other', axleCount: 4, maxGrossKg: 37_500 };
    // Without a configuration nothing says how its axles split: the heavier truck.
    expect(vehicleFormSchema.safeParse({ ...typed, capacityKg: 17_500 }).success).toBe(true);
    expect(issues(vehicleFormSchema, { ...typed, capacityKg: 17_501 })).toEqual(
      over('37.5', '20', '17.5', true),
    );
  });

  it('rejects body data on a tractor, bad plates and years', () => {
    expect(issues(vehicleFormSchema, { ...trailer, kind: 'tractor', features: [] })).toEqual({
      bodyType: m.tractorNoBody,
      bodyLengthFt: m.tractorNoBody,
      capacityKg: m.tractorNoBody,
      capacityM3: m.tractorNoBody,
    });
    expect(issues(vehicleFormSchema, { ...trailer, plate: 'A1' })).toEqual({ plate: m.plate });
    expect(
      issues(vehicleFormSchema, { ...trailer, axleConfiguration: 'other', axleCount: 10 }),
    ).toEqual({
      axleCount: m.axleCount,
    });
    expect(
      issues(vehicleFormSchema, { ...trailer, axleConfiguration: 'other', axleCount: 1 }),
    ).toEqual({
      axleCount: m.axleCount,
    });
    expect(
      vehicleFormSchema.parse({ ...trailer, axleConfiguration: 'other', axleCount: 5 }).axleCount,
    ).toBe(5);
    // The real dimensions (X6): optional, in range, empty below gross.
    const measured = {
      capacityKg: 500,
      heightCm: 150,
      widthCm: 400,
      lengthCm: 3_500,
      tareKg: 500,
      maxGrossKg: 1_000,
    };
    expect(vehicleFormSchema.parse({ ...trailer, ...measured })).toMatchObject(measured);
    expect(
      issues(vehicleFormSchema, {
        ...trailer,
        heightCm: 41_500,
        widthCm: Number.NaN,
        lengthCm: 23,
        tareKg: 16,
        maxGrossKg: 46.5,
      }),
    ).toEqual({
      heightCm: m.measureRange(1.5, 5, 'm'),
      widthCm: m.measureRange(1.5, 4, 'm'),
      lengthCm: m.measureRange(3, 35, 'm'),
      tareKg: m.measureRange(500, 60_000, 'kg'),
      maxGrossKg: m.measureRange(1_000, 100_000, 'kg'),
    });
    expect(issues(vehicleFormSchema, { ...trailer, tareKg: 20_000, maxGrossKg: 20_000 })).toEqual({
      tareKg: m.tareBelowGross,
    });
    expect(issues(vehicleFormSchema, { ...trailer, modelYear: 1900 })).toEqual({
      modelYear: m.vehicleYear,
    });
    expect(issues(vehicleFormSchema, { ...trailer, modelYear: 3000 })).toEqual({
      modelYear: m.vehicleYear,
    });
  });
});

describe('the real dimensions of a unit (X6)', () => {
  const tractor = {
    kind: 'tractor',
    truckType: 'fifth_wheel',
    plate: 'XY1234',
    doubleTrailer: false,
    axleConfiguration: 'T3-S2',
    hasCamera: false,
    hasGps: false,
  } as const;

  it('reads meters as whole centimeters, and leaves blanks and garbage to the schema', () => {
    expect([4.15, 2.6, 0.29, 12.055].map(metersToCm)).toEqual([415, 260, 29, 1206]);
    expect(metersToCm(undefined)).toBeUndefined();
    expect(metersToCm(Number.NaN)).toBeNaN();
  });

  it('go to their columns and back to the form, blank when empty', () => {
    const none = vehicleMeasureColumns(vehicleFormSchema.parse(tractor));
    expect(new Set(Object.values(none))).toEqual(new Set([null]));
    expect(new Set(Object.values(vehicleMeasureTexts(none)))).toEqual(new Set(['']));
    const all = vehicleMeasureColumns(
      vehicleFormSchema.parse({
        ...tractor,
        heightCm: 415,
        widthCm: 260,
        lengthCm: 2_005,
        tareKg: 16_800,
        maxGrossKg: 46_500,
      }),
    );
    expect(vehicleMeasureTexts(all)).toEqual({
      heightM: '4.15',
      widthM: '2.6',
      lengthM: '20.05',
      tareKg: '16800',
      maxGrossKg: '46500',
    });
  });
});

describe('companyRegistrationSchema (RFC and fiscal data)', () => {
  const base = {
    kind: 'carrier',
    personType: 'moral',
    legalName: 'Transportes del Norte, S.A. de C.V.',
    rfc: 'tno 970701 nn8',
    fiscalStreet: 'Av. Constitución',
    fiscalExteriorNumber: '400',
    fiscalNeighborhood: 'Centro',
    fiscalPostalCode: '64000',
    fiscalMunicipality: 'Monterrey',
    fiscalState: 'Nuevo León',
    legalRepresentativeName: 'Juan Pérez',
    contactName: 'Juan Pérez',
    contactEmail: 'juan@tnorte.mx',
    contactPhone: '81 1234 5678',
  };

  it('accepts a persona moral with a 12-character RFC and normalizes it and the phone', () => {
    const values = companyRegistrationSchema.parse(base);
    expect(values.rfc).toBe('TNO970701NN8');
    expect(values.contactPhone).toBe('+528112345678');
    expect(values.fiscalInteriorNumber).toBeUndefined();
  });

  it('accepts a persona física (owner-operator) with a 13-character RFC and no representative', () => {
    expect(
      companyRegistrationSchema.safeParse({
        ...base,
        kind: 'owner_operator',
        personType: 'fisica',
        rfc: 'GODE561231GR8',
        legalRepresentativeName: undefined,
      }).success,
    ).toBe(true);
    expect(issues(companyRegistrationSchema, { ...base, legalRepresentativeName: '' })).toEqual({
      legalRepresentativeName: m.required,
    });
  });

  it('takes an RFC of any length for either person type: the chosen one wins (D58-E1)', () => {
    const fisica = companyRegistrationSchema.parse({
      ...base,
      personType: 'fisica',
      legalRepresentativeName: undefined,
    });
    expect([fisica.rfc, registerCompanyPayload(fisica).personType]).toEqual([
      'TNO970701NN8',
      'fisica',
    ]);
    expect(companyRegistrationSchema.safeParse({ ...base, rfc: 'GODE561231GR8' }).success).toBe(
      true,
    );
  });

  it('takes the business units of a carrier company, trimmed and without the empty rows (D19-E1)', () => {
    expect(companyRegistrationSchema.parse(base).businessUnits).toBeUndefined();
    expect(
      companyRegistrationSchema.parse({ ...base, businessUnits: [' Norte ', '', '  ', 'Bajío'] })
        .businessUnits,
    ).toEqual(['Norte', 'Bajío']);
    expect(companyRegistrationSchema.parse({ ...base, businessUnits: [] }).businessUnits).toEqual(
      [],
    );
    expect(
      companyRegistrationSchema.parse({
        ...base,
        kind: 'owner_operator',
        businessUnits: ['Mi camión'],
      }).businessUnits,
    ).toEqual(['Mi camión']);
  });

  it('points at the business unit that repeats or is too long', () => {
    expect(
      issues(companyRegistrationSchema, { ...base, businessUnits: ['Norte', '', ' norte '] }),
    ).toEqual({ 'businessUnits.2': m.businessUnitDuplicate });
    expect(issues(companyRegistrationSchema, { ...base, businessUnits: ['x'.repeat(81)] })).toEqual(
      { 'businessUnits.0': m.tooLong(BUSINESS_UNIT_NAME_MAX) },
    );
    expect(
      companyRegistrationSchema.safeParse({ ...base, businessUnits: ['x'.repeat(80)] }).success,
    ).toBe(true);
  });

  it('takes at most ten business units at once, and only a list of names', () => {
    const names = (count: number) => Array.from({ length: count }, (_, i) => `Unidad ${i + 1}`);
    expect(
      companyRegistrationSchema.safeParse({
        ...base,
        businessUnits: [...names(BUSINESS_UNITS_AT_REGISTRATION_MAX), ''],
      }).success,
    ).toBe(true);
    expect(issues(companyRegistrationSchema, { ...base, businessUnits: names(11) })).toEqual({
      businessUnits: m.businessUnitsTooMany(BUSINESS_UNITS_AT_REGISTRATION_MAX),
    });
    expect(issues(companyRegistrationSchema, { ...base, businessUnits: 'Norte' })).toEqual({
      businessUnits: m.invalidText,
    });
    expect(issues(companyRegistrationSchema, { ...base, businessUnits: ['Norte', 7] })).toEqual({
      'businessUnits.1': m.invalidText,
    });
  });

  it('refuses business units for a client company, but not an empty list', () => {
    const shipper = { ...base, kind: 'shipper' };
    expect(issues(companyRegistrationSchema, { ...shipper, businessUnits: ['Norte'] })).toEqual({
      businessUnits: m.businessUnitsCarrierOnly,
    });
    expect(companyRegistrationSchema.safeParse({ ...shipper, businessUnits: [''] }).success).toBe(
      true,
    );
    expect(companyRegistrationSchema.safeParse(shipper).success).toBe(true);
  });

  it('sends the business units to register_company only when there are some', () => {
    const payload = (extra: object) =>
      registerCompanyPayload(companyRegistrationSchema.parse({ ...base, ...extra }));
    expect(payload({ businessUnits: ['Norte', 'Bajío'] }).businessUnits).toEqual([
      'Norte',
      'Bajío',
    ]);
    expect('businessUnits' in payload({})).toBe(false);
    expect('businessUnits' in payload({ businessUnits: ['', ' '] })).toBe(false);
    expect('businessUnits' in payload({ kind: 'shipper', businessUnits: [] })).toBe(false);
    expect(payload({}).rfc).toBe('TNO970701NN8');
  });

  it('requires the RFC', () => {
    expect(issues(companyRegistrationSchema, { ...base, rfc: ' - ' })).toEqual({
      rfc: m.required,
    });
  });

  it('validates the postal code and the state', () => {
    expect(
      issues(companyRegistrationSchema, {
        ...base,
        fiscalPostalCode: 'abcde',
        fiscalState: 'Texas',
      }),
    ).toEqual({ fiscalPostalCode: m.postalCode, fiscalState: m.mxState });
  });

  it.each([
    ['TNO97070NN3', 'TNO97070NN3'],
    ['tno971301nn3', 'TNO971301NN3'],
    ['XAXX010101000', 'XAXX010101000'],
    [' TNO-970701 NN3 ', 'TNO970701NN3'],
    ['nope', 'NOPE'],
  ])('takes %s in any format, normalized (D58-E1)', (rfc, normalized) => {
    expect(rfcField.parse(rfc)).toBe(normalized);
  });

  it('caps the RFC at 30 characters and requires it', () => {
    expect(rfcField.parse('A'.repeat(30))).toHaveLength(30);
    expect(issues(rfcField, 'A'.repeat(31))).toEqual({ '': m.tooLong(30) });
    expect(issues(rfcField, '')).toEqual({ '': m.required });
    expect(issues(rfcField, undefined)).toEqual({ '': m.required });
  });

  it('takes the address of the company as optional, and sends it when there is one (D57)', () => {
    const address = 'Av. Ruiz Cortines 1500, Monterrey';
    expect(companyRegistrationSchema.parse(base).address).toBeUndefined();
    expect(companyRegistrationSchema.parse({ ...base, address: ' ' }).address).toBeUndefined();
    expect('address' in registerCompanyPayload(companyRegistrationSchema.parse(base))).toBe(false);
    const values = companyRegistrationSchema.parse({ ...base, address: ` ${address} ` });
    expect(registerCompanyPayload(values).address).toBe(address);
    expect(issues(companyRegistrationSchema, { ...base, address: 'Corta' })).toEqual({
      address: companyAddressCopy.tooShort,
    });
  });

  it('and as required in the schema of the new forms', () => {
    const address = 'Av. Ruiz Cortines 1500, Monterrey';
    for (const missing of [undefined, '', '  ']) {
      expect(issues(companyRegistrationWithAddressSchema, { ...base, address: missing })).toEqual({
        address: m.required,
      });
    }
    const values = companyRegistrationWithAddressSchema.parse({ ...base, address });
    expect(registerCompanyPayload(values).address).toBe(address);
  });
});

describe('the address of a company (D57)', () => {
  it('has 10 to 300 characters', () => {
    expect(companyAddressSchema.parse({ address: '  Calle 1, 23  ' })).toEqual({
      address: 'Calle 1, 23',
    });
    expect(issues(companyAddressSchema, { address: 'x'.repeat(301) })).toEqual({
      address: m.tooLong(COMPANY_ADDRESS_MAX),
    });
  });

  it('is filled from the fiscal address once it is complete', () => {
    const fiscal = {
      fiscalStreet: ' Av. Constitución ',
      fiscalExteriorNumber: '400',
      fiscalInteriorNumber: '',
      fiscalNeighborhood: 'Centro',
      fiscalPostalCode: '64000',
      fiscalMunicipality: 'Monterrey',
      fiscalState: 'Nuevo León',
    };
    expect(addressFromFiscal(fiscal)).toBe(
      'Av. Constitución 400, Centro, 64000 Monterrey, Nuevo León',
    );
    expect(addressFromFiscal({ ...fiscal, fiscalInteriorNumber: 'Piso 4' })).toBe(
      'Av. Constitución 400, Piso 4, Centro, 64000 Monterrey, Nuevo León',
    );
    expect(addressFromFiscal({ ...fiscal, fiscalState: null })).toBeNull();
    expect(addressFromFiscal({})).toBeNull();
    const long = addressFromFiscal({
      ...fiscal,
      fiscalStreet: 'x'.repeat(200),
      fiscalNeighborhood: 'y'.repeat(120),
    });
    expect(companyAddressSchema.safeParse({ address: long }).success).toBe(true);
  });
});

describe('operatorFormSchema', () => {
  const base = {
    fullName: 'María López',
    email: 'maria@example.com',
    phone: '3312345678',
    licenseNumber: 'nl 123456',
    licenseType: 'B',
    licenseExpiresOn: '2099-12-31',
  };

  it('accepts a valid operator and normalizes the license number', () => {
    expect(operatorFormSchema.parse(base).licenseNumber).toBe('NL123456');
  });

  it('accepts a license expiring today and rejects an expired one', () => {
    expect(
      operatorFormSchema.safeParse({ ...base, licenseExpiresOn: todayInMexicoCity() }).success,
    ).toBe(true);
    expect(issues(operatorFormSchema, { ...base, licenseExpiresOn: '2020-01-01' })).toEqual({
      licenseExpiresOn: m.licenseExpired,
    });
  });

  it('rejects unsupported license types and malformed dates', () => {
    expect(
      issues(operatorFormSchema, { ...base, licenseType: 'A', licenseExpiresOn: '31/12/2099' }),
    ).toEqual({
      licenseType: m.invalidOption,
      licenseExpiresOn: m.date,
    });
  });

  it('computes today in Mexico City, not UTC', () => {
    expect(todayInMexicoCity(new Date('2026-10-15T03:00:00Z'))).toBe('2026-10-14');
  });
});
