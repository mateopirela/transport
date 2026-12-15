import { z } from 'zod';

import { validationMessages as m } from '../copy/validation';
import { SPECIAL_REQUIREMENTS, UNIT_TYPES, VEHICLE_KINDS } from '../enums';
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

/** Form to register a tractor, rigid truck or trailer (carrier app). */
export const vehicleFormSchema = z
  .object(
    {
      kind: enumField(VEHICLE_KINDS),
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
      unitType: enumField(UNIT_TYPES).optional(),
      capacityKg: positiveNumber(80_000).optional(),
      capacityM3: positiveNumber(200).optional(),
      features: enumList(SPECIAL_REQUIREMENTS).default([]),
      /** Axles of the truck with its trailer (H4): pick the toll class; empty = the default. */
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
    if (
      vehicle.tareKg !== undefined &&
      vehicle.maxGrossKg !== undefined &&
      vehicle.tareKg >= vehicle.maxGrossKg
    ) {
      ctx.addIssue({ code: 'custom', message: m.tareBelowGross, path: ['tareKg'] });
    }
    if (vehicle.kind === 'tractor') {
      for (const field of ['unitType', 'capacityKg', 'capacityM3'] as const) {
        if (vehicle[field] !== undefined) {
          ctx.addIssue({ code: 'custom', message: m.tractorNoBody, path: [field] });
        }
      }
      return;
    }
    if (vehicle.unitType === undefined) {
      ctx.addIssue({ code: 'custom', message: m.unitTypeRequired, path: ['unitType'] });
    }
    if (vehicle.capacityKg === undefined) {
      ctx.addIssue({ code: 'custom', message: m.capacityRequired, path: ['capacityKg'] });
    }
  }, onlyWhenValid);

export type VehicleFormInput = z.input<typeof vehicleFormSchema>;
export type VehicleFormValues = z.output<typeof vehicleFormSchema>;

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
