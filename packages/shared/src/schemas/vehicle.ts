import { z } from 'zod';

import {
  AXLE_CONFIGURATIONS,
  axleConfiguration,
  BODY_LENGTHS_FT,
  BODY_TYPES,
  configurationAxles,
  configurationsFor,
  grossCeilingKg,
  kgToTons,
  matchingUnitType,
  OTHER_CONFIGURATION,
  tonsToKg,
  TRUCK_TYPES,
  truckChoice,
  truckChoiceOf,
  type BodyType,
} from '../axle-configurations';
import { validationMessages as m } from '../copy/validation';
import { SPECIAL_REQUIREMENTS, VEHICLE_KINDS } from '../enums';
import { typicalTareKg } from '../roads/truck';
import type { Tables } from '../db';
import {
  enumField,
  enumList,
  formError,
  onlyWhenValid,
  optionalText,
  positiveNumber,
} from './common';

const MIN_MODEL_YEAR = 1950;

/**
 * Ranges of the real dimensions of a unit (X6), as the checks of
 * public.vehicles: they catch a slip of units, they are not legal limits.
 */
const measure = (min: number, max: number, unit: 'm' | 'kg') => {
  const perUnit = unit === 'm' ? 100 : 1;
  const error = m.measureRange(min / perUnit, max / perUnit, unit);
  return z.int({ error }).min(min, { error }).max(max, { error }).optional();
};

/** Meters typed in a form → whole centimeters (blank and garbage stay as they are). */
export const metersToCm = (meters: number | undefined): number | undefined =>
  meters === undefined ? undefined : Math.round(meters * 100);

/** Centimeters of a row → the meters its form shows, blank when null. */
export const cmToMeters = (cm: number | null): string => (cm === null ? '' : String(cm / 100));

const BODY_LENGTH_RANGE = { min: 6, max: 60 };
const CONFIGURATION_CODES: [string, ...string[]] = [
  OTHER_CONFIGURATION,
  ...AXLE_CONFIGURATIONS.map((c) => c.code),
];
const yesOrNo = z.boolean({ error: m.yesOrNo });

