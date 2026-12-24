import { describe, expect, it } from 'vitest';
import {
  ASSISTANT_INTENTS,
  INCIDENT_TYPES,
  WRITE_TOOLS,
  buildDocumentChecklist,
  buildTripContext,
  computeEta,
  formatRemainingTime,
  isWriteTool,
  requiresConfirmation,
  validateToolArgs,
} from './operator-assistant';

describe('assistant intents', () => {
  it('defines the six supported intents', () => {
    expect([...ASSISTANT_INTENTS].sort()).toEqual(
      ['coordinator', 'documents', 'incidents', 'instructions', 'route', 'trip'].sort(),
    );
  });
});

describe('validateToolArgs', () => {
  it('accepts a delay notice within range', () => {
    const result = validateToolArgs('notify_delay', { delay_minutes: 30 });
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.args).toMatchObject({ delay_minutes: 30 });
    }
  });

  it('accepts the boundaries 1 and 600', () => {
    expect(validateToolArgs('notify_delay', { delay_minutes: 1 }).ok).toBe(true);
    expect(validateToolArgs('notify_delay', { delay_minutes: 600 }).ok).toBe(true);
  });

  it('rejects delays out of range', () => {
    expect(validateToolArgs('notify_delay', { delay_minutes: 0 }).ok).toBe(false);
    expect(validateToolArgs('notify_delay', { delay_minutes: -5 }).ok).toBe(false);
    expect(validateToolArgs('notify_delay', { delay_minutes: 601 }).ok).toBe(false);
  });

  it('rejects non-integer or non-numeric delays', () => {
    expect(validateToolArgs('notify_delay', { delay_minutes: 12.5 }).ok).toBe(false);
    expect(validateToolArgs('notify_delay', { delay_minutes: '30' }).ok).toBe(false);
    expect(validateToolArgs('notify_delay', { delay_minutes: Number.NaN }).ok).toBe(false);
    expect(validateToolArgs('notify_delay', {}).ok).toBe(false);
  });

  it('accepts every known incident type', () => {
    for (const type of INCIDENT_TYPES) {
      const result = validateToolArgs('report_incident', {
        type,
        description: 'Llanta ponchada en la autopista',
      });
      expect(result.ok).toBe(true);
    }
  });

  it('rejects an unknown incident type', () => {
    expect(
      validateToolArgs('report_incident', { type: 'alien_abduction', description: 'x' }).ok,
    ).toBe(false);
  });

  it('rejects an incident without a type', () => {
    expect(validateToolArgs('report_incident', { description: 'algo' }).ok).toBe(false);
  });

  it('rejects unknown tools', () => {
    expect(validateToolArgs('drop_database', {}).ok).toBe(false);
  });

  it('rejects non-object arguments', () => {
    expect(validateToolArgs('notify_delay', null).ok).toBe(false);
    expect(validateToolArgs('notify_delay', 'treinta').ok).toBe(false);
    expect(validateToolArgs('report_incident', undefined).ok).toBe(false);
  });

  it('accepts read tools with empty arguments', () => {
    expect(validateToolArgs('get_trip', {}).ok).toBe(true);
    expect(validateToolArgs('get_route_eta', {}).ok).toBe(true);
    expect(validateToolArgs('get_documents_checklist', {}).ok).toBe(true);
    expect(validateToolArgs('get_destination_contact', {}).ok).toBe(true);
  });
});

describe('write tools and confirmation', () => {
  it('marks notify_delay and report_incident as write tools', () => {
    expect(isWriteTool('notify_delay')).toBe(true);
    expect(isWriteTool('report_incident')).toBe(true);
    expect([...WRITE_TOOLS].sort()).toEqual(['notify_delay', 'report_incident']);
  });

  it('does not treat read tools as write tools', () => {
    expect(isWriteTool('get_trip')).toBe(false);
    expect(isWriteTool('get_route_eta')).toBe(false);
    expect(isWriteTool('get_documents_checklist')).toBe(false);
    expect(isWriteTool('get_destination_contact')).toBe(false);
  });

  it('requires confirmation for every write tool and for none of the read tools', () => {
    for (const tool of WRITE_TOOLS) {
      expect(requiresConfirmation(tool)).toBe(true);
    }
    expect(requiresConfirmation('get_trip')).toBe(false);
  });

  it('requires confirmation for unknown tools (fail closed)', () => {
    expect(requiresConfirmation('something_new')).toBe(true);
  });
});

describe('computeEta', () => {
  const now = new Date('2030-01-01T10:00:00.000Z');

  it('computes the arrival from remaining distance and speed', () => {
    const eta = computeEta({ remainingKm: 120, avgSpeedKmh: 60, now });
    expect(eta).not.toBeNull();
    expect(eta?.toISOString()).toBe('2030-01-01T12:00:00.000Z');
  });

  it('returns now when there is no distance left', () => {
    const eta = computeEta({ remainingKm: 0, avgSpeedKmh: 60, now });
    expect(eta?.toISOString()).toBe(now.toISOString());
  });

  it('returns null for invalid inputs', () => {
    expect(computeEta({ remainingKm: -1, avgSpeedKmh: 60, now })).toBeNull();
    expect(computeEta({ remainingKm: 50, avgSpeedKmh: 0, now })).toBeNull();
    expect(computeEta({ remainingKm: Number.NaN, avgSpeedKmh: 60, now })).toBeNull();
    expect(computeEta({ remainingKm: 50, avgSpeedKmh: -10, now })).toBeNull();
  });

  it('does not mutate the provided date', () => {
    const copy = now.getTime();
    computeEta({ remainingKm: 120, avgSpeedKmh: 60, now });
    expect(now.getTime()).toBe(copy);
  });
});

