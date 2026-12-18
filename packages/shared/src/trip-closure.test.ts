import { describe, expect, it } from 'vitest';

import { evaluateTripClosure, type TripClosureInput } from './trip-closure';

function completeInput(overrides: Partial<TripClosureInput> = {}): TripClosureInput {
  return {
    status: 'delivered',
    requiredEvidence: ['pickup_photo', 'delivery_photo', 'signature'],
    providedEvidence: ['pickup_photo', 'delivery_photo', 'signature'],
    requiredDocuments: ['insurance', 'service_order', 'carta_porte'],
    approvedDocuments: ['insurance', 'service_order', 'carta_porte'],
    finalCostsRegistered: true,
    ...overrides,
  };
}

describe('evaluateTripClosure', () => {
  it('allows closing when everything is complete', () => {
    const result = evaluateTripClosure(completeInput());
    expect(result.canClose).toBe(true);
    expect(result.missing).toEqual([]);
  });

  it('reports a trip that is not delivered', () => {
    const result = evaluateTripClosure(completeInput({ status: 'in_transit' }));
    expect(result.canClose).toBe(false);
    expect(result.missing.map((m) => m.code)).toContain('trip_not_delivered');
  });

  it('reports each missing evidence item', () => {
    const result = evaluateTripClosure(
      completeInput({ providedEvidence: ['pickup_photo'] }),
    );
    expect(result.canClose).toBe(false);
    const evidence = result.missing.filter((m) => m.code === 'evidence_missing');
    expect(evidence.map((m) => m.item)).toEqual(['delivery_photo', 'signature']);
  });

  it('reports documents that are required but not approved', () => {
    const result = evaluateTripClosure(
      completeInput({ approvedDocuments: ['insurance'] }),
    );
    expect(result.canClose).toBe(false);
    const docs = result.missing.filter((m) => m.code === 'document_missing');
    expect(docs.map((m) => m.item)).toEqual(['service_order', 'carta_porte']);
  });

  it('does not require documents that are not required', () => {
    const result = evaluateTripClosure(
      completeInput({
        requiredDocuments: ['insurance'],
        approvedDocuments: ['insurance'],
      }),
    );
    expect(result.canClose).toBe(true);
  });

  it('reports missing final costs', () => {
    const result = evaluateTripClosure(completeInput({ finalCostsRegistered: false }));
    expect(result.canClose).toBe(false);
    expect(result.missing.map((m) => m.code)).toContain('final_costs_missing');
  });

  it('accumulates every missing item at once', () => {
    const result = evaluateTripClosure(
      completeInput({
        status: 'cancelled',
        providedEvidence: [],
        approvedDocuments: [],
        finalCostsRegistered: false,
      }),
    );
    const codes = new Set(result.missing.map((m) => m.code));
    expect(result.canClose).toBe(false);
    expect(codes).toEqual(
      new Set([
        'trip_not_delivered',
        'evidence_missing',
        'document_missing',
        'final_costs_missing',
      ]),
    );
  });

  it('ignores extra evidence and documents beyond the required ones', () => {
    const result = evaluateTripClosure(
      completeInput({
        providedEvidence: ['pickup_photo', 'delivery_photo', 'signature', 'extra'],
        approvedDocuments: ['insurance', 'service_order', 'carta_porte', 'other'],
      }),
    );
    expect(result.canClose).toBe(true);
    expect(result.missing).toEqual([]);
  });

  it('allows closing when nothing is required beyond delivery and costs', () => {
    const result = evaluateTripClosure(
      completeInput({
        requiredEvidence: [],
        providedEvidence: [],
        requiredDocuments: [],
        approvedDocuments: [],
      }),
    );
    expect(result.canClose).toBe(true);
  });
});