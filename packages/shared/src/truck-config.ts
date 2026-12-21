export const TRUCK_EQUIPMENT_TYPES = [
  "platform",
  "box",
  "refrigerated",
  "tank",
  "container_chassis",
  "lowboy",
  "hopper",
] as const;

export type TruckEquipmentType = (typeof TRUCK_EQUIPMENT_TYPES)[number];

/** Trailer axle count (semirremolque: S1, S2, S3). */
export const TRAILER_AXLE_COUNTS = [1, 2, 3] as const;
export type TrailerAxleCount = (typeof TRAILER_AXLE_COUNTS)[number];

/** Tractor axle count (tractocamión: T2, T3). Modelled separately from the trailer. */
export const TRACTOR_AXLE_COUNTS = [2, 3] as const;
export type TractorAxleCount = (typeof TRACTOR_AXLE_COUNTS)[number];

/** Trailer length in feet. */
export type TrailerSizeFt = number;

/**
 * Catalog: for each equipment type, the valid trailer sizes (ft) and, for each
 * size, the valid trailer axle counts.
 */
type TrailerCatalogEntry = Readonly<Record<number, readonly TrailerAxleCount[]>>;

export const TRUCK_CATALOG: Readonly<Record<TruckEquipmentType, TrailerCatalogEntry>> = {
  platform: {
    28: [1, 2],
    40: [2, 3],
    45: [2, 3],
    48: [2, 3],
    53: [2, 3],
  },
  box: {
    28: [1, 2],
    40: [2, 3],
    48: [2, 3],
    53: [2, 3],
  },
  refrigerated: {
    40: [2, 3],
    48: [2, 3],
    53: [2, 3],
  },
  tank: {
    40: [2, 3],
    48: [2, 3],
  },
  container_chassis: {
    20: [1, 2],
    40: [2, 3],
    45: [2, 3],
  },
  lowboy: {
    40: [2, 3],
    48: [3],
  },
  hopper: {
    40: [2, 3],
    48: [2, 3],
  },
};

export type FullConfigCode = `T${TractorAxleCount}-S${TrailerAxleCount}`;

export interface WeightLimits {
  /** Full configuration code, e.g. "T3-S3". */
  readonly config: FullConfigCode;
  /** Maximum legal gross vehicle weight (tractor + trailer + cargo), in kg. Indicative. */
  readonly maxGrossWeightKg: number;
  /** Typical empty weight of the configuration, in kg. Indicative. */
  readonly typicalTareKg: number;
  /** Estimated maximum cargo weight (gross - tare), in kg. */
  readonly maxPayloadKg: number;
}

/**
 * Indicative limits by full configuration (tractor + trailer), based on the
 * Mexican regulation on maximum weights and dimensions. The limit depends on
 * the whole configuration, never on the trailer axles alone.
 */
const WEIGHT_LIMITS_BY_CONFIG: Readonly<
  Record<FullConfigCode, { maxGrossWeightKg: number; typicalTareKg: number }>
> = {
  "T2-S1": { maxGrossWeightKg: 27_000, typicalTareKg: 12_000 },
  "T2-S2": { maxGrossWeightKg: 38_500, typicalTareKg: 14_500 },
  "T2-S3": { maxGrossWeightKg: 41_500, typicalTareKg: 15_500 },
  "T3-S1": { maxGrossWeightKg: 31_500, typicalTareKg: 13_500 },
  "T3-S2": { maxGrossWeightKg: 46_500, typicalTareKg: 16_000 },
  "T3-S3": { maxGrossWeightKg: 48_500, typicalTareKg: 17_000 },
};

export function isTruckEquipmentType(value: unknown): value is TruckEquipmentType {
  return (
    typeof value === "string" && (TRUCK_EQUIPMENT_TYPES as readonly string[]).includes(value)
  );
}

// ---------------------------------------------------------------------------
// Options by dependency (type → size → trailer axles; tractor axles separate)
// ---------------------------------------------------------------------------

export function getEquipmentTypeOptions(): readonly TruckEquipmentType[] {
  return TRUCK_EQUIPMENT_TYPES;
}

/** Valid trailer sizes (ft) for an equipment type, ascending. Empty if type is unknown. */
export function getSizeOptions(type: string | null | undefined): number[] {
  if (!isTruckEquipmentType(type)) return [];
  return Object.keys(TRUCK_CATALOG[type])
    .map(Number)
    .sort((a, b) => a - b);
}

