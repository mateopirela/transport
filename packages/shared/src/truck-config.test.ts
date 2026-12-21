import { describe, expect, it } from 'vitest';
import {
  EQUIPMENT_TYPES,
  buildConfigCode,
  getTractorAxleOptions,
  getTrailerAxleOptions,
  getTrailerLengthOptions,
  getWeightLimitKg,
  isValidEquipmentConfig,
  isVehicleCompatible,
  type LoadRequirements,
  type VehicleSpec,
} from './truck-config';

describe('equipment catalog', () => {
  it('includes the main unit types', () => {
    expect(EQUIPMENT_TYPES).toContain('platform');
    expect(EQUIPMENT_TYPES).toContain('box');
    expect(EQUIPMENT_TYPES).toContain('refrigerated');
  });

  it('offers at least one size and one axle option for every type', () => {
    for (const type of EQUIPMENT_TYPES) {
      const sizes = getTrailerLengthOptions(type);
      expect(sizes.length).toBeGreaterThan(0);
      for (const size of sizes) {
        expect(getTrailerAxleOptions(type, size).length).toBeGreaterThan(0);
      }
    }
  });

  it('models tractor axles separately from trailer axles', () => {
    const tractorAxles = getTractorAxleOptions();
    expect(tractorAxles.length).toBeGreaterThan(0);
    expect(tractorAxles).toContain(3);
  });
});

describe('valid and invalid combinations', () => {
  it('accepts platform 40ft with 3 trailer axles', () => {
    expect(getTrailerLengthOptions('platform')).toContain(40);
    expect(getTrailerAxleOptions('platform', 40)).toContain(3);
    expect(
      isValidEquipmentConfig({
        equipmentType: 'platform',
        trailerLengthFt: 40,
        trailerAxles: 3,
      }),
    ).toBe(true);
  });

  it('rejects a size that the type does not offer', () => {
    expect(
      isValidEquipmentConfig({
        equipmentType: 'platform',
        trailerLengthFt: 7,
        trailerAxles: 3,
      }),
    ).toBe(false);
  });

  it('rejects an axle count that is not valid for the size', () => {
    expect(
      isValidEquipmentConfig({
        equipmentType: 'platform',
        trailerLengthFt: 40,
        trailerAxles: 9,
      }),
    ).toBe(false);
    expect(
      isValidEquipmentConfig({
        equipmentType: 'platform',
        trailerLengthFt: 40,
        trailerAxles: 0,
      }),
    ).toBe(false);
  });

  it('rejects an unknown equipment type', () => {
    expect(
      isValidEquipmentConfig({
        equipmentType: 'submarine' as never,
        trailerLengthFt: 40,
        trailerAxles: 3,
      }),
    ).toBe(false);
  });

  it('returns no options for an unknown type', () => {
    expect(getTrailerLengthOptions('submarine' as never)).toEqual([]);
    expect(getTrailerAxleOptions('submarine' as never, 40)).toEqual([]);
  });
});

describe('full configuration and weight limits', () => {
  it('builds the configuration code from tractor and trailer axles', () => {
    expect(buildConfigCode(3, 3)).toBe('T3-S3');
    expect(buildConfigCode(3, 2)).toBe('T3-S2');
    expect(buildConfigCode(2, 1)).toBe('T2-S1');
  });

  it('returns a positive weight limit for a valid configuration', () => {
    const limit = getWeightLimitKg(3, 3);
    expect(limit).not.toBeNull();
    expect(limit as number).toBeGreaterThan(0);
  });

  it('gives a higher limit to T3-S3 than to T3-S2', () => {
    const t3s3 = getWeightLimitKg(3, 3) as number;
    const t3s2 = getWeightLimitKg(3, 2) as number;
    expect(t3s3).toBeGreaterThan(t3s2);
  });

  it('depends on the full configuration, not only on the trailer axles', () => {
    const t2s2 = getWeightLimitKg(2, 2) as number;
    const t3s2 = getWeightLimitKg(3, 2) as number;
    expect(t3s2).toBeGreaterThan(t2s2);
  });

  it('returns null for a configuration outside the catalog', () => {
    expect(getWeightLimitKg(9, 9)).toBeNull();
  });
});

describe('vehicle compatibility', () => {
  const requirements: LoadRequirements = {
    equipmentType: 'platform',
    trailerLengthFt: 40,
    trailerAxles: 3,
    tractorAxles: 3,
    weightKg: 20000,
  };

  const vehicle: VehicleSpec = {
    equipmentType: 'platform',
    trailerLengthFt: 40,
    trailerAxles: 3,
    tractorAxles: 3,
    capacityKg: 30000,
  };

  it('is compatible when type, size, axles and capacity match', () => {
    expect(isVehicleCompatible(requirements, vehicle)).toBe(true);
  });

  it('is incompatible when the type differs', () => {
    expect(isVehicleCompatible(requirements, { ...vehicle, equipmentType: 'box' })).toBe(false);
  });

  it('is incompatible when the size differs', () => {
    expect(isVehicleCompatible(requirements, { ...vehicle, trailerLengthFt: 48 })).toBe(false);
  });

  it('is incompatible when trailer axles differ', () => {
    expect(isVehicleCompatible(requirements, { ...vehicle, trailerAxles: 2 })).toBe(false);
  });

  it('is incompatible when tractor axles differ', () => {
    expect(isVehicleCompatible(requirements, { ...vehicle, tractorAxles: 2 })).toBe(false);
  });

  it('is incompatible when the load weight exceeds the vehicle capacity', () => {
    expect(isVehicleCompatible({ ...requirements, weightKg: 35000 }, vehicle)).toBe(false);
  });

  it('is compatible when the load weight equals the vehicle capacity', () => {
    expect(isVehicleCompatible({ ...requirements, weightKg: 30000 }, vehicle)).toBe(true);
  });

  it('is incompatible when the load exceeds the weight limit of the full configuration', () => {
    const limit = getWeightLimitKg(3, 3) as number;
    expect(
      isVehicleCompatible(
        { ...requirements, weightKg: limit + 1000 },
        { ...vehicle, capacityKg: limit + 5000 },
      ),
    ).toBe(false);
  });
});