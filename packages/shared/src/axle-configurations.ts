// The type of a truck and its configuration (N1, N-D2 and N-D3): pure logic
// shared by the web, the app and the schema. Mirror of the table
// public.axle_configurations (20270101000000_truck_registration.sql): pgTAP and
// Vitest check each one against the same values.
import { UNIT_TYPES, type UnitType, type VehicleKind } from './enums';

/** public.truck_type. A tractor and a trailer are `fifth_wheel`. */
export const TRUCK_TYPES = ['fifth_wheel', 'torton', 'rabon', 'pickup_3_5t', 'other'] as const;
export type TruckType = (typeof TRUCK_TYPES)[number];

/** The types a rigid truck may have. */
export const RIGID_TRUCK_TYPES = ['torton', 'rabon', 'pickup_3_5t', 'other'] as const;

const TRUCKS_IN_UNIT_TYPES = ['torton', 'rabon', 'pickup_3_5t'] as const;
type TruckUnitType = (typeof TRUCKS_IN_UNIT_TYPES)[number];
export type BodyType = Exclude<UnitType, TruckUnitType>;

const isTruckUnitType = (type: string): type is TruckUnitType =>
  (TRUCKS_IN_UNIT_TYPES as readonly string[]).includes(type);

/** The bodies that carry the cargo: unit types without the trucks among them. */
export const BODY_TYPES = UNIT_TYPES.filter(
  (type): type is BodyType => !isTruckUnitType(type),
) as readonly BodyType[];

/** The usual lengths of a box or trailer, in feet; any other one is typed. */
export const BODY_LENGTHS_FT = [40, 48, 53] as const;

export interface AxleConfiguration {
  code: string;
  truckTypes: readonly TruckType[];
  /** Axles of the truck or tractor. */
  truckAxles: number;
  /** Axles of everything it pulls. */
  trailerAxles: number;
  /** "Full": a tractor with two trailers. */
  doubleTrailer: boolean;
  /**
   * Maximum GROSS weight (truck, trailers and load) on ET and A roads, table
   * B-2 of NOM-012-SCT-2-2017. A reference: other roads allow less.
   */
  maxGrossKg: number;
}

const config = (
  code: string,
  truckTypes: readonly TruckType[],
  truckAxles: number,
  trailerAxles: number,
  maxGrossKg: number,
  doubleTrailer = false,
): AxleConfiguration => ({
  code,
  truckTypes,
  truckAxles,
  trailerAxles,
  doubleTrailer,
  maxGrossKg,
});
const FIFTH_WHEEL = ['fifth_wheel'] as const;

export const AXLE_CONFIGURATIONS: readonly AxleConfiguration[] = [
  config('C2', ['rabon', 'pickup_3_5t', 'other'], 2, 0, 19_000),
  config('C2-R2', ['rabon', 'other'], 2, 2, 37_500),
  config('C2-R3', ['rabon', 'other'], 2, 3, 44_500),
  config('C3-8', ['torton', 'other'], 3, 0, 24_000),
  config('C3-10', ['torton', 'other'], 3, 0, 27_500),
  config('C3-R2', ['torton', 'other'], 3, 2, 44_500),
  config('C3-R3', ['torton', 'other'], 3, 3, 51_500),
  config('T2-S1', FIFTH_WHEEL, 2, 1, 30_000),
  config('T2-S2', FIFTH_WHEEL, 2, 2, 38_000),
  config('T2-S3', FIFTH_WHEEL, 2, 3, 45_500),
  config('T3-S1', FIFTH_WHEEL, 3, 1, 38_500),
  config('T3-S2', FIFTH_WHEEL, 3, 2, 46_500),
  config('T3-S3', FIFTH_WHEEL, 3, 3, 54_000),
  config('T2-S1-R2', FIFTH_WHEEL, 2, 3, 47_500, true),
  config('T2-S1-R3', FIFTH_WHEEL, 2, 4, 54_500, true),
  config('T2-S2-R2', FIFTH_WHEEL, 2, 4, 54_500, true),
  config('T2-S2-S2', FIFTH_WHEEL, 2, 4, 51_500, true),
  config('T3-S1-R2', FIFTH_WHEEL, 3, 3, 54_500, true),
  config('T3-S1-R3', FIFTH_WHEEL, 3, 4, 60_500, true),
  config('T3-S2-R2', FIFTH_WHEEL, 3, 4, 60_500, true),
  config('T3-S2-S2', FIFTH_WHEEL, 3, 4, 58_500, true),
  config('T3-S2-R3', FIFTH_WHEEL, 3, 5, 63_000, true),
  config('T3-S3-S2', FIFTH_WHEEL, 3, 5, 60_000, true),
  config('T3-S2-R4', FIFTH_WHEEL, 3, 6, 66_500, true),
];