/** Valid trailer axle counts for a type and size. Empty if the combination is unknown. */
export function getTrailerAxleOptions(
  type: string | null | undefined,
  sizeFt: number | null | undefined,
): TrailerAxleCount[] {
  if (!isTruckEquipmentType(type) || sizeFt == null) return [];
  const axles = TRUCK_CATALOG[type][sizeFt];
  return axles ? [...axles] : [];
}

/** Valid tractor axle counts. Independent from the trailer selection. */
export function getTractorAxleOptions(): readonly TractorAxleCount[] {
  return TRACTOR_AXLE_COUNTS;
}

/**
 * Normalises a partial selection after one of the parents changed: dependent
 * values that are no longer valid are cleared (or auto-selected when there is
 * a single valid option).
 */
export interface TruckSelection {
  equipmentType: TruckEquipmentType | null;
  trailerLengthFt: number | null;
  trailerAxles: TrailerAxleCount | null;
  tractorAxles: TractorAxleCount | null;
}

export function normalizeTruckSelection(selection: TruckSelection): TruckSelection {
  const { equipmentType } = selection;
  let trailerLengthFt = selection.trailerLengthFt;
  let trailerAxles = selection.trailerAxles;

  const sizes = getSizeOptions(equipmentType);
  if (trailerLengthFt == null || !sizes.includes(trailerLengthFt)) {
    trailerLengthFt = sizes.length === 1 ? (sizes[0] ?? null) : null;
  }

  const axles = getTrailerAxleOptions(equipmentType, trailerLengthFt);
  if (trailerAxles == null || !axles.includes(trailerAxles)) {
    trailerAxles = axles.length === 1 ? (axles[0] ?? null) : null;
  }

  const tractorAxles =
    selection.tractorAxles != null && TRACTOR_AXLE_COUNTS.includes(selection.tractorAxles)
      ? selection.tractorAxles
      : null;

  return { equipmentType, trailerLengthFt, trailerAxles, tractorAxles };
}

// ---------------------------------------------------------------------------
// Validation
// ---------------------------------------------------------------------------

export type TruckConfigError =
  | "invalid_equipment_type"
  | "invalid_trailer_size"
  | "invalid_trailer_axles"
  | "invalid_tractor_axles";

export type TruckConfigValidation =
  | { readonly ok: true }
  | { readonly ok: false; readonly error: TruckConfigError };

export function isValidTrailerCombination(
  type: string | null | undefined,
  sizeFt: number | null | undefined,
  trailerAxles: number | null | undefined,
): boolean {
  if (trailerAxles == null) return false;
  return (getTrailerAxleOptions(type, sizeFt) as readonly number[]).includes(trailerAxles);
}

/**
 * Validates a (possibly partial) selection. Fields left null/undefined are
 * considered "not specified" and skipped, but any specified field must be
 * consistent with its parents.
 */
export function validateTruckConfig(input: {
  equipmentType?: string | null;
  trailerLengthFt?: number | null;
  trailerAxles?: number | null;
  tractorAxles?: number | null;
}): TruckConfigValidation {
  const { equipmentType, trailerLengthFt, trailerAxles, tractorAxles } = input;

  if (equipmentType != null && !isTruckEquipmentType(equipmentType)) {
    return { ok: false, error: "invalid_equipment_type" };
  }

  if (trailerLengthFt != null) {
    if (equipmentType == null || !getSizeOptions(equipmentType).includes(trailerLengthFt)) {
      return { ok: false, error: "invalid_trailer_size" };
    }
  }

  if (trailerAxles != null) {
    if (
      equipmentType == null ||
      trailerLengthFt == null ||
      !isValidTrailerCombination(equipmentType, trailerLengthFt, trailerAxles)
    ) {
      return { ok: false, error: "invalid_trailer_axles" };
    }
  }

  if (tractorAxles != null && !(TRACTOR_AXLE_COUNTS as readonly number[]).includes(tractorAxles)) {
    return { ok: false, error: "invalid_tractor_axles" };
  }

  return { ok: true };
}

// ---------------------------------------------------------------------------
// Full configuration and weight limits
// ---------------------------------------------------------------------------

/** Builds the full configuration code (e.g. T3-S3) or null if either part is missing/invalid. */
export function buildConfigCode(
  tractorAxles: number | null | undefined,
  trailerAxles: number | null | undefined,
): FullConfigCode | null {
  if (tractorAxles == null || trailerAxles == null) return null;
  const code = `T${tractorAxles}-S${trailerAxles}`;
  return code in WEIGHT_LIMITS_BY_CONFIG ? (code as FullConfigCode) : null;
}

