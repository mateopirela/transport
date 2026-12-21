// Load form <-> loadFormSchema (packages/shared). Pure, so the browser
// (instant feedback) and the server action (authoritative) validate the same
// way, and it can be unit-tested.
import {
  brokeredCopy,
  loadFormSchema,
  mexicoCityDateTime,
  mexicoCityParts,
  isValidTruckConfig,
  parsePesosToCents,
  toCents,
  type LoadFormInput,
  type LoadFormValues,
  type Tables,
} from '@transport/shared';

import type { FormState } from '../forms';

export const PLACE_FIELDS = ['address', 'city', 'state', 'lat', 'lng', 'placeId'] as const;
export type PlaceKey = 'origin' | 'destination';

/** A place as the form keeps it: text values of its hidden inputs. */
export type PlaceValue = Record<(typeof PLACE_FIELDS)[number], string>;

const WINDOW_FIELDS = {
  pickupWindow: ['pickupStart', 'pickupEnd'],
  deliveryWindow: ['deliveryStart', 'deliveryEnd'],
} as const;

/** `datetime-local` value (wall clock in Mexico City) → ISO with offset. */
function toTimestamp(value: string | undefined): string | undefined {
  const [date, time] = (value ?? '').split('T');
  return (date && time && mexicoCityDateTime(date, time.slice(0, 5))) || undefined;
}

/** Number typed by a person ("1,200.5"); empty → undefined, garbage → NaN. */
function toNumber(value: string | undefined): number | undefined {
  const text = value?.replaceAll(',', '').trim();
  return text ? Number(text) : undefined;
}

function toPlace(entries: Record<string, string>, key: PlaceKey) {
  const get = (field: string) => entries[`${key}.${field}`];
  // Nothing picked: the schema reports "selecciona una ubicación".
  if (!get('address') && !get('lat')) return undefined;
  return {
    address: get('address') ?? '',
    city: get('city') ?? '',
    state: get('state') ?? '',
    lat: toNumber(get('lat')) ?? Number.NaN,
    lng: toNumber(get('lng')) ?? Number.NaN,
    placeId: get('placeId'),
  };
}

/**
 * Flat form entries (see LoadForm) → the shape loadFormSchema expects. Not
 * validated: missing or malformed values stay undefined/NaN for the schema.
 */
export function toLoadInput(
  entries: Record<string, string>,
  specialRequirements: readonly string[],
): Record<keyof LoadFormInput, unknown> {
  const price = entries.price ? parsePesosToCents(entries.price) : undefined;
  return {
    origin: toPlace(entries, 'origin'),
    destination: toPlace(entries, 'destination'),
    pickupWindow: {
      start: toTimestamp(entries.pickupStart),
      end: toTimestamp(entries.pickupEnd),
    },
    deliveryWindow: {
      start: toTimestamp(entries.deliveryStart),
      end: toTimestamp(entries.deliveryEnd),
    },
    cargoType: entries.cargoType,
    description: entries.description,
    weightKg: toNumber(entries.weightKg),
    volumeM3: toNumber(entries.volumeM3),
    unitType: entries.unitType,
    specialRequirements: [...specialRequirements],
    // A price that does not parse is NaN, so it reports "monto no válido".
    proposedPriceCents: price === null ? Number.NaN : price,
    notes: entries.notes,
  };
}

/** The form field that shows the error of a schema path. */
export function fieldForPath(path: readonly PropertyKey[]): string {
  const [head, sub] = path.map(String);
  if (head === 'pickupWindow' || head === 'deliveryWindow') {
    return WINDOW_FIELDS[head][sub === 'end' ? 1 : 0];
  }
  if (head === 'proposedPriceCents') return 'price';
  return head ?? '';
}

/** Client requirements of a load (equipment, times, tolls, insurance, notes). */
export type LoadRequirementsValues = {
  equipmentType: string;
  trailerLengthFt: number;
  trailerAxles: number;
  tractorAxles: number;
  extraRequirements: string | null;
  managerNotes: string | null;
  priceExcludesVat: boolean;
  loadingMinutes: number | null;
  unloadingMinutes: number | null;
  includeTolls: boolean;
  tollEstimateCents: number | null;
  declaredValueCents: number | null;
  insuranceRequirements: string | null;
};