/** Form to register a tractor, rigid truck or trailer (carrier app). */
export const vehicleFormSchema = z
  .object(
    {
      kind: enumField(VEHICLE_KINDS),
      /** N1: the type of truck, apart from the body it carries. */
      truckType: enumField(TRUCK_TYPES),
      plate: z
        .string({ error: m.plate })
        .transform((value) => value.toUpperCase().replace(/[\s-]/gu, ''))
        .pipe(z.string().regex(/^[A-Z\d]{5,8}$/u, { error: m.plate })),
      /** Fleet number the carrier uses internally ("número económico"). */
      fleetNumber: optionalText(30),
      modelYear: z
        .int({ error: m.vehicleYear })
        .min(MIN_MODEL_YEAR, { error: m.vehicleYear })
        .refine((year) => year <= new Date().getFullYear() + 1, { error: m.vehicleYear })
        .optional(),
      // Body and capacity belong to the unit that carries the cargo: required for
      // rigid trucks and trailers, absent for tractors.
      bodyType: enumField(BODY_TYPES as readonly [BodyType, ...BodyType[]]).optional(),
      /** Feet; of each trailer when there are two. */
      bodyLengthFt: z
        .int({ error: m.bodyLength })
        .min(BODY_LENGTH_RANGE.min, { error: m.bodyLength })
        .max(BODY_LENGTH_RANGE.max, { error: m.bodyLength })
        .optional(),
      capacityKg: positiveNumber(80_000).optional(),
      capacityM3: positiveNumber(200).optional(),
      features: enumList(SPECIAL_REQUIREMENTS).default([]),
      /** "Full": a tractor with two trailers. */
      doubleTrailer: yesOrNo,
      /** A code of AXLE_CONFIGURATIONS, or `other`, with the axles typed. */
      axleConfiguration: z.enum(CONFIGURATION_CODES, { error: m.axleConfiguration }),
      hasCamera: yesOrNo,
      hasGps: yesOrNo,
      /** Axles of the unit as it travels (H4), when its configuration is `other`. */
      axleCount: z
        .int({ error: m.axleCount })
        .min(2, { error: m.axleCount })
        .max(9, { error: m.axleCount })
        .optional(),
      // Real dimensions (X6), of the unit as it travels; empty = typical of its kind.
      heightCm: measure(150, 500, 'm'),
      widthCm: measure(150, 400, 'm'),
      lengthCm: measure(300, 3_500, 'm'),
      tareKg: measure(500, 60_000, 'kg'),
      maxGrossKg: measure(1_000, 100_000, 'kg'),
    },
    formError,
  )
  .superRefine((vehicle, ctx) => {
    const tareOverGross =
      vehicle.tareKg !== undefined &&
      vehicle.maxGrossKg !== undefined &&
      vehicle.tareKg >= vehicle.maxGrossKg;
    if (tareOverGross) {
      ctx.addIssue({ code: 'custom', message: m.tareBelowGross, path: ['tareKg'] });
    }
    const issue = (path: string, message: string) =>
      ctx.addIssue({ code: 'custom', message, path: [path] });
    if ((vehicle.kind === 'rigid') === (vehicle.truckType === 'fifth_wheel')) {
      issue('truckType', m.invalidOption);
    }
    const known = axleConfiguration(vehicle.axleConfiguration);
    // Of another truck, it says nothing of this one's weight.
    const configuration =
      known && configurationsFor(vehicle.truckType, vehicle.doubleTrailer).includes(known)
        ? known
        : undefined;
    if (known && !configuration) issue('axleConfiguration', m.axleConfiguration);
    if (!known && vehicle.axleCount === undefined) issue('axleCount', m.axleCount);
    if (vehicle.kind === 'tractor') {
      for (const field of ['bodyType', 'bodyLengthFt', 'capacityKg', 'capacityM3'] as const) {
        if (vehicle[field] !== undefined) {
          issue(field, m.tractorNoBody);
        }
      }
      return;
    }
    if (vehicle.bodyType === undefined) issue('bodyType', m.unitTypeRequired);
    if (vehicle.bodyLengthFt === undefined) issue('bodyLengthFt', m.bodyLength);
    if (vehicle.capacityKg === undefined) {
      issue('capacityKg', m.capacityRequired);
    } else if (!tareOverGross) {
      // The limit is of the gross weight, so the empty unit counts too: its own
      // weight, or the usual one of its kind. The lower of the two limits rules.
      const ceiling = Math.min(
        configuration ? grossCeilingKg(configuration) : Number.POSITIVE_INFINITY,
        vehicle.maxGrossKg ?? Number.POSITIVE_INFINITY,
      );
      const rigid = vehicle.kind === 'rigid';
      const tare =
        vehicle.tareKg ??
        typicalTareKg({
          rigid,
          body: matchingUnitType(vehicle.truckType, vehicle.bodyType) ?? null,
          axles: configuration ? configurationAxles(configuration) : (vehicle.axleCount ?? 5),
          truckAxles: configuration?.truckAxles,
          trailers: rigid
            ? configuration && Number(configuration.trailerAxles > 0)
            : vehicle.doubleTrailer
              ? 2
              : 1,
        });
      if (vehicle.capacityKg + tare > ceiling) {
        issue(
          'capacityKg',
          m.capacityOverGross({
            gross: kgToTons(ceiling),
            tare: kgToTons(tare),
            load: kgToTons(Math.max(0, ceiling - tare)),
            typicalTare: vehicle.tareKg === undefined,
          }),
        );
      }
    }
  }, onlyWhenValid);

export type VehicleFormInput = z.input<typeof vehicleFormSchema>;
export type VehicleFormValues = z.output<typeof vehicleFormSchema>;

/** Text input → number for zod: blank is `undefined`, garbage is `NaN` (rejected). */
export function parseNumberInput(text: string | undefined): number | undefined {
  const clean = (text ?? '').trim().replace(/[,\s]/gu, '');
  if (clean === '') return undefined;
  return /^\d+(\.\d+)?$/u.test(clean) ? Number(clean) : Number.NaN;
}

/**
 * Tons typed in a form → number for zod. A unit never carries thousands of
 * tons, so a comma is the decimal one: `2,5` is 2.5.
 */
export function parseTonsInput(text: string | undefined): number | undefined {
  const clean = (text ?? '').trim();
  if (clean === '') return undefined;
  return /^\d+([.,]\d+)?$/u.test(clean) ? Number(clean.replace(',', '.')) : Number.NaN;
}

/** The fields of N1 as a form keeps them, all text. */
export interface TruckFormTexts {
  /** TRUCK_CHOICES: the kind and the type of truck in one question. */
  truck: string;
  bodyType: string;
  /** One of BODY_LENGTHS_FT, or `other` with the feet in bodyLengthOther. */
  bodyLength: string;
  bodyLengthOther: string;
  capacityTons: string;
  /** `yes`, `no` or blank. */
  doubleTrailer: string;
  axleConfiguration: string;
  axleCount: string;
  /**
   * Checkboxes: `yes` is ticked. A unit that never answered is blank and one
   * without it is `no`; both show unticked, and saving the form declares `no`.
   */
  hasCamera: string;
  hasGps: string;
}

