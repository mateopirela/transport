/**
 * Pure carrier/unit matching logic for logistics-driven carrier selection.
 *
 * Scores each unit of a carrier against a load (unit type, size, axles,
 * capacity and distance to the origin), reports incompatibility reasons and
 * groups carriers into "recommended" and "others". No I/O: everything the
 * scoring needs comes in through the inputs, so axle ranges, accepted unit
 * types and sizes are derived by the caller from the shared matching rules
 * and are not duplicated here.
 */

export type GeoPoint = {
  lat: number;
  lng: number;
};

export type IncompatibilityReason =
  | 'unit_type_mismatch'
  | 'size_too_small'
  | 'axles_too_few'
  | 'axles_too_many'
  | 'capacity_insufficient'
  | 'too_far'
  | 'no_units';

export type CarrierUnit = {
  id: string;
  unitType: string;
  sizeFt?: number | null;
  axles?: number | null;
  capacityKg?: number | null;
  location?: GeoPoint | null;
};

export type CarrierCandidate = {
  carrierCompanyId: string;
  name: string;
  units: readonly CarrierUnit[];
};

export type LoadRequirements = {
  /** Acceptable unit types for the load. Empty or undefined means any type. */
  acceptedUnitTypes?: readonly string[] | null;
  minSizeFt?: number | null;
  minAxles?: number | null;
  maxAxles?: number | null;
  weightKg?: number | null;
  origin?: GeoPoint | null;
};

export type MatchingOptions = {
  /** Units farther than this from the origin are incompatible. */
  maxDistanceKm?: number;
  weights?: Partial<MatchWeights>;
};

export type MatchWeights = {
  unitType: number;
  size: number;
  axles: number;
  capacity: number;
  distance: number;
};

export const DEFAULT_MAX_DISTANCE_KM = 300;

export const DEFAULT_MATCH_WEIGHTS: MatchWeights = {
  unitType: 40,
  size: 10,
  axles: 15,
  capacity: 20,
  distance: 15,
};

/** Score given to a criterion when the data needed to evaluate it is missing. */
const UNKNOWN_DATA_FACTOR = 0.5;

export type UnitMatch = {
  unitId: string;
  unitType: string;
  /** 0-100. Incompatible units still get a score so they can be ordered. */
  score: number;
  compatible: boolean;
  reasons: IncompatibilityReason[];
  distanceKm: number | null;
};

export type CarrierMatch = {
  carrierCompanyId: string;
  name: string;
  score: number;
  compatible: boolean;
  reasons: IncompatibilityReason[];
  distanceKm: number | null;
  bestUnitId: string | null;
  compatibleUnitCount: number;
  /** Distinct unit types of the carrier, sorted, for display. */
  unitTypes: string[];
  units: UnitMatch[];
};

export type GroupedCarriers = {
  recommended: CarrierMatch[];
  others: CarrierMatch[];
};

const EARTH_RADIUS_KM = 6371;

function toRadians(degrees: number): number {
  return (degrees * Math.PI) / 180;
}

