import { describe, expect, it } from 'vitest';
import {
  CLIENT_ACTIVITY_LABELS,
  CLIENT_ACTIVITY_TYPES,
  formatClientActivityEvent,
  type ClientActivityEvent,
  type ClientActivityType,
} from './client-activity';

function makeEvent(
  type: ClientActivityType,
  overrides: Partial<ClientActivityEvent> = {},
): ClientActivityEvent {
  return {
    type,
    actorName: 'Ana López',
    occurredAt: '2027-01-15T16:30:00.000Z',
    details: {},
    ...overrides,
  };
}

describe('CLIENT_ACTIVITY_LABELS', () => {
  it('has a non-empty Spanish label for every activity type', () => {
    for (const type of CLIENT_ACTIVITY_TYPES) {
      expect(CLIENT_ACTIVITY_LABELS[type]).toBeTruthy();
      expect(CLIENT_ACTIVITY_LABELS[type].length).toBeGreaterThan(2);
    }
  });

  it('has no labels for unknown types', () => {
    expect(Object.keys(CLIENT_ACTIVITY_LABELS).sort()).toEqual([...CLIENT_ACTIVITY_TYPES].sort());
  });

  it('covers the main client events', () => {
    expect(CLIENT_ACTIVITY_TYPES).toContain('load_published');
    expect(CLIENT_ACTIVITY_TYPES).toContain('quote_accepted');
    expect(CLIENT_ACTIVITY_TYPES).toContain('load_amended');
    expect(CLIENT_ACTIVITY_TYPES).toContain('permissions_changed');
    expect(CLIENT_ACTIVITY_TYPES).toContain('employee_invited');
    expect(CLIENT_ACTIVITY_TYPES).toContain('employee_deactivated');
    expect(CLIENT_ACTIVITY_TYPES).toContain('control_transferred');
  });
});

describe('formatClientActivityEvent', () => {
  it('uses the label for the type', () => {
    const result = formatClientActivityEvent(makeEvent('load_published'));
    expect(result.label).toBe(CLIENT_ACTIVITY_LABELS.load_published);
  });

  it('mentions the actor in the summary', () => {
    const result = formatClientActivityEvent(makeEvent('quote_accepted'));
    expect(result.summary).toContain('Ana López');
  });

  it('includes the load reference when provided', () => {
    const result = formatClientActivityEvent(
      makeEvent('load_published', { details: { load_ref: 'CG-1042' } }),
    );
    expect(result.summary).toContain('CG-1042');
  });

  it('includes the target employee for invitations and deactivations', () => {
    const invited = formatClientActivityEvent(
      makeEvent('employee_invited', { details: { email: 'empleado@empresa.mx' } }),
    );
    expect(invited.summary).toContain('empleado@empresa.mx');

    const deactivated = formatClientActivityEvent(
      makeEvent('employee_deactivated', { details: { member_name: 'Luis Pérez' } }),
    );
    expect(deactivated.summary).toContain('Luis Pérez');
  });

  it('lists the changed fields for load amendments', () => {
    const result = formatClientActivityEvent(
      makeEvent('load_amended', { details: { changed_fields: ['weight_kg', 'destination'] } }),
    );
    expect(result.summary).toContain('weight_kg');
    expect(result.summary).toContain('destination');
  });

  it('falls back to a generic actor when the actor is missing', () => {
    const result = formatClientActivityEvent(makeEvent('permissions_changed', { actorName: null }));
    expect(result.summary).not.toContain('null');
    expect(result.summary).not.toContain('undefined');
    expect(result.summary.length).toBeGreaterThan(0);
  });

  it('does not throw with missing details', () => {
    for (const type of CLIENT_ACTIVITY_TYPES) {
      const event = makeEvent(type);
      delete (event as { details?: unknown }).details;
      const result = formatClientActivityEvent(event);
      expect(result.label).toBeTruthy();
      expect(result.summary).not.toContain('undefined');
    }
  });

  it('formats every type without leaking placeholders', () => {
    for (const type of CLIENT_ACTIVITY_TYPES) {
      const result = formatClientActivityEvent(makeEvent(type));
      expect(result.summary).not.toContain('{');
      expect(result.summary).not.toContain('undefined');
    }
  });
});