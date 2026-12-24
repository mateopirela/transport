// Pure helpers between the fleet forms of the carrier web (G10b) and the zod
// schemas shared with the app (vehicleFormSchema, operatorDraftSchema,
// availabilityFormSchema, carrierRouteFormSchema). Unit-tested; the schemas
// decide what is valid.
import {
  metersToCm,
  parseNumberInput,
  truckFormTexts,
  truckSchemaInput,
  vehicleMeasureTexts,
  type Tables,
  type TruckRow,
} from '@transport/shared';

export { parseNumberInput };

type Entries = Record<string, string>;

/** Input for `vehicleFormSchema` from the form's text entries and checked features. */
export function vehicleSchemaInput(entries: Entries, features: readonly string[]) {
  // Body and capacity belong to the unit that carries the cargo, never to a tractor.
  const truck = truckSchemaInput(entries);
  const tractor = truck.kind === 'tractor';
  return {
    ...truck,
    plate: entries.plate,
    fleetNumber: entries.fleetNumber,
    modelYear: parseNumberInput(entries.modelYear),
    capacityM3: tractor ? undefined : parseNumberInput(entries.capacityM3),
    features: tractor ? [] : [...features],
    heightCm: metersToCm(parseNumberInput(entries.heightM)),
    widthCm: metersToCm(parseNumberInput(entries.widthM)),
    lengthCm: metersToCm(parseNumberInput(entries.lengthM)),
    tareKg: parseNumberInput(entries.tareKg),
    maxGrossKg: parseNumberInput(entries.maxGrossKg),
  };
}

export type VehicleFormRow = TruckRow &
  Pick<
    Tables<'vehicles'>,
    | 'plate'
    | 'fleet_number'
    | 'model_year'
    | 'capacity_m3'
    | 'height_cm'
    | 'width_cm'
    | 'length_cm'
    | 'tare_kg'
    | 'max_gross_kg'
  >;

/** The form's values from a unit row (to edit it). Features are checkboxes, apart. */
export function vehicleFormValues(row: VehicleFormRow): Entries {
  return {
    plate: row.plate,
    fleetNumber: row.fleet_number ?? '',
    modelYear: row.model_year?.toString() ?? '',
    capacityM3: row.capacity_m3?.toString() ?? '',
    ...truckFormTexts(row),
    ...vehicleMeasureTexts(row),
  };
}

export type OperatorFormRow = Pick<
  Tables<'operators'>,
  'full_name' | 'email' | 'phone' | 'license_number' | 'license_type' | 'license_expires_on'
>;

/** The form's values from an operator row (to edit it). */
export function operatorFormValues(row: OperatorFormRow): Entries {
  return {
    fullName: row.full_name,
    email: row.email ?? '',
    phone: row.phone ?? '',
    licenseNumber: row.license_number ?? '',
    licenseType: row.license_type ?? '',
    licenseExpiresOn: row.license_expires_on ?? '',
  };
}

/** Flash parameter of the screen a successful write redirects to (`alta`, `baja`, `liberada`). */
export const FLEET_FLASH_PARAM = 'aviso';

const FLEET_FLASHES = ['alta', 'baja', 'liberada'] as const;
export type FleetFlash = (typeof FLEET_FLASHES)[number];

/** The flash of a fleet screen from its query parameter, or null. */
export function parseFleetFlash(value: string | string[] | undefined): FleetFlash | null {
  const raw = Array.isArray(value) ? value[0] : value;
  return FLEET_FLASHES.find((flash) => flash === raw) ?? null;
}

/** Input for `operatorDraftSchema` from the form's entries (a blank license type is none). */
export function operatorSchemaInput(entries: Entries) {
  return {
    fullName: entries.fullName,
    email: entries.email,
    phone: entries.phone,
    licenseNumber: entries.licenseNumber,
    licenseType: entries.licenseType || undefined,
    licenseExpiresOn: entries.licenseExpiresOn,
  };
}

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type AssignTruckInput =
  | { ok: true; operatorId: string; vehicleId: string | null }
  | { ok: false; error: 'invalid_operator' | 'invalid_vehicle' };

/**
 * Parses the assign-truck form entries. A blank `vehicleId` means unassign
 * (`vehicleId: null`); anything else must be a valid uuid, as the operator id.
 */
export function parseOperatorTruckAssignment(entries: Entries): AssignTruckInput {
  const operatorId = (entries.operatorId ?? '').trim();
  if (!UUID_PATTERN.test(operatorId)) return { ok: false, error: 'invalid_operator' };

  const vehicleId = (entries.vehicleId ?? '').trim();
  if (vehicleId === '') return { ok: true, operatorId, vehicleId: null };
  if (!UUID_PATTERN.test(vehicleId)) return { ok: false, error: 'invalid_vehicle' };

  return { ok: true, operatorId, vehicleId };
}
