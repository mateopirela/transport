import { validationMessages } from '@transport/shared';
import { describe, expect, it } from 'vitest';

import {
  axlesOfTruck,
  centsToPesosText,
  fieldForPath,
  loadToFormValues,
  newLoadIntent,
  parseBrokeredLoadForm,
  parseLoadForm,
  placeFromValues,
  toLoadInput,
  toLocalInput,
} from './form';

const valid: Record<string, string> = {
  'origin.address': 'Av. Constitución 100, Monterrey, Nuevo León',
  'origin.city': 'Monterrey',
  'origin.state': 'Nuevo León',
  'origin.lat': '25.6866',
  'origin.lng': '-100.3161',
  'origin.placeId': 'ChIJ-origin',
  'destination.address': 'Av. Vallarta 500, Guadalajara, Jalisco',
  'destination.city': 'Guadalajara',
  'destination.state': 'Jalisco',
  'destination.lat': '20.6597',
  'destination.lng': '-103.3496',
  pickupStart: '2099-03-10T08:00',
  pickupEnd: '2099-03-10T14:00',
  deliveryStart: '2099-03-11T08:00',
  deliveryEnd: '2099-03-11T18:00',
  cargoType: 'palletized',
  description: 'Tarimas de refrescos',
  weightKg: '18,000',
  truck: 'fifth_wheel',
  bodyType: 'dry_van',
  bodyLength: '53',
  axleConfiguration: 'T3-S2',
  declaredValue: '900,000',
  price: '$32,500.50',
};

describe('parseBrokeredLoadForm (I6)', () => {
  it('reads the price as the optional target of the client', () => {
    const result = parseBrokeredLoadForm({ ...valid, price: '11,500' }, []);
    expect(result.success).toBe(true);
    if (!result.success) return;
    expect(result.targetPriceCents).toBe(1_150_000);
    expect(result.data.origin.city).toBe('Monterrey');
  });

  it('asks for a quote ("Por cotizar") when the price is empty', () => {
    for (const price of ['', '   ']) {
      const result = parseBrokeredLoadForm({ ...valid, price }, []);
      expect(result.success).toBe(true);
      if (result.success) expect(result.targetPriceCents).toBeNull();
    }
    const missing: Record<string, string> = { ...valid };
    delete missing.price;
    const result = parseBrokeredLoadForm(missing, []);
    expect(result.success && result.targetPriceCents).toBeNull();
  });

  it('refuses a malformed target on the price field', () => {
    const result = parseBrokeredLoadForm({ ...valid, price: '12.345' }, []);
    expect(result.success).toBe(false);
    if (result.success) return;
    expect(result.state.fieldErrors?.price).toBeTruthy();
  });

  it('keeps what the client typed when another field fails', () => {
    for (const price of ['', '9,000']) {
      const result = parseBrokeredLoadForm({ ...valid, price, weightKg: 'x' }, ['tarp']);
      expect(result.success).toBe(false);
      if (result.success) return;
      expect(result.state.fieldErrors?.weightKg).toBeTruthy();
      expect(result.state.fieldErrors?.price).toBeUndefined();
      expect(result.state.values?.price).toBe(price);
      expect(result.state.values?.specialRequirements).toBe('tarp');
    }
  });
});

describe('a new load (N-D4)', () => {
  it('is sent to Logística by any button but "Guardar borrador"', () => {
    for (const intent of ['send', 'publish', '', null, undefined]) {
      expect(newLoadIntent(intent)).toBe('send');
    }
    expect(newLoadIntent('draft')).toBe('draft');
  });

  it('is kept as a draft with or without a price (N2)', () => {
    const saved = parseLoadForm(valid, []);
    expect(saved.success && saved.data.proposedPriceCents).toBe(3_250_050);
    const empty = parseLoadForm({ ...valid, price: '  ' }, []);
    expect(empty.success && empty.data.proposedPriceCents).toBeUndefined();
    expect(empty.success).toBe(true);
  });
});

