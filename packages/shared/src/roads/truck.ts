// The truck a route is asked for (W5, D31-E3): the profile HERE Routing needs
// (dimensions, weights and axles) from what the platform knows of a trip: its
// unit's kind, body and axles, and the weight of its load. Pure, without
// imports and free of Node and browser APIs: the Edge Function
// `trip-route-path` uses it.
//
// A carrier may record the real dimensions and weights of a unit in Flota
// (X6). What it leaves empty comes from this catalog: those of the KIND of
// unit, not measured ones (the screens say which were used). Widths, lengths and gross weights are the maximums of
// NOM-012-SCT-2-2017 for road types ET and A (tables B-2 and C-2, 6.2.1.1 and
// 6.2.1.2); the heights are the legal maximum (4.25 m) when the cargo may
// reach it, and the usual one of the body otherwise. The tares are typical
// figures of the industry, on the heavy side.

/**
 * The dimensions and weights recorded for a unit (X6): as it travels, trailers
 * included. Whatever is absent is the typical one of its kind.
 */
export interface TruckMeasures {
  heightCm?: number;
  widthCm?: number;
  lengthCm?: number;
  /** Empty weight. */
  tareKg?: number;
  /** Maximum gross weight, load included. */
  maxGrossKg?: number;
}

const MEASURES = ['heightCm', 'widthCm', 'lengthCm', 'tareKg', 'maxGrossKg'] as const;

/** The recorded measures of a truck's JSON (trip_route_truck), without what is not one. */
export function parseTruckMeasures(value: unknown): TruckMeasures {
  const measures: TruckMeasures = {};
  if (typeof value !== 'object' || value === null) return measures;
  for (const field of MEASURES) {
    const measure = (value as Record<string, unknown>)[field];
    if (typeof measure === 'number' && Number.isInteger(measure) && measure > 0) {
      measures[field] = measure;
    }
  }
  return measures;
}

/** What the trip's JSON says of the unit's configuration (N1), without what is not valid. */
export function parseTruckConfiguration(
  value: unknown,
): Pick<TripTruck, 'truckAxles' | 'trailers'> {
  if (typeof value !== 'object' || value === null) return {};
  const { truckAxles, trailers } = value as Record<string, unknown>;
  return {
    ...(truckAxles === 2 || truckAxles === 3 ? { truckAxles } : {}),
    ...(trailers === 0 || trailers === 1 || trailers === 2 ? { trailers } : {}),
  };
}

/** Whether any measure of the truck was recorded in Flota. */
export function hasTruckMeasures(value: unknown): boolean {
  return Object.keys(parseTruckMeasures(value)).length > 0;
}

/** What request_trip_route_path answers of the trip's truck and load. */
export interface TripTruck extends TruckMeasures {
  /** vehicle_kind; null when the unit is unknown (a tractor-trailer). */
  kind: string | null;
  /** unit_type of the unit, or the one the load asks for (a tractor has none). */
  unitType: string | null;
  /** Axles of the combination, 2 to 9 (the number of its toll class). */
  axles: number;
  /** Axles of a rigid truck alone, when its configuration is recorded (N1). */
  truckAxles?: number;
  /** Trailers it pulls, 0 to 2, when recorded (N1); otherwise its axles tell. */
  trailers?: number;
  /** Weight of the load in kg; null when unknown (the maximum applies). */
  cargoKg: number | null;
  /** The load needs a hazardous materials permit. */
  hazmat: boolean;
}

/** The vehicle of a HERE request: centimeters and kilograms. */
export interface TruckProfile {
  type: 'tractor' | 'straightTruck';
  heightCm: number;
  widthCm: number;
  /** The whole combination, trailers included. */
  lengthCm: number;
  grossWeightKg: number;
  /** The heaviest axle. */
  weightPerAxleKg: number;
  axles: number;
  trailers: number;
  hazmat: boolean;
}

interface BodySpec {
  heightCm: number;
  /** Tare of the whole unit (tractor and one trailer for a trailer body). */
  tareKg: number;
}

interface RigidSpec extends BodySpec {
  widthCm: number;
  lengthCm: number;
  maxGrossKg: number;
}

