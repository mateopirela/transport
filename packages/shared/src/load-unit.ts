// The unit a client asks for in a load (N2, N-D2 and N-D3): the options of its
// form, on N1's catalog (axle-configurations.ts), and the times and limits of
// the rest of the form. Pure logic shared by the web and the app.
import { TRUCK_TYPES, type BodyType, type TruckType } from './axle-configurations';
import type { UnitType } from './enums';

/** What the form sends when the client leaves the axles to Logística. */
export const ANY_AXLES = 'any';

/** load_private_details.declared_value_cents: 1,000 million pesos. */
export const MAX_DECLARED_VALUE_CENTS = 100_000_000_000;

/** loads.loading_minutes and unloading_minutes: three days. */
export const MAX_HANDLING_MINUTES = 4_320;

/** The approximate times the form offers for loading and unloading. */
export const HANDLING_MINUTES = [30, 60, 90, 120, 180, 240, 360, 480, 720, 1_440] as const;

/** Truck and number of trailers together: the first question of the form. */
export const LOAD_TRUCKS = [
  { value: 'fifth_wheel', truckType: 'fifth_wheel', doubleTrailer: false },
  { value: 'full', truckType: 'fifth_wheel', doubleTrailer: true },
  { value: 'torton', truckType: 'torton', doubleTrailer: false },
  { value: 'rabon', truckType: 'rabon', doubleTrailer: false },
  { value: 'pickup_3_5t', truckType: 'pickup_3_5t', doubleTrailer: false },
] as const satisfies readonly { value: string; truckType: TruckType; doubleTrailer: boolean }[];
export type LoadTruck = (typeof LOAD_TRUCKS)[number]['value'];
export const LOAD_TRUCK_VALUES = LOAD_TRUCKS.map((t) => t.value) as readonly LoadTruck[];

export const loadTruck = (value: string | null | undefined) =>
  LOAD_TRUCKS.find((t) => t.value === value);

/** The columns of a load that say its unit. */
export interface LoadUnitRow {
  unit_type: UnitType;
  truck_type: TruckType | null;
  body_type: UnitType | null;
  body_length_ft: number | null;
  double_trailer: boolean | null;
  axle_configuration: string | null;
}

const isBody = (type: UnitType): type is BodyType =>
  !(TRUCK_TYPES as readonly string[]).includes(type);

/**
 * The truck and the body the form starts with. A load from before N2 says only
 * its unit_type, which is one or the other; the rest is asked.
 */
export function loadUnitAnswers(row: LoadUnitRow): { truck: LoadTruck | ''; body: BodyType | '' } {
  if (row.truck_type === null) {
    return isBody(row.unit_type)
      ? { truck: '', body: row.unit_type }
      : { truck: loadTruck(row.unit_type)?.value ?? '', body: '' };
  }
  const truck = LOAD_TRUCKS.find(
    (t) => t.truckType === row.truck_type && t.doubleTrailer === (row.double_trailer ?? false),
  );
  return {
    truck: truck?.value ?? '',
    body: row.body_type && isBody(row.body_type) ? row.body_type : '',
  };
}
