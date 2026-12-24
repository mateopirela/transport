import { describe, expect, it } from 'vitest';

import {
  groupCarrierMatches,
  rankCarriers,
  scoreUnitForLoad,
  type CarrierCandidate,
  type CarrierUnit,
  type LoadRequirements,
} from './carrier-matching';

const load: LoadRequirements = {
  unitType: 'caja_seca',
  sizeFt: 53,
  axles: 5,
  weightKg: 20000,
};

function unit(overrides: Partial<CarrierUnit> = {}): CarrierUnit {
  return {
    id: 'unit-1',
    unitType: 'caja_seca',
    sizeFt: 53,
    axles: 5,
    capacityKg: 25000,
    distanceToOriginKm: 10,
    ...overrides,
  };
}

function carrier(companyId: string, units: CarrierUnit[]): CarrierCandidate {
  return { companyId, companyName: `Carrier ${companyId}`, units };
}

describe('scoreUnitForLoad', () => {
  it('marks a unit that meets every requirement as compatible with no reasons', () => {
    const result = scoreUnitForLoad(unit(), load);
    expect(result.compatible).toBe(true);
    expect(result.reasons).toEqual([]);
    expect(result.score).toBeGreaterThan(0);
    expect(result.score).toBeLessThanOrEqual(100);
  });

  it('rejects a unit of a different type and reports the reason', () => {
    const result = scoreUnitForLoad(unit({ unitType: 'plataforma' }), load);
    expect(result.compatible).toBe(false);
    expect(result.reasons).toContain('unit_type');
  });

  it('rejects a unit smaller than the required size', () => {
    const result = scoreUnitForLoad(unit({ sizeFt: 48 }), load);
    expect(result.compatible).toBe(false);
    expect(result.reasons).toContain('size');
  });

  it('accepts a unit larger than the required size', () => {
    const result = scoreUnitForLoad(unit({ sizeFt: 53 }), { ...load, sizeFt: 48 });
    expect(result.compatible).toBe(true);
  });

  it('rejects a unit with fewer axles than required', () => {
    const result = scoreUnitForLoad(unit({ axles: 4 }), load);
    expect(result.compatible).toBe(false);
    expect(result.reasons).toContain('axles');
  });

  it('accepts a unit with the exact number of axles', () => {
    const result = scoreUnitForLoad(unit({ axles: 5 }), load);
    expect(result.reasons).not.toContain('axles');
  });

  it('accepts a unit whose capacity equals the load weight exactly', () => {
    const result = scoreUnitForLoad(unit({ capacityKg: 20000 }), load);
    expect(result.compatible).toBe(true);
    expect(result.reasons).not.toContain('capacity');
  });

  it('rejects a unit whose capacity is one kilogram under the load weight', () => {
    const result = scoreUnitForLoad(unit({ capacityKg: 19999 }), load);
    expect(result.compatible).toBe(false);
    expect(result.reasons).toContain('capacity');
  });

  it('collects every incompatibility reason at once', () => {
    const result = scoreUnitForLoad(
      unit({ unitType: 'plataforma', sizeFt: 40, axles: 3, capacityKg: 5000 }),
      load,
    );
    expect(result.compatible).toBe(false);
    expect(result.reasons).toEqual(
      expect.arrayContaining(['unit_type', 'size', 'axles', 'capacity']),
    );
  });

  it('does not penalize requirements the load does not specify', () => {
    const result = scoreUnitForLoad(unit({ sizeFt: null, axles: null, capacityKg: null }), {
      unitType: 'caja_seca',
    });
    expect(result.compatible).toBe(true);
    expect(result.reasons).toEqual([]);
  });

  it('gives a closer unit a higher score than a farther one', () => {
    const near = scoreUnitForLoad(unit({ distanceToOriginKm: 5 }), load);
    const far = scoreUnitForLoad(unit({ distanceToOriginKm: 400 }), load);
    expect(near.compatible).toBe(true);
    expect(far.compatible).toBe(true);
    expect(near.score).toBeGreaterThan(far.score);
  });

  it('never lets distance alone make a compatible unit score below zero', () => {
    const result = scoreUnitForLoad(unit({ distanceToOriginKm: 100000 }), load);
    expect(result.score).toBeGreaterThanOrEqual(0);
  });

  it('scores an incompatible unit lower than a compatible one even when closer', () => {
    const incompatible = scoreUnitForLoad(
      unit({ unitType: 'plataforma', distanceToOriginKm: 0 }),
      load,
    );
    const compatible = scoreUnitForLoad(unit({ distanceToOriginKm: 300 }), load);
    expect(incompatible.score).toBeLessThan(compatible.score);
  });

  it('handles an unknown distance without throwing', () => {
    const result = scoreUnitForLoad(unit({ distanceToOriginKm: null }), load);
    expect(result.compatible).toBe(true);
    expect(Number.isFinite(result.score)).toBe(true);
  });
});

