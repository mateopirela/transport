// The corrections of a load the client already sent (N10). correct_load writes
// the history and decides what needs a new price; this reads its JSON, which
// the screens never trust to have the shape they expect.
import { BODY_TYPES, TRUCK_TYPES } from './axle-configurations';
import {
  CARGO_TYPES,
  SPECIAL_REQUIREMENTS,
  UNIT_TYPES,
  type CargoType,
  type SpecialRequirement,
} from './enums';
import type { LoadUnitRow } from './load-unit';

/** The fields load_change_list compares, in its order; the target goes last. */
export const LOAD_CHANGE_FIELDS = [
  'origin',
  'destination',
  'pickup_window',
  'delivery_window',
  'cargo_type',
  'description',
  'weight_kg',
  'volume_m3',
  'unit',
  'loading_minutes',
  'unloading_minutes',
  'special_requirements',
  'requirements_text',
  'declared_value_cents',
  'insurance_requirements',
  'manager_notes',
  'tolls_cents',
  'target_price_cents',
] as const;
export type LoadChangeField = (typeof LOAD_CHANGE_FIELDS)[number];

/** One change of a correction: from what to what, and whether Logística must review it. */
export interface LoadChange {
  field: LoadChangeField;
  from: unknown;
  to: unknown;
  review: boolean;
}

type Json = Record<string, unknown>;
const isObject = (value: unknown): value is Json =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const oneOf = <T extends string>(list: readonly T[], value: unknown): T | null =>
  list.find((item) => item === value) ?? null;

/** The changes of a row of logistics_load_changes; what is not one is left out. */
export function parseLoadChanges(value: unknown): LoadChange[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((item: unknown) => {
    if (!isObject(item)) return [];
    const field = oneOf(LOAD_CHANGE_FIELDS, item.field);
    return field
      ? [{ field, from: item.from ?? null, to: item.to ?? null, review: item.review === true }]
      : [];
  });
}

export type LoadChangeValue =
  | { kind: 'place'; address: string; city: string; state: string; lat: number; lng: number }
  | { kind: 'window'; start: string; end: string }
  | { kind: 'cargo'; cargo: CargoType }
  | { kind: 'weight'; kg: number }
  | { kind: 'volume'; m3: number }
  | { kind: 'unit'; unit: LoadUnitRow }
  | { kind: 'minutes'; minutes: number }
  | { kind: 'requirements'; requirements: SpecialRequirement[] }
  | { kind: 'money'; cents: number }
  | { kind: 'text'; text: string };

/** One side of a change with its type, or null when there was nothing (or it is not readable). */
export function loadChangeValue(field: LoadChangeField, value: unknown): LoadChangeValue | null {
  const amount = typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : null;
  switch (field) {
    case 'origin':
    case 'destination': {
      if (!isObject(value)) return null;
      const { address, city, state, lat, lng } = value;
      return typeof address === 'string' &&
        typeof city === 'string' &&
        typeof state === 'string' &&
        typeof lat === 'number' &&
        typeof lng === 'number'
        ? { kind: 'place', address, city, state, lat, lng }
        : null;
    }
    case 'pickup_window':
    case 'delivery_window': {
      if (!isObject(value)) return null;
      const { start, end } = value;
      return typeof start === 'string' && typeof end === 'string'
        ? { kind: 'window', start, end }
        : null;
    }
    case 'cargo_type': {
      const cargo = oneOf(CARGO_TYPES, value);
      return cargo && { kind: 'cargo', cargo };
    }
    case 'weight_kg':
      return amount === null ? null : { kind: 'weight', kg: amount };
    case 'volume_m3':
      return amount === null ? null : { kind: 'volume', m3: amount };
    case 'unit': {
      if (!isObject(value)) return null;
      const unitType = oneOf(UNIT_TYPES, value.unitType);
      if (!unitType) return null;
      return {
        kind: 'unit',
        unit: {
          unit_type: unitType,
          truck_type: oneOf(TRUCK_TYPES, value.truckType),
          body_type: oneOf(BODY_TYPES, value.bodyType),
          body_length_ft: typeof value.bodyLengthFt === 'number' ? value.bodyLengthFt : null,
          double_trailer: typeof value.doubleTrailer === 'boolean' ? value.doubleTrailer : null,
          axle_configuration:
            typeof value.axleConfiguration === 'string' ? value.axleConfiguration : null,
        },
      };
    }
    case 'loading_minutes':
    case 'unloading_minutes':
      return amount === null ? null : { kind: 'minutes', minutes: amount };
    case 'special_requirements':
      return Array.isArray(value)
        ? {
            kind: 'requirements',
            requirements: SPECIAL_REQUIREMENTS.filter((item) => value.includes(item)),
          }
        : null;
    case 'declared_value_cents':
    case 'tolls_cents':
    case 'target_price_cents':
      return amount !== null && Number.isSafeInteger(amount)
        ? { kind: 'money', cents: amount }
        : null;
    case 'description':
    case 'requirements_text':
    case 'insurance_requirements':
    case 'manager_notes':
      return typeof value === 'string' && value !== '' ? { kind: 'text', text: value } : null;
  }
}