describe('formatRemainingTime', () => {
  it('formats minutes under one hour', () => {
    expect(formatRemainingTime(45)).toBe('45 min');
    expect(formatRemainingTime(1)).toBe('1 min');
  });

  it('formats whole hours', () => {
    expect(formatRemainingTime(60)).toBe('1 h');
    expect(formatRemainingTime(180)).toBe('3 h');
  });

  it('formats hours and minutes', () => {
    expect(formatRemainingTime(125)).toBe('2 h 5 min');
    expect(formatRemainingTime(61)).toBe('1 h 1 min');
  });

  it('rounds fractional minutes', () => {
    expect(formatRemainingTime(44.6)).toBe('45 min');
  });

  it('handles zero, negative and invalid values without throwing', () => {
    expect(formatRemainingTime(0)).toBe('0 min');
    expect(formatRemainingTime(-10)).toBe('0 min');
    expect(formatRemainingTime(Number.NaN)).toBe('0 min');
  });
});

describe('buildDocumentChecklist', () => {
  it('requires the carta porte while the trip is in transit', () => {
    const checklist = buildDocumentChecklist({ status: 'in_transit', documents: [] });
    const cartaPorte = checklist.items.find((item) => item.type === 'carta_porte');
    expect(cartaPorte).toMatchObject({ required: true, present: false });
    expect(checklist.complete).toBe(false);
    expect(checklist.missing).toContain('carta_porte');
  });

  it('marks documents already uploaded as present', () => {
    const checklist = buildDocumentChecklist({
      status: 'in_transit',
      documents: [{ type: 'carta_porte' }],
    });
    const cartaPorte = checklist.items.find((item) => item.type === 'carta_porte');
    expect(cartaPorte?.present).toBe(true);
    expect(checklist.missing).not.toContain('carta_porte');
    expect(checklist.complete).toBe(true);
  });

  it('requires the proof of delivery once the trip is delivered', () => {
    const checklist = buildDocumentChecklist({
      status: 'delivered',
      documents: [{ type: 'carta_porte' }],
    });
    expect(checklist.missing).toContain('pod');
    expect(checklist.complete).toBe(false);
  });

  it('is complete when every required document exists', () => {
    const checklist = buildDocumentChecklist({
      status: 'delivered',
      documents: [{ type: 'carta_porte' }, { type: 'pod' }],
    });
    expect(checklist.missing).toEqual([]);
    expect(checklist.complete).toBe(true);
  });

  it('does not require delivery documents before the trip starts', () => {
    const checklist = buildDocumentChecklist({ status: 'assigned', documents: [] });
    expect(checklist.items.some((item) => item.type === 'pod' && item.required)).toBe(false);
  });

  it('ignores unrelated document types when computing missing', () => {
    const checklist = buildDocumentChecklist({
      status: 'in_transit',
      documents: [{ type: 'other_doc' }],
    });
    expect(checklist.missing).toContain('carta_porte');
  });
});

describe('buildTripContext', () => {
  const trip = {
    id: 'trip-1',
    status: 'in_transit',
    origin: 'Monterrey, NL',
    destination: 'Guadalajara, JAL',
    pickupAt: '2030-01-01T06:00:00.000Z',
    etaAt: '2030-01-01T18:00:00.000Z',
    cargoDescription: 'Autopartes',
    operatorName: 'Juan Pérez López',
    operatorPhone: '+528112345678',
    operatorEmail: 'juan@example.com',
    plate: 'ABC-123-D',
    shipperName: 'Cliente Secreto SA de CV',
    rfc: 'XAXX010101000',
    price: 25000,
    siteContactName: 'Maria Gómez',
    siteContactPhone: '+523312345678',
    instructions: 'Entrar por la puerta 3',
  };

  it('includes the operational fields the model needs', () => {
    const context = buildTripContext(trip);
    const serialized = JSON.stringify(context);
    expect(serialized).toContain('trip-1');
    expect(serialized).toContain('in_transit');
    expect(serialized).toContain('Monterrey, NL');
    expect(serialized).toContain('Guadalajara, JAL');
  });

  it('does not leak personal or commercial data', () => {
    const serialized = JSON.stringify(buildTripContext(trip));
    expect(serialized).not.toContain('Juan Pérez');
    expect(serialized).not.toContain('+528112345678');
    expect(serialized).not.toContain('juan@example.com');
    expect(serialized).not.toContain('ABC-123-D');
    expect(serialized).not.toContain('Cliente Secreto');
    expect(serialized).not.toContain('XAXX010101000');
    expect(serialized).not.toContain('25000');
    expect(serialized).not.toContain('+523312345678');
  });

  it('does not mutate the input trip', () => {
    const snapshot = JSON.stringify(trip);
    buildTripContext(trip);
    expect(JSON.stringify(trip)).toBe(snapshot);
  });

  it('tolerates missing optional fields', () => {
    const context = buildTripContext({
      id: 'trip-2',
      status: 'assigned',
      origin: 'A',
      destination: 'B',
    });
    expect(JSON.stringify(context)).toContain('trip-2');
  });
});