describe('the unit, the tolls and the insurance (N2)', () => {
  it('reads two trailers, another length and the times', () => {
    const result = parseLoadForm(
      {
        ...valid,
        truck: 'full',
        bodyLength: 'other',
        bodyLengthOther: '38',
        axleConfiguration: 'any',
        loadingMinutes: '60',
        unloadingMinutes: '',
      },
      [],
    );
    expect(result.success && result.data).toMatchObject({
      truckType: 'fifth_wheel',
      doubleTrailer: true,
      bodyLengthFt: 38,
      loadingMinutes: 60,
      declaredValueCents: 90_000_000,
    });
    expect(result.success && result.data.unloadingMinutes).toBeUndefined();
    expect(result.success && result.data.axleConfiguration).toBeUndefined();
  });

  it('offers only the axles of the truck', () => {
    expect(axlesOfTruck('')).toEqual([]);
    const codes = (truck: string) => axlesOfTruck(truck).map((x) => x.code);
    expect(codes('fifth_wheel')).toContain('T3-S2');
    expect(codes('full')).not.toContain('T3-S2');
    expect(codes('rabon')).not.toContain('T3-S2');
  });

  it('shows each error on its field', () => {
    const empty = parseLoadForm(
      {
        ...valid,
        truck: '',
        bodyType: '',
        bodyLength: '',
        axleConfiguration: '',
        declaredValue: '',
      },
      [],
    );
    expect(!empty.success && Object.keys(empty.state.fieldErrors ?? {}).sort()).toEqual([
      'axleConfiguration',
      'bodyLength',
      'bodyType',
      'declaredValue',
      'truck',
    ]);
    const tolls = parseLoadForm({ ...valid, tolls: '40,000' }, []);
    expect(!tolls.success && tolls.state.fieldErrors).toEqual({
      tolls: validationMessages.tollsOverPrice,
    });
  });
});

describe('parseLoadForm', () => {
  it('turns the form into the schema payload, in Mexico City time and cents', () => {
    const result = parseLoadForm(valid, ['tarp', 'liftgate']);
    expect(result.success).toBe(true);
    if (!result.success) return;
    expect(result.data).toMatchObject({
      origin: { city: 'Monterrey', state: 'Nuevo León', lat: 25.6866, placeId: 'ChIJ-origin' },
      destination: { city: 'Guadalajara', lat: 20.6597, lng: -103.3496 },
      pickupWindow: { start: '2099-03-10T08:00:00-06:00', end: '2099-03-10T14:00:00-06:00' },
      weightKg: 18000,
      proposedPriceCents: 3250050,
      specialRequirements: ['tarp', 'liftgate'],
    });
    expect(result.data.destination.placeId).toBeUndefined();
    expect(result.data.volumeM3).toBeUndefined();
  });

  it('reports errors on the fields the form shows', () => {
    const entries = { ...valid, price: '12.345', pickupEnd: '2099-03-10T07:00', weightKg: 'x' };
    delete (entries as Record<string, string | undefined>)['destination.address'];
    delete (entries as Record<string, string | undefined>)['destination.lat'];
    const result = parseLoadForm(entries, ['tarp']);
    expect(result.success).toBe(false);
    if (result.success) return;
    expect(Object.keys(result.state.fieldErrors ?? {}).sort()).toEqual(
      ['destination', 'pickupEnd', 'price', 'weightKg'].sort(),
    );
    // The form is refilled, including the checked requirements.
    expect(result.state.values?.specialRequirements).toBe('tarp');
    expect(result.state.values?.price).toBe('12.345');
  });

  it('rejects the same place as origin and destination', () => {
    const result = parseLoadForm(
      {
        ...valid,
        'destination.lat': valid['origin.lat'] ?? '',
        'destination.lng': valid['origin.lng'] ?? '',
      },
      [],
    );
    expect(result.success).toBe(false);
    if (!result.success) expect(result.state.fieldErrors?.destination).toBeDefined();
  });

  it('leaves invalid date-times for the schema to reject', () => {
    const input = toLoadInput({ ...valid, pickupStart: '2099-02-30T08:00' }, []);
    expect(input.pickupWindow).toEqual({ start: undefined, end: '2099-03-10T14:00:00-06:00' });
  });
});

describe('fieldForPath', () => {
  it('maps schema paths to form fields', () => {
    expect(fieldForPath(['origin', 'lat'])).toBe('origin');
    expect(fieldForPath(['pickupWindow', 'start'])).toBe('pickupStart');
    expect(fieldForPath(['deliveryWindow', 'end'])).toBe('deliveryEnd');
    expect(fieldForPath(['deliveryWindow'])).toBe('deliveryStart');
    expect(fieldForPath(['proposedPriceCents'])).toBe('price');
    expect(fieldForPath(['specialRequirements', 1])).toBe('specialRequirements');
    expect(fieldForPath([])).toBe('');
  });
});

