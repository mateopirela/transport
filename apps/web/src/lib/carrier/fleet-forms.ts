// Pure helpers between the fleet forms of the carrier web (G10b) and the zod
// schemas shared with the app (vehicleFormSchema, operatorDraftSchema,
// availabilityFormSchema, carrierRouteFormSchema). Unit-tested; the schemas
// decide what is valid.
import {
  fleetCopy,
  metersToCm,
  parseNumberInput,
  truckFormTexts,
  truckSchemaInput,
  uuidField,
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

// ---------------------------------------------------------------------------
// The truck of an operator (vehicles.current_operator_id, Q2)
// ---------------------------------------------------------------------------

/** The value of the option that leaves the operator without a truck. */
export const NO_TRUCK = 'none';

export type OperatorTruckRow = Pick<
  Tables<'vehicles'>,
  'id' | 'plate' | 'fleet_number' | 'business_unit_id' | 'current_operator_id'
>;

export interface FleetTruck {
  id: string;
  name: string;
  /** Who drives it today. */
  holder: { id: string; name: string } | null;
}

/** A truck by its plate and, if it has one, its fleet number: "41AK7F · TRN-01". */
export function truckName(row: Pick<OperatorTruckRow, 'plate' | 'fleet_number'>): string {
  return row.fleet_number ? `${row.plate} · ${row.fleet_number}` : row.plate;
}

function append(groups: Map<string, FleetTruck[]>, key: string, truck: FleetTruck): void {
  const group = groups.get(key);
  if (group) group.push(truck);
  else groups.set(key, [truck]);
}

/**
 * The active trucks as the operators' screens need them: the ones each
 * business unit may give (only those of the operator's own are offered) and
 * the ones each operator drives, in the order received. Usually one per
 * operator; units saved before Q2 may name the same operator twice.
 */
export function trucksByOperator(
  rows: readonly OperatorTruckRow[],
  operatorNames: ReadonlyMap<string, string>,
): {
  ofBusinessUnit: ReadonlyMap<string, FleetTruck[]>;
  ofOperator: ReadonlyMap<string, FleetTruck[]>;
} {
  const ofBusinessUnit = new Map<string, FleetTruck[]>();
  const ofOperator = new Map<string, FleetTruck[]>();
  for (const row of rows) {
    const holderId = row.current_operator_id;
    const truck: FleetTruck = {
      id: row.id,
      name: truckName(row),
      holder: holderId
        ? {
            id: holderId,
            name: operatorNames.get(holderId) ?? fleetCopy.operators.truck.anotherOperator,
          }
        : null,
    };
    append(ofBusinessUnit, row.business_unit_id, truck);
    if (holderId) append(ofOperator, holderId, truck);
  }
  return { ofBusinessUnit, ofOperator };
}

export type OperatorTruckInput =
  | {
      ok: true;
      operatorId: string;
      /** The truck to give them, or null to leave them without one. */
      vehicleId: string | null;
      /** The operator the user agreed to take the truck from. */
      replacesId: string | null;
    }
  | { ok: false; invalid: 'operator' | 'truck' };

/**
 * What the truck form of an operator asks for. Leaving them without a truck is
 * an option of its own (NO_TRUCK): a form that names no truck is refused and
 * never read as a removal.
 */
export function parseOperatorTruck(entries: Entries): OperatorTruckInput {
  const operator = uuidField.safeParse(entries.operatorId);
  if (!operator.success) return { ok: false, invalid: 'operator' };
  if (entries.vehicleId === NO_TRUCK) {
    return { ok: true, operatorId: operator.data, vehicleId: null, replacesId: null };
  }
  const vehicle = uuidField.safeParse(entries.vehicleId);
  if (!vehicle.success) return { ok: false, invalid: 'truck' };
  const replaces = uuidField.safeParse(entries.replacesId);
  return {
    ok: true,
    operatorId: operator.data,
    vehicleId: vehicle.data,
    replacesId: replaces.success ? replaces.data : null,
  };
}
