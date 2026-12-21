// What HERE is asked with (W5, D31-E3): the catalog of trucks, its polyline
// format and the comparison of its tolls with the catalog's.
import { describe, expect, it } from 'vitest';

import { AXLE_CONFIGURATIONS, configurationAxles, grossCeilingKg } from '../axle-configurations';
import { UNIT_TYPES } from '../enums';
import { vehicleFormSchema } from '../schemas/vehicle';
import { decodeFlexiblePolyline, simplifyPath } from './flexible-polyline';
import { tollDifferences, tollsDifferMuch } from './toll-differences';
import {
  hasTruckMeasures,
  parseTruckConfiguration,
  parseTruckMeasures,
  RIGID_TRUCKS,
  TRAILER_BODIES,
  truckProfile,
  truckProfileKey,
  typicalTareKg,
  type TripTruck,
} from './truck';

const truck = (over: Partial<TripTruck> = {}): TripTruck => ({
  kind: 'trailer',
  unitType: 'dry_van',
  axles: 5,
  cargoKg: 20_000,
  hazmat: false,
  ...over,
});

describe('truckProfile', () => {
  it('describes a loaded tractor-trailer: its tare plus the load', () => {
    expect(truckProfile(truck())).toEqual({
      type: 'tractor',
      heightCm: 415,
      widthCm: 260,
      lengthCm: 2300,
      grossWeightKg: 36_000,
      // Once the steering axle has its 6.5 t, the other four share 29.5 t.
      weightPerAxleKg: 7_375,
      axles: 5,
      trailers: 1,
      hazmat: false,
    });
  });

  it('uses the maximum of the kind when the weight of the load is unknown', () => {
    expect(truckProfile(truck({ cargoKg: null })).grossWeightKg).toBe(46_500);
    expect(truckProfile(truck({ cargoKg: 0 })).grossWeightKg).toBe(46_500);
    expect(truckProfile(truck({ axles: 9, cargoKg: null })).grossWeightKg).toBe(66_500);
    expect(
      truckProfile(truck({ kind: 'rigid', unitType: 'rabon', axles: 2, cargoKg: null })),
    ).toMatchObject({ grossWeightKg: 19_000, weightPerAxleKg: 12_500 });
  });

  it('rounds the weight up and never asks for a lighter truck than the one that goes', () => {
    expect(truckProfile(truck({ cargoKg: 20_001 })).grossWeightKg).toBe(36_500);
    // Up to the maximum, not past it because of the rounding.
    expect(truckProfile(truck({ cargoKg: 30_400 })).grossWeightKg).toBe(46_500);
    // Over it, its real weight.
    expect(truckProfile(truck({ cargoKg: 40_000 })).grossWeightKg).toBe(56_000);
  });

  it('a "full" pulls two trailers', () => {
    expect(truckProfile(truck({ axles: 9 }))).toMatchObject({
      type: 'tractor',
      trailers: 2,
      lengthCm: 3100,
      grossWeightKg: 45_000,
    });
  });

  it('a truck without a tractor is a straight one, with a trailer past three axles', () => {
    expect(truckProfile(truck({ kind: 'rigid', axles: 3 }))).toMatchObject({
      type: 'straightTruck',
      trailers: 0,
      lengthCm: 1400,
    });
    expect(truckProfile(truck({ kind: 'rigid', unitType: 'torton', axles: 5 }))).toMatchObject({
      type: 'straightTruck',
      trailers: 1,
      lengthCm: 3100,
    });
    expect(truckProfile(truck({ kind: null, axles: 2 })).type).toBe('straightTruck');
    expect(truckProfile(truck({ kind: 'rigid', unitType: 'pickup_3_5t', axles: 2 }))).toMatchObject(
      { heightCm: 320, grossWeightKg: 23_500 },
    );
  });

  it('takes an unknown unit for the tallest and heaviest one', () => {
    for (const unitType of [null, 'otro']) {
      expect(truckProfile(truck({ kind: null, unitType }))).toMatchObject({
        type: 'tractor',
        heightCm: 425,
        grossWeightKg: 39_000,
      });
    }
    expect(truckProfile(truck({ axles: Number.NaN })).axles).toBe(5);
    expect(truckProfile(truck({ axles: 40 })).axles).toBe(9);
  });

  it('has every kind of unit of the fleet, within the legal size', () => {
    for (const unitType of UNIT_TYPES) {
      expect(TRAILER_BODIES.has(unitType) || RIGID_TRUCKS.has(unitType), unitType).toBe(true);
      for (let axles = 2; axles <= 9; axles++) {
        const p = truckProfile(truck({ unitType, axles, cargoKg: null }));
        expect(p.heightCm).toBeLessThanOrEqual(425);
        expect(p.widthCm).toBeLessThanOrEqual(260);
        expect(p.lengthCm).toBeLessThanOrEqual(3100);
        expect(p.grossWeightKg).toBeLessThanOrEqual(66_500);
        expect(p.weightPerAxleKg).toBeLessThan(p.grossWeightKg);
      }
    }
  });

  it('every part of it changes the key of the cache', () => {
    const base = truckProfile(truck());
    const changed = Object.entries(base).map(([field, value]) =>
      truckProfileKey({
        ...base,
        [field]:
          typeof value === 'number' ? value + 1 : value === 'tractor' ? 'straightTruck' : true,
      }),
    );
    expect(new Set([truckProfileKey(base), ...changed]).size).toBe(changed.length + 1);
  });
});

