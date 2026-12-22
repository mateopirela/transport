import { z } from 'zod';

import {
  AXLE_CONFIGURATIONS,
  axleConfiguration,
  BODY_TYPES,
  configurationsFor,
  grossCeilingKg,
  kgToTons,
  matchingUnitType,
  TRUCK_TYPES,
  type BodyType,
} from '../axle-configurations';
import { validationMessages as m } from '../copy/validation';
import { CARGO_TYPES, SPECIAL_REQUIREMENTS } from '../enums';
import { ANY_AXLES, MAX_DECLARED_VALUE_CENTS, MAX_HANDLING_MINUTES } from '../load-unit';
import {
  amountCentsField,
  enumField,
  enumList,
  formError,
  onlyWhenValid,
  optionalText,
  placeSchema,
  positiveNumber,
  requiredText,
  timeWindowSchema,
} from './common';

/** ~1 km: closer than this, origin and destination are treated as the same place. */
const SAME_PLACE_DEGREES = 0.01;

const AXLE_ANSWERS: [string, ...string[]] = [ANY_AXLES, ...AXLE_CONFIGURATIONS.map((c) => c.code)];

const handlingMinutes = z
  .int({ error: m.invalidOption })
  .positive({ error: m.invalidOption })
  .max(MAX_HANDLING_MINUTES, { error: m.invalidOption })
  .optional();

/** Form to create or edit a load (shipper web). */
export const loadFormSchema = z
  .object(
    {
      origin: placeSchema,
      destination: placeSchema,
      pickupWindow: timeWindowSchema,
      deliveryWindow: timeWindowSchema,
      cargoType: enumField(CARGO_TYPES),
      description: requiredText(500),
      weightKg: positiveNumber(80_000),
      volumeM3: positiveNumber(200).optional(),
      /** N2: the unit the client asks for, on N1's catalog. */
      truckType: enumField(TRUCK_TYPES),
      bodyType: enumField(BODY_TYPES as readonly [BodyType, ...BodyType[]]),
      /** Feet; of each trailer when there are two. */
      bodyLengthFt: z
        .int({ error: m.bodyLength })
        .min(6, { error: m.bodyLength })
        .max(60, { error: m.bodyLength }),
      doubleTrailer: z.boolean({ error: m.invalidOption }).default(false),
      /** A code of the catalog, or ANY_AXLES: Logística chooses. */
      axleConfiguration: z.enum(AXLE_ANSWERS, { error: m.loadAxles }),
      loadingMinutes: handlingMinutes,
      unloadingMinutes: handlingMinutes,
      specialRequirements: enumList(SPECIAL_REQUIREMENTS).default([]),
      /** Written requirements: Logística and, once contracted, the carrier's staff and operator. */
      requirementsText: optionalText(1000),
      /** Before IVA. Without it, the client asks for a quote. */
      proposedPriceCents: amountCentsField.optional(),
      /** Tolls the client estimates: part of the price, never added to it. */
      tollsCents: amountCentsField.optional(),
      declaredValueCents: z
        .int({ error: m.amount })
        .positive({ error: m.positiveNumber })
        .max(MAX_DECLARED_VALUE_CENTS, { error: m.amountTooHigh }),
      insuranceRequirements: optionalText(1000),
      /** Only for Logística and the manager of the contracted carrier. */
      managerNotes: optionalText(1000),
    },
    formError,
  )
  .refine(
    ({ pickupWindow, deliveryWindow }) =>
      Date.parse(deliveryWindow.end) > Date.parse(pickupWindow.start),
    { error: m.deliveryBeforePickup, path: ['deliveryWindow', 'end'], ...onlyWhenValid },
  )
  .refine(
    ({ origin, destination }) =>
      Math.abs(origin.lat - destination.lat) >= SAME_PLACE_DEGREES ||
      Math.abs(origin.lng - destination.lng) >= SAME_PLACE_DEGREES,
    { error: m.sameOriginDestination, path: ['destination'], ...onlyWhenValid },
  )
  .superRefine((load, ctx) => {
    if (
      load.tollsCents !== undefined &&
      load.proposedPriceCents !== undefined &&
      load.tollsCents >= load.proposedPriceCents
    ) {
      ctx.addIssue({ code: 'custom', message: m.tollsOverPrice, path: ['tollsCents'] });
    }
    if (load.doubleTrailer && load.truckType !== 'fifth_wheel') {
      ctx.addIssue({ code: 'custom', message: m.invalidOption, path: ['truckType'] });
    }
    const configuration = axleConfiguration(load.axleConfiguration);
    if (!configuration) return;
    if (!configurationsFor(load.truckType, load.doubleTrailer).includes(configuration)) {
      ctx.addIssue({ code: 'custom', message: m.loadAxles, path: ['axleConfiguration'] });
      return;
    }
    // The gross weight counts the empty unit too: cargo as heavy as it never
    // fits. The form shows what a usual unit takes (typicalCargoKg).
    const ceiling = grossCeilingKg(configuration);
    if (load.weightKg >= ceiling) {
      ctx.addIssue({
        code: 'custom',
        message: m.cargoOverAxles(kgToTons(ceiling)),
        path: ['axleConfiguration'],
      });
    }
  }, onlyWhenValid)
  .transform(({ axleConfiguration: axles, ...load }) => ({
    ...load,
    axleConfiguration: axles === ANY_AXLES ? undefined : axles,
    /** What units are matched with; Postgres derives it again (apply_load_unit). */
    unitType: matchingUnitType(load.truckType, load.bodyType) ?? load.bodyType,
  }));

export type LoadFormInput = z.input<typeof loadFormSchema>;
export type LoadFormValues = z.output<typeof loadFormSchema>;