export function haversineKm(a: GeoPoint, b: GeoPoint): number {
  const dLat = toRadians(b.lat - a.lat);
  const dLng = toRadians(b.lng - a.lng);
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRadians(a.lat)) * Math.cos(toRadians(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * EARTH_RADIUS_KM * Math.asin(Math.min(1, Math.sqrt(h)));
}

function isNumber(value: number | null | undefined): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function resolveWeights(options?: MatchingOptions): MatchWeights {
  return { ...DEFAULT_MATCH_WEIGHTS, ...(options?.weights ?? {}) };
}

function round1(value: number): number {
  return Math.round(value * 10) / 10;
}

export function scoreUnit(
  unit: CarrierUnit,
  load: LoadRequirements,
  options?: MatchingOptions,
): UnitMatch {
  const weights = resolveWeights(options);
  const maxDistanceKm = options?.maxDistanceKm ?? DEFAULT_MAX_DISTANCE_KM;
  const reasons: IncompatibilityReason[] = [];
  let score = 0;
  const totalWeight =
    weights.unitType + weights.size + weights.axles + weights.capacity + weights.distance;

  // Unit type
  const accepted = load.acceptedUnitTypes ?? [];
  if (accepted.length === 0 || accepted.includes(unit.unitType)) {
    score += weights.unitType;
  } else {
    reasons.push('unit_type_mismatch');
  }

  // Size
  if (!isNumber(load.minSizeFt)) {
    score += weights.size;
  } else if (!isNumber(unit.sizeFt)) {
    score += weights.size * UNKNOWN_DATA_FACTOR;
  } else if (unit.sizeFt >= load.minSizeFt) {
    score += weights.size;
  } else {
    reasons.push('size_too_small');
  }

  // Axles
  let axlesOk = true;
  if (isNumber(load.minAxles) || isNumber(load.maxAxles)) {
    if (!isNumber(unit.axles)) {
      score += weights.axles * UNKNOWN_DATA_FACTOR;
      axlesOk = false;
    } else if (isNumber(load.minAxles) && unit.axles < load.minAxles) {
      reasons.push('axles_too_few');
      axlesOk = false;
    } else if (isNumber(load.maxAxles) && unit.axles > load.maxAxles) {
      reasons.push('axles_too_many');
      axlesOk = false;
    }
    if (axlesOk) score += weights.axles;
  } else {
    score += weights.axles;
  }

  // Capacity
  if (!isNumber(load.weightKg)) {
    score += weights.capacity;
  } else if (!isNumber(unit.capacityKg)) {
    score += weights.capacity * UNKNOWN_DATA_FACTOR;
  } else if (unit.capacityKg >= load.weightKg) {
    score += weights.capacity;
  } else {
    reasons.push('capacity_insufficient');
  }

  // Distance to origin
  let distanceKm: number | null = null;
  if (load.origin && unit.location) {
    distanceKm = round1(haversineKm(unit.location, load.origin));
    if (distanceKm > maxDistanceKm) {
      reasons.push('too_far');
    } else if (maxDistanceKm > 0) {
      score += weights.distance * (1 - distanceKm / maxDistanceKm);
    } else {
      score += weights.distance;
    }
  } else if (load.origin) {
    score += weights.distance * UNKNOWN_DATA_FACTOR;
  } else {
    score += weights.distance;
  }

  const normalized = totalWeight > 0 ? (score / totalWeight) * 100 : 0;

  return {
    unitId: unit.id,
    unitType: unit.unitType,
    score: round1(Math.max(0, Math.min(100, normalized))),
    compatible: reasons.length === 0,
    reasons,
    distanceKm,
  };
}

function compareUnitMatches(a: UnitMatch, b: UnitMatch): number {
  if (a.compatible !== b.compatible) return a.compatible ? -1 : 1;
  if (a.score !== b.score) return b.score - a.score;
  const da = a.distanceKm ?? Number.POSITIVE_INFINITY;
  const db = b.distanceKm ?? Number.POSITIVE_INFINITY;
  if (da !== db) return da - db;
  return a.unitId.localeCompare(b.unitId);
}

export function scoreCarrier(
  carrier: CarrierCandidate,
  load: LoadRequirements,
  options?: MatchingOptions,
): CarrierMatch {
  const units = carrier.units
    .map((unit) => scoreUnit(unit, load, options))
    .sort(compareUnitMatches);
  const unitTypes = Array.from(new Set(carrier.units.map((u) => u.unitType))).sort();
  const best = units[0];

  if (!best) {
    return {
      carrierCompanyId: carrier.carrierCompanyId,
      name: carrier.name,
      score: 0,
      compatible: false,
      reasons: ['no_units'],
      distanceKm: null,
      bestUnitId: null,
      compatibleUnitCount: 0,
      unitTypes,
      units,
    };
  }

  return {
    carrierCompanyId: carrier.carrierCompanyId,
    name: carrier.name,
    score: best.score,
    compatible: best.compatible,
    reasons: best.reasons,
    distanceKm: best.distanceKm,
    bestUnitId: best.unitId,
    compatibleUnitCount: units.filter((u) => u.compatible).length,
    unitTypes,
    units,
  };
}

export function compareCarrierMatches(a: CarrierMatch, b: CarrierMatch): number {
  if (a.compatible !== b.compatible) return a.compatible ? -1 : 1;
  if (a.score !== b.score) return b.score - a.score;
  const da = a.distanceKm ?? Number.POSITIVE_INFINITY;
  const db = b.distanceKm ?? Number.POSITIVE_INFINITY;
  if (da !== db) return da - db;
  const byName = a.name.localeCompare(b.name, 'es');
  if (byName !== 0) return byName;
  return a.carrierCompanyId.localeCompare(b.carrierCompanyId);
}

export function rankCarriers(
  carriers: readonly CarrierCandidate[],
  load: LoadRequirements,
  options?: MatchingOptions,
): CarrierMatch[] {
  return carriers.map((carrier) => scoreCarrier(carrier, load, options)).sort(compareCarrierMatches);
}

export function groupCarriers(
  carriers: readonly CarrierCandidate[],
  load: LoadRequirements,
  options?: MatchingOptions,
): GroupedCarriers {
  const ranked = rankCarriers(carriers, load, options);
  return {
    recommended: ranked.filter((c) => c.compatible),
    others: ranked.filter((c) => !c.compatible),
  };
}

export function hasReason(match: CarrierMatch, reason: IncompatibilityReason): boolean {
  return match.reasons.includes(reason);
}