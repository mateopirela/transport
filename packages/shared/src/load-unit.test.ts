import { describe, expect, it } from 'vitest';

import { loadUnitFacts } from './copy';
import { LOAD_TRUCK_VALUES, loadTruck, loadUnitAnswers, typicalCargoKg } from './load-unit';

const old = {
  unit_type: 'dry_van',
  truck_type: null,
  body_type: null,
  body_length_ft: null,
  double_trailer: null,
  axle_configuration: null,
  loading_minutes: null,
  unloading_minutes: null,
} as const;

const full = {
  ...old,
  truck_type: 'fifth_wheel',
  body_type: 'dry_van',
  body_length_ft: 40,
  double_trailer: true,
  axle_configuration: 'T3-S2-R4',
  loading_minutes: 90,
  unloading_minutes: 60,
} as const;

describe('loadTruck', () => {
  it('knows every option of the form and nothing else', () => {
    for (const value of LOAD_TRUCK_VALUES) expect(loadTruck(value)?.value).toBe(value);
    for (const value of ['', null, undefined, 'other']) expect(loadTruck(value)).toBeUndefined();
  });
});

describe('loadUnitAnswers', () => {
  it('reads back the truck, its trailers and the body', () => {
    expect(loadUnitAnswers(full)).toEqual({ truck: 'full', body: 'dry_van' });
    expect(loadUnitAnswers({ ...full, double_trailer: false }).truck).toBe('fifth_wheel');
  });

  it('takes from a load from before N2 only what it said', () => {
    expect(loadUnitAnswers(old)).toEqual({ truck: '', body: 'dry_van' });
    expect(loadUnitAnswers({ ...old, unit_type: 'torton' })).toEqual({ truck: 'torton', body: '' });
  });
});

describe('loadUnitFacts', () => {
  it('shows only the type of unit of a load from before N2', () => {
    expect(loadUnitFacts(old)).toEqual([['Tipo de unidad', 'Caja seca']]);
  });

  it('shows each part, with the two trailers and the times', () => {
    const facts = Object.fromEntries(loadUnitFacts(full));
    expect(facts['Tamaño']).toBe('2 de 40 pies');
    expect(facts['Tipo de unidad']).toBe('Caja seca');
    expect(facts.Ejes).toContain('T3-S2-R4');
    expect(facts['Tiempo de carga']).toBeTruthy();
    expect(facts['Tiempo de descarga']).toBeTruthy();
  });

  it('says that the axles are still to be defined', () => {
    const facts = Object.fromEntries(loadUnitFacts({ ...full, axle_configuration: null }));
    expect(facts.Ejes).toBe('Por definir con Logística');
  });
});

describe('typicalCargoKg', () => {
  it('is what is left of the gross weight after the usual empty unit', () => {
    expect(typicalCargoKg('fifth_wheel', 'dry_van', 'T3-S2')).toBe(30_500);
    expect(typicalCargoKg('torton', 'dry_van', 'C3-10')).toBe(16_500);
    expect(typicalCargoKg('full', 'dry_van', 'T3-S2')).toBeNull();
    expect(typicalCargoKg('fifth_wheel', 'dry_van', 'any')).toBeNull();
    expect(typicalCargoKg('fifth_wheel', '', 'T3-S2')).toBeNull();
  });
});
