// Load form <-> loadFormSchema (packages/shared). Pure, so the browser
// (instant feedback) and the server action (authoritative) validate the same
// way, and it can be unit-tested.
import {
  configurationsFor,
  loadFormSchema,
  loadTruck,
  loadUnitAnswers,
  mexicoCityDateTime,
  mexicoCityParts,
  OTHER_LENGTH,
  ANY_AXLES,
  BODY_LENGTHS_FT,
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

/** Pesos typed by a person → cents; empty → undefined, garbage → NaN ("monto no válido"). */
function toAmount(value: string | undefined): number | undefined {
  if (!value?.trim()) return undefined;
  return parsePesosToCents(value) ?? Number.NaN;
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
  const truck = loadTruck(entries.truck);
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
    truckType: truck?.truckType,
    doubleTrailer: truck?.doubleTrailer,
    bodyType: entries.bodyType,
    bodyLengthFt: toNumber(
      entries.bodyLength === OTHER_LENGTH ? entries.bodyLengthOther : entries.bodyLength,
    ),
    axleConfiguration: entries.axleConfiguration,
    loadingMinutes: toNumber(entries.loadingMinutes),
    unloadingMinutes: toNumber(entries.unloadingMinutes),
    specialRequirements: [...specialRequirements],
    requirementsText: entries.requirementsText,
    proposedPriceCents: toAmount(entries.price),
    tollsCents: toAmount(entries.tolls),
    declaredValueCents: toAmount(entries.declaredValue),
    insuranceRequirements: entries.insuranceRequirements,
    managerNotes: entries.managerNotes,
  };
}

/** The schema keys whose field has another name. */
const FIELD_OF_KEY: Record<string, string> = {
  proposedPriceCents: 'price',
  tollsCents: 'tolls',
  declaredValueCents: 'declaredValue',
  truckType: 'truck',
  bodyLengthFt: 'bodyLength',
};

/** The form field that shows the error of a schema path. */
export function fieldForPath(path: readonly PropertyKey[]): string {
  const [head, sub] = path.map(String);
  if (head === 'pickupWindow' || head === 'deliveryWindow') {
    return WINDOW_FIELDS[head][sub === 'end' ? 1 : 0];
  }
  return (head && FIELD_OF_KEY[head]) ?? head ?? '';
}

export type ParsedLoadForm =
  { success: true; data: LoadFormValues } | { success: false; state: FormState };

/** Validates the submitted entries. `values` refill the form on error. */
export function parseLoadForm(
  entries: Record<string, string>,
  specialRequirements: readonly string[],
): ParsedLoadForm {
  const parsed = loadFormSchema.safeParse(toLoadInput(entries, specialRequirements));
  if (parsed.success) return { success: true, data: parsed.data };
  const fieldErrors: Record<string, string> = {};
  for (const issue of parsed.error.issues) {
    const key = fieldForPath(issue.path);
    if (key) fieldErrors[key] ??= issue.message;
  }
  return {
    success: false,
    state: {
      fieldErrors,
      values: { ...entries, specialRequirements: specialRequirements.join(',') },
    },
  };
}

export type ParsedBrokeredLoadForm =
  | { success: true; data: LoadFormValues; targetPriceCents: number | null }
  | { success: false; state: FormState };

/**
 * A load sent to the platform (I6): its price is the client's target, or null
 * ("Por cotizar") when empty. The RPC takes it apart from the load, whose own
 * price is the carriers' rate and Logística's to set.
 */
export function parseBrokeredLoadForm(
  entries: Record<string, string>,
  specialRequirements: readonly string[],
): ParsedBrokeredLoadForm {
  const parsed = parseLoadForm(entries, specialRequirements);
  if (!parsed.success) return parsed;
  return { ...parsed, targetPriceCents: parsed.data.proposedPriceCents ?? null };
}

/** The submit buttons of a new load (the form's `intent`). */
export const DRAFT_INTENT = 'draft';

export const SEND_INTENT = 'send';

/**
 * What a new load's form asks for: to keep a draft, or to send it to
 * Logística (N-D4). Anything but the draft's button sends it.
 */
export function newLoadIntent(intent: string | null | undefined): 'draft' | 'send' {
  return intent === DRAFT_INTENT ? DRAFT_INTENT : SEND_INTENT;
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

/** What the client wrote that not everyone who reads the load may see (N2, client_loads). */
export interface LoadPrivateDetails {
  requirements_text: string | null;
  manager_notes: string | null;
  tolls_cents: number | null;
  declared_value_cents: number | null;
  insurance_requirements: string | null;
}

/** The columns of a load the edit form fills (no price: a draft without one, or a load to quote). */
type LoadRow = Omit<
  Tables<'loads'>,
  'proposed_price_cents' | 'origin_location' | 'destination_location'
> & { proposed_price_cents: number | null } & LoadPrivateDetails;

const amountText = (cents: number | null) => (cents === null ? '' : centsToPesosText(cents));

/**
 * The unit of the edit form. A load from before N2 fills only what it said;
 * the length and the axles are asked before saving it.
 */
function unitValues(load: LoadRow) {
  const { truck, body } = loadUnitAnswers(load);
  const length = load.body_length_ft === null ? '' : String(load.body_length_ft);
  const usual = length === '' || BODY_LENGTHS_FT.some((feet) => String(feet) === length);
  return {
    truck,
    bodyType: body,
    bodyLength: usual ? length : OTHER_LENGTH,
    bodyLengthOther: usual ? '' : length,
    axleConfiguration: load.axle_configuration ?? (load.truck_type === null ? '' : ANY_AXLES),
  };
}

/** The axles on offer for a truck of the form (none until one is chosen). */
export function axlesOfTruck(value: string) {
  const truck = loadTruck(value);
  return truck ? configurationsFor(truck.truckType, truck.doubleTrailer) : [];
}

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
    ...unitValues(load),
    loadingMinutes: load.loading_minutes === null ? '' : String(load.loading_minutes),
    unloadingMinutes: load.unloading_minutes === null ? '' : String(load.unloading_minutes),
    specialRequirements: load.special_requirements.join(','),
    requirementsText: load.requirements_text ?? '',
    price: amountText(load.proposed_price_cents),
    tolls: amountText(load.tolls_cents),
    declaredValue: amountText(load.declared_value_cents),
    insuranceRequirements: load.insurance_requirements ?? '',
    // The notes of a load published before N2 are where they were.
    managerNotes: load.manager_notes ?? load.notes ?? '',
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