/** What the form sends for a configuration that is not in the catalog. */
export const OTHER_CONFIGURATION = 'other';

export const axleConfiguration = (code: string | null | undefined): AxleConfiguration | undefined =>
  AXLE_CONFIGURATIONS.find((c) => c.code === code);

export const configurationAxles = (c: AxleConfiguration): number => c.truckAxles + c.trailerAxles;

/** The configurations a truck may have, fewer axles first; `doubleTrailer` only narrows a fifth wheel. */
export function configurationsFor(
  truckType: TruckType,
  doubleTrailer: boolean,
): AxleConfiguration[] {
  return AXLE_CONFIGURATIONS.filter(
    (c) =>
      c.truckTypes.includes(truckType) &&
      c.doubleTrailer === (truckType === 'fifth_wheel' && doubleTrailer),
  ).sort((a, b) => configurationAxles(a) - configurationAxles(b));
}

/**
 * The heaviest the unit may be with its load. A tractor with two trailers may
 * be authorized 1.5 t more per drive axle and 1 t more per load axle
 * (NOM-012, 6.1.2.2), so its capacity is not refused up to there.
 */
export const grossCeilingKg = (c: AxleConfiguration): number =>
  c.maxGrossKg + (c.doubleTrailer ? (c.truckAxles - 1) * 1_500 + c.trailerAxles * 1_000 : 0);

/** Kind and truck type together: the one question the form asks. */
export const TRUCK_CHOICES = [
  { value: 'fifth_wheel', kind: 'trailer', truckType: 'fifth_wheel' },
  { value: 'tractor', kind: 'tractor', truckType: 'fifth_wheel' },
  { value: 'torton', kind: 'rigid', truckType: 'torton' },
  { value: 'rabon', kind: 'rigid', truckType: 'rabon' },
  { value: 'pickup_3_5t', kind: 'rigid', truckType: 'pickup_3_5t' },
  { value: 'other', kind: 'rigid', truckType: 'other' },
] as const satisfies readonly { value: string; kind: VehicleKind; truckType: TruckType }[];
export type TruckChoice = (typeof TRUCK_CHOICES)[number]['value'];
export const TRUCK_CHOICE_VALUES = TRUCK_CHOICES.map((c) => c.value) as readonly TruckChoice[];

export const truckChoice = (value: string | null | undefined) =>
  TRUCK_CHOICES.find((c) => c.value === value);

/** The choice a registered unit stands for. */
export function truckChoiceOf(kind: VehicleKind, truckType: TruckType | null): TruckChoice {
  if (kind === 'tractor') return 'tractor';
  if (kind === 'trailer') return 'fifth_wheel';
  return truckType === null || truckType === 'fifth_wheel' ? 'other' : truckType;
}

/** The choices of a form: all for a new unit, those of its kind to edit one (the kind is fixed). */
export const truckChoicesFor = (kind: VehicleKind | null): TruckChoice[] =>
  TRUCK_CHOICES.filter((c) => kind === null || c.kind === kind).map((c) => c.value);

/** What loads are matched with (vehicles.unit_type), as vehicles_sync_configuration derives it. */
export const matchingUnitType = (
  truckType: TruckType,
  bodyType: BodyType | undefined,
): UnitType | undefined => (isTruckUnitType(truckType) ? truckType : bodyType);

/** Tons typed in a form → kilograms (blank and garbage stay as they are). */
export const tonsToKg = (tons: number | undefined): number | undefined =>
  tons === undefined ? undefined : Math.round(tons * 1_000);
/** Kilograms of a row → the tons its form shows, blank when null. */
export const kgToTons = (kg: number | null): string => (kg === null ? '' : String(kg / 1_000));