/** The bodies a tractor pulls, with the tare of the tractor and one trailer. */
export const TRAILER_BODIES: ReadonlyMap<string, BodySpec> = new Map([
  ['dry_van', { heightCm: 415, tareKg: 16_000 }],
  ['refrigerated', { heightCm: 415, tareKg: 18_000 }],
  ['flatbed', { heightCm: 425, tareKg: 15_500 }],
  ['lowboy', { heightCm: 425, tareKg: 19_000 }],
  ['hopper', { heightCm: 415, tareKg: 16_500 }],
  ['tanker', { heightCm: 400, tareKg: 16_500 }],
  ['container_chassis', { heightCm: 425, tareKg: 17_500 }],
  ['cage', { heightCm: 425, tareKg: 16_500 }],
  ['stake_bed', { heightCm: 425, tareKg: 16_000 }],
]);
/** A trailer whose body is unknown: the tallest and heaviest. */
const UNKNOWN_BODY: BodySpec = { heightCm: 425, tareKg: 19_000 };

const RABON: RigidSpec = {
  heightCm: 400,
  widthCm: 260,
  lengthCm: 1_400,
  tareKg: 8_000,
  maxGrossKg: 19_000,
};
const TORTON: RigidSpec = {
  heightCm: 425,
  widthCm: 260,
  lengthCm: 1_400,
  tareKg: 11_000,
  maxGrossKg: 27_500,
};

/** The trucks that carry the cargo themselves. */
export const RIGID_TRUCKS: ReadonlyMap<string, RigidSpec> = new Map([
  ['pickup_3_5t', { heightCm: 320, widthCm: 240, lengthCm: 800, tareKg: 3_500, maxGrossKg: 7_250 }],
  ['rabon', RABON],
  ['torton', TORTON],
]);

/**
 * The usual empty weight of a unit as it travels, for one whose own is not
 * recorded. The unit form checks its capacity with it and the route is asked
 * for with it, so both speak of the same truck. `body` is its unit_type and
 * `axles` all of them; without the axles of the truck alone or the trailers,
 * they come from `axles`.
 */
export function typicalTareKg(unit: {
  rigid: boolean;
  body: string | null;
  axles: number;
  truckAxles?: number | undefined;
  trailers?: number | undefined;
}): number {
  if (unit.rigid) {
    const trailers = unit.trailers ?? (unit.axles > 3 ? 1 : 0);
    // Two axles only when recorded: a truck of over three in all counts as the heavier one.
    const truckAxles = unit.truckAxles ?? unit.axles;
    const truck = RIGID_TRUCKS.get(unit.body ?? '') ?? (truckAxles === 2 ? RABON : TORTON);
    return truck.tareKg + trailers * FURTHER_TRAILER_TARE_KG;
  }
  const body = TRAILER_BODIES.get(unit.body ?? '') ?? UNKNOWN_BODY;
  return (
    body.tareKg +
    ((unit.trailers ?? (unit.axles >= DOUBLE_FROM_AXLES ? 2 : 1)) > 1 ? FURTHER_TRAILER_TARE_KG : 0)
  );
}

/** Gross weight a combination may have, by its axles (NOM-012, table B-2, ET and A). */
const COMBINATION_MAX_GROSS_KG: ReadonlyMap<number, number> = new Map([
  [3, 30_000],
  [4, 38_500],
  [5, 46_500],
  [6, 54_000],
  [7, 60_500],
  [8, 63_000],
  [9, 66_500],
]);
const MAX_GROSS_KG = 66_500;
const WIDTH_CM = 260;
/** Tractor and one trailer; tractor and two, or a truck with its trailer (NOM-012, table C-2). */
const SINGLE_LENGTH_CM = 2_300;
const DOUBLE_LENGTH_CM = 3_100;
/** From this many axles the tractor pulls two trailers ("full"). */
const DOUBLE_FROM_AXLES = 7;
/** A further trailer and its dolly. */
const FURTHER_TRAILER_TARE_KG = 9_000;
/** What the steering axle takes at most; the others carry the rest. */
const STEERING_AXLE_KG = 6_500;
/** Weights go up to the next step, so trips with about the same load share a cached route. */
export const WEIGHT_STEP_KG = 500;

/**
 * Gross weight of a truck with its load: its tare plus the load, up to the
 * next WEIGHT_STEP_KG, or the maximum of its kind when the load's weight is
 * unknown. A load heavier than the kind allows keeps its weight: the route is
 * never asked for a lighter truck than the one that goes.
 */