// UI texts of these validations live next to the form fields they describe.
const REQUIREMENT_ERRORS = {
  equipmentType: 'Selecciona el tipo de unidad.',
  trailerLengthFt: 'Selecciona un tamaño válido para el tipo de unidad.',
  trailerAxles: 'Esa combinación de tipo, tamaño y ejes no es válida.',
  tractorAxles: 'Indica los ejes del tractor.',
  minutes: 'Indica un tiempo en minutos entre 0 y 1440.',
  amount: 'Monto no válido.',
  text: 'El texto es demasiado largo (máximo 2000 caracteres).',
} as const;

const MAX_TEXT_LENGTH = 2000;
const MAX_MINUTES = 24 * 60;

type RequirementsResult =
  | { success: true; data: LoadRequirementsValues }
  | { success: false; errors: Record<string, string> };

function toPositiveInt(value: string | undefined): number | undefined {
  const number = toNumber(value);
  return number !== undefined && Number.isInteger(number) && number > 0 ? number : undefined;
}

/** Validates the fields a client adds on top of loadFormSchema. */
export function parseRequirements(entries: Record<string, string>): RequirementsResult {
  const errors: Record<string, string> = {};

  const equipmentType = entries.equipmentType?.trim() ?? '';
  const trailerLengthFt = toPositiveInt(entries.trailerLengthFt);
  const trailerAxles = toPositiveInt(entries.trailerAxles);
  const tractorAxles = toPositiveInt(entries.tractorAxles);
  if (!equipmentType) errors.equipmentType = REQUIREMENT_ERRORS.equipmentType;
  if (trailerLengthFt === undefined) errors.trailerLengthFt = REQUIREMENT_ERRORS.trailerLengthFt;
  if (trailerAxles === undefined) errors.trailerAxles = REQUIREMENT_ERRORS.trailerAxles;
  if (tractorAxles === undefined) errors.tractorAxles = REQUIREMENT_ERRORS.tractorAxles;
  if (
    equipmentType &&
    trailerLengthFt !== undefined &&
    trailerAxles !== undefined &&
    tractorAxles !== undefined &&
    !isValidTruckConfig({ equipmentType, trailerLengthFt, trailerAxles, tractorAxles })
  ) {
    errors.trailerAxles = REQUIREMENT_ERRORS.trailerAxles;
  }

  const minutes = (field: 'loadingMinutes' | 'unloadingMinutes'): number | null => {
    const number = toNumber(entries[field]);
    if (number === undefined) return null;
    if (!Number.isInteger(number) || number < 0 || number > MAX_MINUTES) {
      errors[field] = REQUIREMENT_ERRORS.minutes;
      return null;
    }
    return number;
  };
  const loadingMinutes = minutes('loadingMinutes');
  const unloadingMinutes = minutes('unloadingMinutes');

  const cents = (field: 'tollEstimate' | 'declaredValue'): number | null => {
    const text = entries[field]?.trim() ?? '';
    if (!text) return null;
    const value = parsePesosToCents(text);
    if (value === null || value < 0) {
      errors[field] = REQUIREMENT_ERRORS.amount;
      return null;
    }
    return value;
  };
  const includeTolls = entries.includeTolls === 'on';
  const tollEstimateCents = includeTolls ? cents('tollEstimate') : null;
  const declaredValueCents = cents('declaredValue');

  const text = (field: 'extraRequirements' | 'managerNotes' | 'insuranceRequirements') => {
    const value = entries[field]?.trim() ?? '';
    if (value.length > MAX_TEXT_LENGTH) errors[field] = REQUIREMENT_ERRORS.text;
    return value === '' ? null : value;
  };
  const extraRequirements = text('extraRequirements');
  const managerNotes = text('managerNotes');
  const insuranceRequirements = text('insuranceRequirements');

  if (Object.keys(errors).length > 0) return { success: false, errors };
  return {
    success: true,
    data: {
      equipmentType,
      trailerLengthFt: trailerLengthFt as number,
      trailerAxles: trailerAxles as number,
      tractorAxles: tractorAxles as number,
      extraRequirements,
      managerNotes,
      // Rates are always quoted without VAT unless the form says otherwise.
      priceExcludesVat: entries.priceExcludesVat !== 'off',
      loadingMinutes,
      unloadingMinutes,
      includeTolls,
      tollEstimateCents,
      declaredValueCents,
      insuranceRequirements,
    },
  };
}