/** The "other" option of the length. */
export const OTHER_LENGTH = 'other';

const answer = (text: string | undefined): boolean | undefined =>
  text === 'yes' ? true : text === 'no' ? false : undefined;
const answerText = (value: boolean | null): string => (value === null ? '' : value ? 'yes' : 'no');

/** Input for `vehicleFormSchema` from the fields of N1. */
export function truckSchemaInput(texts: Partial<TruckFormTexts>) {
  const choice = truckChoice(texts.truck);
  const tractor = choice?.kind === 'tractor';
  const other = texts.axleConfiguration === OTHER_CONFIGURATION;
  return {
    kind: choice?.kind,
    truckType: choice?.truckType,
    // What belongs to the unit that carries the cargo is dropped for a tractor.
    bodyType: tractor ? undefined : texts.bodyType || undefined,
    bodyLengthFt: tractor
      ? undefined
      : parseNumberInput(
          texts.bodyLength === OTHER_LENGTH ? texts.bodyLengthOther : texts.bodyLength,
        ),
    capacityKg: tractor ? undefined : tonsToKg(parseTonsInput(texts.capacityTons)),
    // Only a fifth wheel is asked.
    doubleTrailer: choice?.kind === 'rigid' ? false : answer(texts.doubleTrailer),
    axleConfiguration: texts.axleConfiguration || undefined,
    axleCount: other ? parseNumberInput(texts.axleCount) : undefined,
    // A checkbox: not ticked is the answer "no", and only a save gets here.
    hasCamera: texts.hasCamera === 'yes',
    hasGps: texts.hasGps === 'yes',
  };
}

export type TruckRow = Pick<
  Tables<'vehicles'>,
  | 'kind'
  | 'truck_type'
  | 'body_type'
  | 'body_length_ft'
  | 'capacity_kg'
  | 'double_trailer'
  | 'axle_configuration'
  | 'axle_count'
  | 'has_camera'
  | 'has_gps'
>;

/** The fields of N1 from a unit's row; blank is what it has not answered. */
export function truckFormTexts(row: TruckRow): TruckFormTexts {
  const length = row.body_length_ft?.toString() ?? '';
  const usual = length === '' || BODY_LENGTHS_FT.some((feet) => String(feet) === length);
  return {
    truck: truckChoiceOf(row.kind, row.truck_type),
    bodyType: row.body_type ?? '',
    bodyLength: usual ? length : OTHER_LENGTH,
    bodyLengthOther: usual ? '' : length,
    capacityTons: kgToTons(row.capacity_kg),
    doubleTrailer: answerText(row.double_trailer),
    // Answered before as "other", unless it is a unit that never was (N1).
    axleConfiguration:
      row.axle_configuration ?? (row.double_trailer === null ? '' : OTHER_CONFIGURATION),
    axleCount: row.axle_configuration === null ? (row.axle_count?.toString() ?? '') : '',
    hasCamera: answerText(row.has_camera),
    hasGps: answerText(row.has_gps),
  };
}

/** The columns of N1, with unit_type and axle_count as the database derives them. */
export function vehicleTruckColumns(v: VehicleFormValues) {
  const configuration = axleConfiguration(v.axleConfiguration);
  return {
    truck_type: v.truckType,
    body_type: v.bodyType ?? null,
    body_length_ft: v.bodyLengthFt ?? null,
    unit_type: v.kind === 'tractor' ? null : (matchingUnitType(v.truckType, v.bodyType) ?? null),
    double_trailer: v.doubleTrailer,
    axle_configuration: configuration?.code ?? null,
    axle_count: configuration ? configurationAxles(configuration) : (v.axleCount ?? null),
    has_camera: v.hasCamera,
    has_gps: v.hasGps,
  };
}

/** The columns of the real dimensions (X6), from a valid form. */
export const vehicleMeasureColumns = (v: VehicleFormValues) => ({
  height_cm: v.heightCm ?? null,
  width_cm: v.widthCm ?? null,
  length_cm: v.lengthCm ?? null,
  tare_kg: v.tareKg ?? null,
  max_gross_kg: v.maxGrossKg ?? null,
});

/** The text of the dimension fields of a form, from a unit's row (lengths in meters). */
export const vehicleMeasureTexts = (row: ReturnType<typeof vehicleMeasureColumns>) => ({
  heightM: cmToMeters(row.height_cm),
  widthM: cmToMeters(row.width_cm),
  lengthM: cmToMeters(row.length_cm),
  tareKg: row.tare_kg?.toString() ?? '',
  maxGrossKg: row.max_gross_kg?.toString() ?? '',
});
