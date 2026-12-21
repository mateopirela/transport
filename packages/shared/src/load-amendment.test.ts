import { describe, expect, it } from 'vitest';

import {
  classifyLoadAmendment,
  diffLoad,
  MAJOR_LOAD_FIELDS,
  type LoadAmendableFields,
} from './load-amendment';

const base: LoadAmendableFields = {
  origin: 'Monterrey, NL',
  destination: 'Guadalajara, JAL',
  cargoDescription: 'Cajas de autopartes',
  weightKg: 12000,
  pickupAt: '2027-02-01T09:00:00.000Z',
  deliveryAt: '2027-02-02T18:00:00.000Z',
  notes: 'Llamar al llegar',
};

describe('diffLoad', () => {
  it('returns no changes for identical loads', () => {
    expect(diffLoad(base, { ...base })).toEqual([]);
  });

  it('returns each changed field with its previous and new value', () => {
    const changes = diffLoad(base, { ...base, weightKg: 15000, notes: 'Sin cita' });
    expect(changes).toHaveLength(2);
    expect(changes).toContainEqual({ field: 'weightKg', from: 12000, to: 15000 });
    expect(changes).toContainEqual({ field: 'notes', from: 'Llamar al llegar', to: 'Sin cita' });
  });

  it('does not report fields that were not modified', () => {
    const changes = diffLoad(base, { ...base, destination: 'Querétaro, QRO' });
    expect(changes.map((c) => c.field)).toEqual(['destination']);
  });
});

describe('MAJOR_LOAD_FIELDS', () => {
  it('includes weight, destination, cargo and schedule fields', () => {
    expect(MAJOR_LOAD_FIELDS).toEqual(
      expect.arrayContaining(['weightKg', 'destination', 'cargoDescription', 'pickupAt', 'deliveryAt']),
    );
  });

  it('does not include free-text notes', () => {
    expect(MAJOR_LOAD_FIELDS).not.toContain('notes');
  });
});

describe('classifyLoadAmendment', () => {
  it('reports no change when nothing differs', () => {
    const result = classifyLoadAmendment({ status: 'published', before: base, after: { ...base } });
    expect(result.changes).toEqual([]);
    expect(result.classification).toBe('none');
    expect(result.outcome).toBe('apply');
  });

  describe.each(['draft', 'published', 'quoted'] as const)('before contracting (%s)', (status) => {
    it('applies major changes directly', () => {
      const result = classifyLoadAmendment({
        status,
        before: base,
        after: { ...base, weightKg: 20000, destination: 'León, GTO' },
      });
      expect(result.classification).toBe('major');
      expect(result.outcome).toBe('apply');
      expect(result.requiresReview).toBe(false);
      expect(result.requiresAuthorization).toBe(false);
      expect(result.notifyParties).toBe(false);
    });

    it('applies minor changes directly', () => {
      const result = classifyLoadAmendment({
        status,
        before: base,
        after: { ...base, notes: 'Entrada por puerta 3' },
      });
      expect(result.classification).toBe('minor');
      expect(result.outcome).toBe('apply');
    });
  });

  describe('after the quote is accepted', () => {
    it.each([
      ['weightKg', { weightKg: 13000 }],
      ['destination', { destination: 'León, GTO' }],
      ['cargoDescription', { cargoDescription: 'Maquinaria' }],
      ['pickupAt', { pickupAt: '2027-02-01T12:00:00.000Z' }],
      ['deliveryAt', { deliveryAt: '2027-02-03T18:00:00.000Z' }],
    ] as const)('sends a %s change to Logística review', (_field, patch) => {
      const result = classifyLoadAmendment({
        status: 'accepted',
        before: base,
        after: { ...base, ...patch },
      });
      expect(result.classification).toBe('major');
      expect(result.outcome).toBe('review');
      expect(result.requiresReview).toBe(true);
    });

    it('applies minor changes directly', () => {
      const result = classifyLoadAmendment({
        status: 'accepted',
        before: base,
        after: { ...base, notes: 'Contacto alterno: 81 1234 5678' },
      });
      expect(result.classification).toBe('minor');
      expect(result.outcome).toBe('apply');
      expect(result.requiresReview).toBe(false);
    });

    it('treats a mixed change as major', () => {
      const result = classifyLoadAmendment({
        status: 'accepted',
        before: base,
        after: { ...base, notes: 'Otra nota', weightKg: 9000 },
      });
      expect(result.classification).toBe('major');
      expect(result.outcome).toBe('review');
      expect(result.changes).toHaveLength(2);
    });
  });

  describe('with an assigned trip', () => {
    it('requires authorization and notifies the parties for major changes', () => {
      const result = classifyLoadAmendment({
        status: 'assigned',
        before: base,
        after: { ...base, destination: 'León, GTO' },
      });
      expect(result.classification).toBe('major');
      expect(result.outcome).toBe('authorize');
      expect(result.requiresAuthorization).toBe(true);
      expect(result.notifyParties).toBe(true);
    });

    it('does not require authorization for minor changes', () => {
      const result = classifyLoadAmendment({
        status: 'assigned',
        before: base,
        after: { ...base, notes: 'Nueva referencia' },
      });
      expect(result.classification).toBe('minor');
      expect(result.outcome).toBe('apply');
      expect(result.requiresAuthorization).toBe(false);
    });
  });

  describe('non-editable states', () => {
    it.each(['completed', 'cancelled'] as const)('blocks any change when %s', (status) => {
      const result = classifyLoadAmendment({
        status,
        before: base,
        after: { ...base, notes: 'Tarde' },
      });
      expect(result.outcome).toBe('blocked');
    });

    it('does not block when there are no changes', () => {
      const result = classifyLoadAmendment({
        status: 'completed',
        before: base,
        after: { ...base },
      });
      expect(result.classification).toBe('none');
      expect(result.outcome).toBe('apply');
    });
  });
});