export type ParsedLoadForm =
  | { success: true; data: LoadFormValues; requirements: LoadRequirementsValues }
  | { success: false; state: FormState };

/** Validates the submitted entries. `values` refill the form on error. */
export function parseLoadForm(
  entries: Record<string, string>,
  specialRequirements: readonly string[],
): ParsedLoadForm {
  const parsed = loadFormSchema.safeParse(toLoadInput(entries, specialRequirements));
  const requirements = parseRequirements(entries);
  if (parsed.success && requirements.success) {
    return { success: true, data: parsed.data, requirements: requirements.data };
  }
  const fieldErrors: Record<string, string> = {};
  if (!parsed.success) {
    for (const issue of parsed.error.issues) {
      const key = fieldForPath(issue.path);
      if (key) fieldErrors[key] ??= issue.message;
    }
  }
  if (!requirements.success) {
    for (const [key, message] of Object.entries(requirements.errors)) {
      fieldErrors[key] ??= message;
    }
  }
  return {
    success: false,
    state: {
      fieldErrors,
      values: { ...entries, specialRequirements: specialRequirements.join(',') },
    },
  };
}

/** The checkbox of the new load form that sends it to the platform (I6). */
export const BROKERED_FIELD = 'brokered';

/** Whether the submitted form asks the platform to find the carrier (I6, D39). */
export function isBrokeredForm(entries: Record<string, string>): boolean {
  return entries[BROKERED_FIELD] === 'on';
}

export type ParsedBrokeredLoadForm =
  | {
      success: true;
      data: LoadFormValues;
      requirements: LoadRequirementsValues;
      targetPriceCents: number | null;
    }
  | { success: false; state: FormState };

/**
 * A load sent to the platform (I6): the same fields, except that the price is
 * the client's optional target ("Por cotizar" when empty). The RPC ignores
 * the load's price (Transport sets the carriers' rate), so an empty target
 * only stands in for it to validate the rest.
 */
export function parseBrokeredLoadForm(
  entries: Record<string, string>,
  specialRequirements: readonly string[],
): ParsedBrokeredLoadForm {
  const target = entries.price?.trim() ?? '';
  const parsed = parseLoadForm(
    { ...entries, price: target === '' ? '1' : target },
    specialRequirements,
  );
  if (!parsed.success) {
    return {
      success: false,
      state: { ...parsed.state, values: { ...parsed.state.values, price: entries.price ?? '' } },
    };
  }
  return {
    success: true,
    data: parsed.data,
    requirements: parsed.requirements,
    targetPriceCents: target === '' ? null : parsed.data.proposedPriceCents,
  };
}

/** The submit buttons of a new load (the form's `intent`). */
export const DRAFT_INTENT = 'draft';

/** What a new load's form asks for: to keep a draft, or to send it to the platform (I6). */
export function newLoadIntent(
  entries: Record<string, string>,
  intent: string | null | undefined,
): 'draft' | 'send' | 'publish' {
  if (intent === DRAFT_INTENT) return 'draft';
  return isBrokeredForm(entries) ? 'send' : 'publish';
}

/**
 * A draft of a load that will go to the platform (W2, D39-E1): a stored load
 * needs a price, so an empty target says how to go on without one.
 */
export function parseDraftForPlatform(
  entries: Record<string, string>,
  specialRequirements: readonly string[],
): ParsedLoadForm {
  const parsed = parseLoadForm(entries, specialRequirements);
  if (parsed.success || (entries.price?.trim() ?? '') !== '') return parsed;
  return {
    success: false,
    state: {
      ...parsed.state,
      fieldErrors: { ...parsed.state.fieldErrors, price: brokeredCopy.shipper.draftPrice },
    },
  };
}