describe('rankCarriers', () => {
  it('uses the best compatible unit of each carrier', () => {
    const ranked = rankCarriers(
      [
        carrier('a', [
          unit({ id: 'a-far', distanceToOriginKm: 300 }),
          unit({ id: 'a-near', distanceToOriginKm: 5 }),
        ]),
      ],
      load,
    );
    expect(ranked).toHaveLength(1);
    expect(ranked[0]?.bestUnitId).toBe('a-near');
    expect(ranked[0]?.compatible).toBe(true);
  });

  it('sorts compatible carriers by score, highest first', () => {
    const ranked = rankCarriers(
      [
        carrier('far', [unit({ distanceToOriginKm: 500 })]),
        carrier('near', [unit({ distanceToOriginKm: 2 })]),
      ],
      load,
    );
    expect(ranked.map((r) => r.companyId)).toEqual(['near', 'far']);
  });

  it('places incompatible carriers after compatible ones', () => {
    const ranked = rankCarriers(
      [
        carrier('wrong', [unit({ unitType: 'plataforma', distanceToOriginKm: 0 })]),
        carrier('right', [unit({ distanceToOriginKm: 600 })]),
      ],
      load,
    );
    expect(ranked.map((r) => r.companyId)).toEqual(['right', 'wrong']);
    expect(ranked[1]?.compatible).toBe(false);
  });

  it('breaks ties deterministically by company name and then id', () => {
    const candidates = [
      carrier('c', [unit()]),
      carrier('a', [unit()]),
      carrier('b', [unit()]),
    ];
    const first = rankCarriers(candidates, load).map((r) => r.companyId);
    const second = rankCarriers([...candidates].reverse(), load).map((r) => r.companyId);
    expect(first).toEqual(['a', 'b', 'c']);
    expect(second).toEqual(first);
  });

  it('keeps a carrier with no units as incompatible instead of dropping it', () => {
    const ranked = rankCarriers([carrier('empty', [])], load);
    expect(ranked).toHaveLength(1);
    expect(ranked[0]?.compatible).toBe(false);
    expect(ranked[0]?.bestUnitId).toBeNull();
  });

  it('does not mutate its input', () => {
    const candidates = [carrier('b', [unit()]), carrier('a', [unit()])];
    const snapshot = JSON.parse(JSON.stringify(candidates));
    rankCarriers(candidates, load);
    expect(candidates).toEqual(snapshot);
  });
});

describe('groupCarrierMatches', () => {
  it('splits ranked carriers into recommended and others', () => {
    const ranked = rankCarriers(
      [
        carrier('ok', [unit()]),
        carrier('wrong-type', [unit({ unitType: 'plataforma' })]),
        carrier('no-units', []),
      ],
      load,
    );
    const groups = groupCarrierMatches(ranked);
    expect(groups.recommended.map((r) => r.companyId)).toEqual(['ok']);
    expect(groups.others.map((r) => r.companyId).sort()).toEqual(['no-units', 'wrong-type']);
  });

  it('preserves the ranking order inside each group', () => {
    const ranked = rankCarriers(
      [
        carrier('far', [unit({ distanceToOriginKm: 400 })]),
        carrier('near', [unit({ distanceToOriginKm: 1 })]),
      ],
      load,
    );
    const groups = groupCarrierMatches(ranked);
    expect(groups.recommended.map((r) => r.companyId)).toEqual(['near', 'far']);
    expect(groups.others).toEqual([]);
  });

  it('returns empty groups for an empty list', () => {
    expect(groupCarrierMatches([])).toEqual({ recommended: [], others: [] });
  });
});