function grossKg(tareKg: number, maxKg: number, cargoKg: number | null): number {
  if (cargoKg === null || !Number.isFinite(cargoKg) || cargoKg <= 0) return maxKg;
  const exact = tareKg + cargoKg;
  const stepped = Math.ceil(exact / WEIGHT_STEP_KG) * WEIGHT_STEP_KG;
  return exact <= maxKg ? Math.min(stepped, maxKg) : stepped;
}

/**
 * grossKg with the weights recorded for the unit over the typical ones. An
 * empty weight over the typical maximum raises it: with the load unknown, the
 * truck is never lighter than it is empty.
 */
function measuredGrossKg(truck: TripTruck, typicalTareKg: number, typicalMaxKg: number): number {
  const tareKg = truck.tareKg ?? typicalTareKg;
  const maxKg = truck.maxGrossKg ?? Math.max(typicalMaxKg, tareKg);
  return grossKg(tareKg, maxKg, truck.cargoKg);
}

/**
 * The heaviest axle: an even share, or what the rest take once the steering
 * axle has its maximum (a two-axle truck carries most of it on the rear one).
 */
function heaviestAxleKg(gross: number, axles: number): number {
  return Math.ceil(Math.max(gross / axles, (gross - STEERING_AXLE_KG) / (axles - 1)));
}

/**
 * The profile a route is asked with for a trip's truck and load: the measures
 * recorded for the unit, over the typical ones of its kind (X6).
 */
export function truckProfile(truck: TripTruck): TruckProfile {
  const axles = Math.min(
    9,
    Math.max(2, Math.round(Number.isFinite(truck.axles) ? truck.axles : 5)),
  );
  const named = RIGID_TRUCKS.get(truck.unitType ?? '');
  // Two axles cannot be a tractor with its trailer.
  if (named || truck.kind === 'rigid' || axles === 2) {
    const base = named ?? (axles === 2 ? RABON : TORTON);
    // More axles than the kind has: a truck with a trailer of its own.
    const pulls = truck.trailers === undefined ? axles > 3 : truck.trailers > 0;
    const gross = measuredGrossKg(
      truck,
      typicalTareKg({
        rigid: true,
        body: truck.unitType,
        axles,
        truckAxles: truck.truckAxles,
        trailers: pulls ? 1 : 0,
      }),
      pulls ? (COMBINATION_MAX_GROSS_KG.get(axles) ?? MAX_GROSS_KG) : base.maxGrossKg,
    );
    return {
      type: 'straightTruck',
      heightCm: truck.heightCm ?? base.heightCm,
      widthCm: truck.widthCm ?? base.widthCm,
      lengthCm: truck.lengthCm ?? (pulls ? DOUBLE_LENGTH_CM : base.lengthCm),
      grossWeightKg: gross,
      weightPerAxleKg: heaviestAxleKg(gross, axles),
      axles,
      trailers: pulls ? 1 : 0,
      hazmat: truck.hazmat,
    };
  }
  const body = TRAILER_BODIES.get(truck.unitType ?? '') ?? UNKNOWN_BODY;
  const double = truck.trailers === undefined ? axles >= DOUBLE_FROM_AXLES : truck.trailers > 1;
  const gross = measuredGrossKg(
    truck,
    typicalTareKg({ rigid: false, body: truck.unitType, axles, trailers: double ? 2 : 1 }),
    COMBINATION_MAX_GROSS_KG.get(axles) ?? MAX_GROSS_KG,
  );
  return {
    type: 'tractor',
    heightCm: truck.heightCm ?? body.heightCm,
    widthCm: truck.widthCm ?? WIDTH_CM,
    lengthCm: truck.lengthCm ?? (double ? DOUBLE_LENGTH_CM : SINGLE_LENGTH_CM),
    grossWeightKg: gross,
    weightPerAxleKg: heaviestAxleKg(gross, axles),
    axles,
    trailers: double ? 2 : 1,
    hazmat: truck.hazmat,
  };
}

/** A profile as text, for the key of the cache: every field changes it. */
export function truckProfileKey(p: TruckProfile): string {
  return [
    p.type,
    `h${p.heightCm}`,
    `w${p.widthCm}`,
    `l${p.lengthCm}`,
    `g${p.grossWeightKg}`,
    `a${p.weightPerAxleKg}`,
    `x${p.axles}`,
    `t${p.trailers}`,
    p.hazmat ? 'hazmat' : 'plain',
  ].join(',');
}