describe('edit values', () => {
  const row = {
    origin_address: 'Monterrey, Nuevo León',
    origin_city: 'Monterrey',
    origin_state: 'Nuevo León',
    origin_lat: 25.6866,
    origin_lng: -100.3161,
    origin_place_id: null,
    destination_address: 'Guadalajara, Jalisco',
    destination_city: 'Guadalajara',
    destination_state: 'Jalisco',
    destination_lat: 20.6597,
    destination_lng: -103.3496,
    destination_place_id: 'ChIJ-dest',
    pickup_window_start: '2099-03-10T14:00:00+00:00',
    pickup_window_end: '2099-03-10T20:00:00+00:00',
    delivery_window_start: '2099-03-11T14:00:00+00:00',
    delivery_window_end: '2099-03-12T00:30:00+00:00',
    cargo_type: 'general',
    description: 'Cajas',
    weight_kg: 1200.5,
    volume_m3: null,
    unit_type: 'torton',
    special_requirements: ['tarp'],
    proposed_price_cents: 1500000,
    notes: null,
    truck_type: 'torton',
    body_type: 'dry_van',
    body_length_ft: 24,
    double_trailer: false,
    axle_configuration: null,
    loading_minutes: 90,
    unloading_minutes: null,
    requirements_text: 'Botas y casco',
    manager_notes: 'Entrar por la rampa 3',
    tolls_cents: 120000,
    declared_value_cents: 50000000,
    insurance_requirements: null,
  } as unknown as Parameters<typeof loadToFormValues>[0];

  it('round-trips a stored load through the form', () => {
    const values = loadToFormValues(row);
    expect(values.pickupStart).toBe('2099-03-10T08:00');
    expect(values.deliveryEnd).toBe('2099-03-11T18:30');
    expect(values.price).toBe('15000');
    expect(values['destination.placeId']).toBe('ChIJ-dest');
    const result = parseLoadForm(values, (values.specialRequirements ?? '').split(','));
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.pickupWindow.start).toBe('2099-03-10T08:00:00-06:00');
      expect(result.data.proposedPriceCents).toBe(1500000);
      expect(result.data).toMatchObject({
        truckType: 'torton',
        unitType: 'torton',
        bodyLengthFt: 24,
        loadingMinutes: 90,
        tollsCents: 120000,
        declaredValueCents: 50000000,
        requirementsText: 'Botas y casco',
        managerNotes: 'Entrar por la rampa 3',
      });
      expect(result.data.axleConfiguration).toBeUndefined();
    }
  });

  it('fills what a load from before N2 said, and asks the rest', () => {
    const old = {
      ...row,
      truck_type: null,
      body_type: null,
      body_length_ft: null,
      double_trailer: null,
      declared_value_cents: null,
      manager_notes: null,
      notes: 'Notas de antes',
    };
    expect(loadToFormValues({ ...old, unit_type: 'dry_van' })).toMatchObject({
      truck: '',
      bodyType: 'dry_van',
      bodyLength: '',
      axleConfiguration: '',
      // Public since it was published: not copied to the private field.
      managerNotes: '',
    });
    expect(loadToFormValues({ ...old, unit_type: 'rabon' })).toMatchObject({
      truck: 'rabon',
      bodyType: '',
    });
    // A draft without a price (N2) leaves the field empty.
    expect(loadToFormValues({ ...old, proposed_price_cents: null }).price).toBe('');
  });

  it('reads the places back for the map', () => {
    const values = loadToFormValues(row);
    expect(placeFromValues(values, 'origin')).toMatchObject({ city: 'Monterrey', lat: '25.6866' });
    expect(placeFromValues({}, 'destination')).toBeNull();
  });

  it('formats cents and local times for inputs', () => {
    expect(centsToPesosText(1250050)).toBe('12500.50');
    expect(centsToPesosText('99')).toBe('0.99');
    expect(toLocalInput('2026-10-15T05:59:00Z')).toBe('2026-10-14T23:59');
  });

  it('leaves a stored date it cannot read empty instead of throwing', () => {
    expect(toLocalInput('10000-01-01T05:59:00+00:00')).toBe('');
  });
});