describe('the configuration of the unit (N1)', () => {
  it('is read from the JSON of the trip, without what is not valid', () => {
    expect(parseTruckConfiguration({ truckAxles: 2, trailers: 1 })).toEqual({
      truckAxles: 2,
      trailers: 1,
    });
    expect(parseTruckConfiguration({ truckAxles: 3, trailers: 0 })).toEqual({
      truckAxles: 3,
      trailers: 0,
    });
    for (const none of [null, 'C2', {}, { truckAxles: 7, trailers: 3 }, { truckAxles: '2' }]) {
      expect(parseTruckConfiguration(none)).toEqual({});
    }
  });

  it('tells the weight and the trailers that the axles alone do not', () => {
    const other = { kind: 'rigid', axles: 5, cargoKg: 20_000 };
    expect(truckProfile(truck({ ...other, truckAxles: 2, trailers: 1 })).grossWeightKg).toBe(
      37_000,
    );
    expect(truckProfile(truck({ ...other, truckAxles: 3, trailers: 1 })).grossWeightKg).toBe(
      40_000,
    );
    // A full of five axles is as long as one of nine.
    expect(truckProfile(truck({ trailers: 2 }))).toMatchObject({
      trailers: 2,
      lengthCm: 3100,
      grossWeightKg: 45_000,
    });
  });

  it('leaves the truck of a unit registered before N1 as it was', () => {
    const before = [2, 3, 4, 5, 6].map(
      (axles) => truckProfile(truck({ kind: 'rigid', axles })).grossWeightKg,
    );
    expect(before).toEqual([28_000, 31_000, 40_000, 40_000, 40_000]);
  });

  it('gives the route the same truck the unit form accepted, within its limit', () => {
    for (const c of AXLE_CONFIGURATIONS) {
      const truckType = c.truckTypes[c.truckTypes.length - 1] ?? 'other';
      const rigid = truckType !== 'fifth_wheel';
      const trailers = rigid ? Number(c.trailerAxles > 0) : c.doubleTrailer ? 2 : 1;
      const axles = configurationAxles(c);
      const unit = { rigid, body: 'dry_van', axles, truckAxles: c.truckAxles, trailers };
      const capacityKg = grossCeilingKg(c) - typicalTareKg(unit);
      const form = {
        kind: rigid ? 'rigid' : 'trailer',
        truckType,
        plate: 'ABC1234',
        bodyType: 'dry_van',
        bodyLengthFt: 40,
        doubleTrailer: c.doubleTrailer,
        axleConfiguration: c.code,
        hasCamera: true,
        hasGps: true,
      };
      const accepts = (kg: number) =>
        vehicleFormSchema.safeParse({ ...form, capacityKg: kg }).success;
      expect([accepts(capacityKg), accepts(capacityKg + 1)], c.code).toEqual([true, false]);
      const profile = truckProfile(
        truck({
          kind: rigid ? 'rigid' : 'trailer',
          axles,
          trailers,
          ...(rigid ? { truckAxles: c.truckAxles } : {}),
          cargoKg: capacityKg,
        }),
      );
      expect(profile.grossWeightKg, c.code).toBe(grossCeilingKg(c));
    }
  });
});

