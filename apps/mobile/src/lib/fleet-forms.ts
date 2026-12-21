import {
  metersToCm,
  parseNumberInput,
  truckFormTexts,
  truckSchemaInput,
  vehicleMeasureColumns,
  vehicleMeasureTexts,
  vehicleTruckColumns,
  type SpecialRequirement,
  type Tables,
  type TablesInsert,
  type TruckFormTexts,
  type TruckRow,
  type VehicleFormValues,
} from '@transport/shared';

// Pure helpers between the fleet forms (text inputs) and the database rows.

export { parseNumberInput };

/** What the vehicle form edits, as text where the input is free text. */
export interface VehicleFormState extends TruckFormTexts {
  plate: string;
  fleetNumber: string;
  modelYear: string;
  capacityM3: string;
  features: SpecialRequirement[];
  /** Real dimensions (X6): meters and kg; blank uses the typical ones of its kind. */
  heightM: string;
  widthM: string;
  lengthM: string;
  tareKg: string;
  maxGrossKg: string;
}

export const EMPTY_VEHICLE_FORM: VehicleFormState = {
  truck: 'fifth_wheel',
  bodyType: '',
  bodyLength: '',
  bodyLengthOther: '',
  capacityTons: '',
  doubleTrailer: '',
  axleConfiguration: '',
  axleCount: '',
  hasCamera: '',
  hasGps: '',
  plate: '',
  fleetNumber: '',
  modelYear: '',
  capacityM3: '',
  features: [],
  heightM: '',
  widthM: '',
  lengthM: '',
  tareKg: '',
  maxGrossKg: '',
};

export type VehicleRow = TruckRow &
  Pick<
    Tables<'vehicles'>,
    | 'id'
    | 'plate'
    | 'fleet_number'
    | 'model_year'
    | 'unit_type'
    | 'capacity_m3'
    | 'features'
    | 'height_cm'
    | 'width_cm'
    | 'length_cm'
    | 'tare_kg'
    | 'max_gross_kg'
  >;

export function vehicleFormFromRow(row: VehicleRow): VehicleFormState {
  return {
    plate: row.plate,
    fleetNumber: row.fleet_number ?? '',
    modelYear: row.model_year?.toString() ?? '',
    capacityM3: row.capacity_m3?.toString() ?? '',
    features: row.features,
    ...truckFormTexts(row),
    ...vehicleMeasureTexts(row),
  };
}

/** Input for `vehicleFormSchema`. Tractors carry no body or capacity. */
export function vehicleSchemaInput(form: VehicleFormState) {
  const truck = truckSchemaInput(form);
  const tractor = truck.kind === 'tractor';
  return {
    ...truck,
    plate: form.plate,
    fleetNumber: form.fleetNumber,
    modelYear: parseNumberInput(form.modelYear),
    capacityM3: tractor ? undefined : parseNumberInput(form.capacityM3),
    features: form.features,
    heightCm: metersToCm(parseNumberInput(form.heightM)),
    widthCm: metersToCm(parseNumberInput(form.widthM)),
    lengthCm: metersToCm(parseNumberInput(form.lengthM)),
    tareKg: parseNumberInput(form.tareKg),
    maxGrossKg: parseNumberInput(form.maxGrossKg),
  };
}

/** Columns written on insert and update (company_id is added on insert only). */
export function vehicleColumns(
  values: VehicleFormValues,
): Omit<TablesInsert<'vehicles'>, 'company_id' | 'kind' | 'business_unit_id'> {
  return {
    plate: values.plate,
    fleet_number: values.fleetNumber ?? null,
    model_year: values.modelYear ?? null,
    capacity_kg: values.capacityKg ?? null,
    capacity_m3: values.capacityM3 ?? null,
    features: values.features,
    ...vehicleTruckColumns(values),
    ...vehicleMeasureColumns(values),
  };
}

/**
 * New dimensions so the longest side of a photo is at most `maxSide` pixels,
 * or null when it is already small enough. Keeps the aspect ratio.
 */
export function photoResize(
  width: number,
  height: number,
  maxSide = 2000,
): { width: number } | { height: number } | null {
  if (width <= maxSide && height <= maxSide) return null;
  return width >= height ? { width: maxSide } : { height: maxSide };
}

/** Toggles a value in a list (multi-select chips). */
export function toggleItem<T>(items: readonly T[], item: T): T[] {
  return items.includes(item) ? items.filter((i) => i !== item) : [...items, item];
}