/** Parses a configuration code such as "T3-S3". */
export function parseConfigCode(
  code: string,
): { tractorAxles: TractorAxleCount; trailerAxles: TrailerAxleCount } | null {
  const match = /^T([23])-S([123])$/.exec(code.trim().toUpperCase());
  if (!match) return null;
  const tractorAxles = Number(match[1]) as TractorAxleCount;
  const trailerAxles = Number(match[2]) as TrailerAxleCount;
  return buildConfigCode(tractorAxles, trailerAxles) ? { tractorAxles, trailerAxles } : null;
}

/** Weight limits for the full configuration (tractor + trailer), or null if unknown. */
export function getWeightLimits(
  tractorAxles: number | null | undefined,
  trailerAxles: number | null | undefined,
): WeightLimits | null {
  const config = buildConfigCode(tractorAxles, trailerAxles);
  if (!config) return null;
  const { maxGrossWeightKg, typicalTareKg } = WEIGHT_LIMITS_BY_CONFIG[config];
  return {
    config,
    maxGrossWeightKg,
    typicalTareKg,
    maxPayloadKg: maxGrossWeightKg - typicalTareKg,
  };
}

// ---------------------------------------------------------------------------
// Compatibility between a load and a vehicle
// ---------------------------------------------------------------------------

export interface LoadRequirements {
  equipmentType?: string | null;
  trailerLengthFt?: number | null;
  trailerAxles?: number | null;
  tractorAxles?: number | null;
  weightKg?: number | null;
}

export interface VehicleSpec {
  equipmentType?: string | null;
  trailerLengthFt?: number | null;
  trailerAxles?: number | null;
  tractorAxles?: number | null;
  /** Declared payload capacity of the unit, in kg. */
  capacityKg?: number | null;
}

export type IncompatibilityReason =
  | "type_mismatch"
  | "size_mismatch"
  | "trailer_axles_mismatch"
  | "tractor_axles_mismatch"
  | "capacity_exceeded"
  | "weight_limit_exceeded";

export interface CompatibilityResult {
  readonly compatible: boolean;
  readonly reasons: readonly IncompatibilityReason[];
}

/**
 * Decides whether a vehicle can carry a load. Requirements left unspecified by
 * the load are not restrictive; when specified, the vehicle must declare the
 * matching value (a vehicle with missing data is not compatible).
 *
 * - type, size and axles: exact match.
 * - weight: must fit the declared capacity and, when the full configuration is
 *   known, the weight limit of that configuration.
 */
export function checkVehicleCompatibility(
  load: LoadRequirements,
  vehicle: VehicleSpec,
): CompatibilityResult {
  const reasons: IncompatibilityReason[] = [];

  if (load.equipmentType != null && vehicle.equipmentType !== load.equipmentType) {
    reasons.push("type_mismatch");
  }
  if (load.trailerLengthFt != null && vehicle.trailerLengthFt !== load.trailerLengthFt) {
    reasons.push("size_mismatch");
  }
  if (load.trailerAxles != null && vehicle.trailerAxles !== load.trailerAxles) {
    reasons.push("trailer_axles_mismatch");
  }
  if (load.tractorAxles != null && vehicle.tractorAxles !== load.tractorAxles) {
    reasons.push("tractor_axles_mismatch");
  }

  if (load.weightKg != null) {
    if (vehicle.capacityKg == null || vehicle.capacityKg < load.weightKg) {
      reasons.push("capacity_exceeded");
    }
    const limits = getWeightLimits(vehicle.tractorAxles, vehicle.trailerAxles);
    if (limits && load.weightKg > limits.maxPayloadKg) {
      reasons.push("weight_limit_exceeded");
    }
  }

  return { compatible: reasons.length === 0, reasons };
}

export function isVehicleCompatible(load: LoadRequirements, vehicle: VehicleSpec): boolean {
  return checkVehicleCompatibility(load, vehicle).compatible;
}

/** True if at least one vehicle of the fleet can carry the load. */
export function hasCompatibleVehicle(
  load: LoadRequirements,
  fleet: readonly VehicleSpec[],
): boolean {
  return fleet.some((vehicle) => isVehicleCompatible(load, vehicle));
}

/** Returns the vehicles of the fleet that can carry the load. */
export function filterCompatibleVehicles<T extends VehicleSpec>(
  load: LoadRequirements,
  fleet: readonly T[],
): T[] {
  return fleet.filter((vehicle) => isVehicleCompatible(load, vehicle));
}