describe('the real dimensions of the unit (X6)', () => {
  const measures = {
    heightCm: 398,
    widthCm: 250,
    lengthCm: 2_050,
    tareKg: 17_200,
    maxGrossKg: 43_000,
  };

  it('replace the typical ones, and the weights follow them', () => {
    expect(truckProfile(truck(measures))).toEqual({
      ...truckProfile(truck()),
      heightCm: 398,
      widthCm: 250,
      lengthCm: 2_050,
      // 17.2 t + 20 t, up to the next half ton.
      grossWeightKg: 37_500,
      weightPerAxleKg: 7_750,
    });
    expect(truckProfile(truck({ ...measures, cargoKg: null })).grossWeightKg).toBe(43_000);
  });

  it('one alone changes only what it says', () => {
    const typical = truckProfile(truck());
    expect(truckProfile(truck({ heightCm: 440 }))).toEqual({ ...typical, heightCm: 440 });
    expect(truckProfile(truck({ lengthCm: 1_800 }))).toEqual({ ...typical, lengthCm: 1_800 });
    // With the weight of the load known, the maximum changes nothing.
    expect(truckProfile(truck({ maxGrossKg: 45_000 }))).toEqual(typical);
  });

  it('are of the whole unit: no trailer is added to them', () => {
    const full = truck({ axles: 9, tareKg: 24_000, lengthCm: 2_900 });
    expect(truckProfile(full)).toMatchObject({ grossWeightKg: 44_000, lengthCm: 2_900 });
    const rigid = truck({ kind: 'rigid', unitType: 'torton', axles: 5, tareKg: 15_000 });
    expect(truckProfile(rigid).grossWeightKg).toBe(35_000);
  });

  it('never ask for a truck lighter than the one that goes', () => {
    // Loaded over its recorded maximum: its real weight.
    expect(truckProfile(truck({ maxGrossKg: 30_000 })).grossWeightKg).toBe(36_000);
    // Empty, over the typical maximum of a pickup, with the load unknown.
    const heavy = truck({ kind: 'rigid', unitType: 'pickup_3_5t', axles: 2, tareKg: 8_000 });
    expect(truckProfile({ ...heavy, cargoKg: null }).grossWeightKg).toBe(8_000);
  });

  it('are read from the JSON of the trip, without what is not a measure', () => {
    expect(parseTruckMeasures({ ...measures, axles: 5, kind: 'rigid' })).toEqual(measures);
    expect(
      parseTruckMeasures({
        heightCm: '398',
        widthCm: 0,
        lengthCm: -1,
        tareKg: null,
        maxGrossKg: 1.5,
      }),
    ).toEqual({});
    for (const none of [null, undefined, 'x', {}, { axles: 5 }]) {
      expect(hasTruckMeasures(none)).toBe(false);
    }
    expect(hasTruckMeasures({ tareKg: 9_000 })).toBe(true);
  });
});

describe('decodeFlexiblePolyline', () => {
  it("reads the example of HERE's specification", () => {
    expect(decodeFlexiblePolyline('BFoz5xJ67i1B1B7PzIhaxL7Y')).toEqual([
      { lat: 50.10228, lng: 8.69821 },
      { lat: 50.10201, lng: 8.69567 },
      { lat: 50.10063, lng: 8.6915 },
      { lat: 50.09878, lng: 8.68752 },
    ]);
  });

  it('leaves out the third dimension', () => {
    // Precision 5 with an elevation (type 3, precision 0): two points at 2 and 3 m.
    expect(decodeFlexiblePolyline('B1BoCoCEoCoCC')).toEqual([
      { lat: 0.00036, lng: 0.00036 },
      { lat: 0.00072, lng: 0.00072 },
    ]);
  });

  it.each([
    ['nothing', ''],
    ['another version', 'CFoz5xJ67i1B'],
    ['a character outside the alphabet', 'BFoz5xJ67i1B~'],
    ['a number cut short', 'BFoz5xJ67i1B1'],
    ['a point without its longitude', 'BFoz5xJ'],
    ['a point out of range', 'BAgG7G'],
    ['a number without an end', `BF${'_'.repeat(40)}`],
  ])('refuses %s', (_, encoded) => {
    expect(decodeFlexiblePolyline(encoded)).toBeNull();
  });
});