/** Cents → the text a person would type: 1250050 → "12500.50". */
export function centsToPesosText(cents: number | string): string {
  const value = toCents(cents);
  const rest = String(value % 100).padStart(2, '0');
  return rest === '00' ? String(Math.trunc(value / 100)) : `${Math.trunc(value / 100)}.${rest}`;
}

/**
 * ISO timestamp → `datetime-local` value in Mexico City. A stored date the
 * browser cannot read (past year 9999 in UTC) leaves the field empty for the
 * client to fill in again, instead of failing the edit screen.
 */
export function toLocalInput(timestamp: string): string {
  const value = new Date(timestamp);
  if (Number.isNaN(value.getTime())) return '';
  const { date, time } = mexicoCityParts(value);
  return `${date}T${time}`;
}

/** The columns of a load the edit form fills (its price is null only for a brokered load, I6). */
type LoadRow = Omit<
  Tables<'loads'>,
  'proposed_price_cents' | 'origin_location' | 'destination_location'
> & { proposed_price_cents: number | null };

/** A stored load → the form's initial values (edit screen). */
export function loadToFormValues(load: LoadRow): Record<string, string> {
  const place = (key: PlaceKey) => ({
    [`${key}.address`]: load[`${key}_address`],
    [`${key}.city`]: load[`${key}_city`],
    [`${key}.state`]: load[`${key}_state`],
    [`${key}.lat`]: String(load[`${key}_lat`]),
    [`${key}.lng`]: String(load[`${key}_lng`]),
    [`${key}.placeId`]: load[`${key}_place_id`] ?? '',
  });
  return {
    ...place('origin'),
    ...place('destination'),
    pickupStart: toLocalInput(load.pickup_window_start),
    pickupEnd: toLocalInput(load.pickup_window_end),
    deliveryStart: toLocalInput(load.delivery_window_start),
    deliveryEnd: toLocalInput(load.delivery_window_end),
    cargoType: load.cargo_type,
    description: load.description,
    weightKg: String(load.weight_kg),
    volumeM3: load.volume_m3 === null ? '' : String(load.volume_m3),
    unitType: load.unit_type,
    specialRequirements: load.special_requirements.join(','),
    price: load.proposed_price_cents === null ? '' : centsToPesosText(load.proposed_price_cents),
    notes: load.notes ?? '',
    equipmentType: load.equipment_type ?? '',
    trailerLengthFt: load.trailer_length_ft === null ? '' : String(load.trailer_length_ft),
    trailerAxles: load.trailer_axles === null ? '' : String(load.trailer_axles),
    tractorAxles: load.tractor_axles === null ? '' : String(load.tractor_axles),
    extraRequirements: load.extra_requirements ?? '',
    managerNotes: load.manager_notes ?? '',
    priceExcludesVat: load.price_excludes_vat === false ? 'off' : 'on',
    loadingMinutes: load.loading_minutes === null ? '' : String(load.loading_minutes),
    unloadingMinutes: load.unloading_minutes === null ? '' : String(load.unloading_minutes),
    includeTolls: load.include_tolls ? 'on' : '',
    tollEstimate:
      load.toll_estimate_cents === null ? '' : centsToPesosText(load.toll_estimate_cents),
    declaredValue:
      load.declared_value_cents === null ? '' : centsToPesosText(load.declared_value_cents),
    insuranceRequirements: load.insurance_requirements ?? '',
  };
}

/** The place stored in the form values, or null when it is incomplete. */
export function placeFromValues(
  values: Record<string, string> | undefined,
  key: PlaceKey,
): PlaceValue | null {
  const place = Object.fromEntries(
    PLACE_FIELDS.map((field) => [field, values?.[`${key}.${field}`] ?? '']),
  ) as PlaceValue;
  const valid = place.address && Number.isFinite(Number.parseFloat(place.lat));
  return valid && Number.isFinite(Number.parseFloat(place.lng)) ? place : null;
}