describe('simplifyPath', () => {
  it('drops what strays less than the tolerance and keeps the bends and the ends', () => {
    const line = [
      { lat: 20, lng: -100 },
      { lat: 20.00001, lng: -99.95 },
      { lat: 20, lng: -99.9 },
      { lat: 20.5, lng: -99.9 },
    ];
    expect(simplifyPath(line)).toEqual([line[0], line[2], line[3]]);
    expect(simplifyPath(line.slice(0, 2))).toEqual(line.slice(0, 2));
    expect(simplifyPath([])).toEqual([]);
  });

  it('keeps the far end of a road that comes back to where it starts', () => {
    const a = { lat: 20, lng: -100 };
    const b = { lat: 20.4, lng: -100 };
    expect(simplifyPath([a, b, a])).toEqual([a, b, a]);
  });

  it('holds with a long road', () => {
    const line = Array.from({ length: 50_000 }, (_, i) => ({
      lat: 20 + i / 10_000,
      lng: -100 + Math.sin(i / 200) / 10,
    }));
    const simplified = simplifyPath(line);
    expect(simplified.length).toBeLessThan(5_000);
    expect(simplified.at(-1)).toEqual(line.at(-1));
  });
});

describe('tollDifferences', () => {
  const row = (over: Record<string, unknown> = {}) => ({
    corridor_id: 'k1',
    corridor_name: 'MTY–GDL',
    reversed: false,
    path_truck: { axles: 5 },
    segments: [{ id: 'a' }, { id: 'b' }],
    path_tolls_cents: 120_000,
    path_tolls_at: '2026-12-10T18:00:00+00:00',
    ...over,
  });
  const catalog =
    (tolls: Record<string, number | null>) =>
    (id: string): number | null =>
      tolls[id] ?? null;

  it('differs much past 15% and $150, in either direction', () => {
    expect(tollsDifferMuch(100_000, 120_000)).toBe(true);
    expect(tollsDifferMuch(120_000, 100_000)).toBe(true);
    expect(tollsDifferMuch(100_000, 110_000)).toBe(false);
    expect(tollsDifferMuch(10_000, 20_000)).toBe(false);
    expect(tollsDifferMuch(1_000_000, 1_020_000)).toBe(false);
  });

  it("compares HERE's latest total with the catalog's of today", () => {
    expect(tollDifferences([row()], catalog({ a: 50_000, b: 0 }))).toEqual([
      {
        corridorId: 'k1',
        corridorName: 'MTY–GDL',
        reversed: false,
        tollClass: 'c5',
        catalogCents: 50_000,
        hereCents: 120_000,
        hereAt: '2026-12-10T18:00:00+00:00',
      },
    ]);
    // Once the admin corrects it, it goes away.
    expect(tollDifferences([row()], catalog({ a: 70_000, b: 48_000 }))).toEqual([]);
  });

  it('counts only the latest of each corridor, direction and class', () => {
    const rows = [
      row({ path_tolls_cents: 51_000 }),
      row(),
      row({ reversed: true }),
      row({ path_truck: { axles: 9 } }),
    ];
    expect(
      tollDifferences(rows, catalog({ a: 50_000, b: 0 })).map((d) => [d.reversed, d.tollClass]),
    ).toEqual([
      [true, 'c5'],
      [false, 'c9'],
    ]);
  });

  it('uses the axles HERE counted with, not the class the trip was assigned with', () => {
    // Assigned with 5 axles, edited to 6 before leaving.
    const edited = row({ toll_class: 'c5', path_truck: { axles: 6 }, path_tolls_cents: 90_000 });
    const asked: string[] = [];
    expect(
      tollDifferences([edited], (_, tollClass) => {
        asked.push(tollClass);
        return tollClass === 'c6' ? 45_000 : 10_000;
      }),
    ).toEqual([]);
    expect(new Set(asked)).toEqual(new Set(['c6']));
  });

  it('leaves out a corridor with an unknown tariff and malformed rows', () => {
    expect(tollDifferences([row()], catalog({ a: 50_000, b: null }))).toEqual([]);
    const odd = [
      null,
      row({ segments: [] }),
      row({ segments: null }),
      row({ path_truck: { axles: 12 } }),
      row({ path_truck: null }),
      row({ path_tolls_cents: null }),
      row({ path_tolls_at: null }),
      row({ corridor_id: null }),
      row({ segments: [{}] }),
    ];
    expect(tollDifferences(odd, catalog({ a: 0, b: 0 }))).toEqual([]);
  });
});
