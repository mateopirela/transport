import { describe, expect, it } from 'vitest';

import {
  CLIENT_LOAD_EXTRA_STATES,
  CLIENT_LOAD_LIST_STATES,
  CLIENT_LOAD_STATES,
  clientLoadState,
  clientLoadStateTone,
  clientTripState,
  type ClientLoadState,
} from './client-load-state';
import { clientLoadStateLabels, loadStatusLabels } from './copy';
import {
  BROKERED_QUOTE_STATUSES,
  LOAD_STATUSES,
  TRIP_STATUSES,
  type BrokeredQuoteStatus,
  type LoadStatus,
  type TripStatus,
} from './enums';

const state = (
  status: LoadStatus,
  quoteStatus: BrokeredQuoteStatus | null = null,
  tripStatus: TripStatus | null = null,
) => clientLoadState({ status, quoteStatus, tripStatus });

describe('the words of the client (N-D5)', () => {
  it('are these eight, in this order', () => {
    expect(CLIENT_LOAD_STATES.map((value) => clientLoadStateLabels[value])).toEqual([
      'Borrador',
      'Enviada a Logística',
      'Esperando aprobación de cotización',
      'Buscando transportista',
      'Transportista asignado',
      'En viaje',
      'Entregada',
      'Cancelada',
    ]);
  });

  it('keep the name of what fits none of them', () => {
    expect(CLIENT_LOAD_EXTRA_STATES.map((value) => clientLoadStateLabels[value])).toEqual([
      'Precio rechazado',
      loadStatusLabels.expired,
    ]);
  });

  it('never say "Contratada" or "Publicada"', () => {
    const labels = Object.values(clientLoadStateLabels);
    expect(labels).not.toContain(loadStatusLabels.contracted);
    expect(labels).not.toContain(loadStatusLabels.published);
    expect(new Set(labels).size).toBe(labels.length);
  });
});

describe('clientLoadState', () => {
  it('follows a load sent to Logística from the draft to the delivery', () => {
    const steps: [ClientLoadState, ReturnType<typeof state>][] = [
      ['draft', state('draft')],
      ['requested', state('draft', 'requested')],
      ['quoted', state('draft', 'quoted')],
      ['searching', state('published', 'approved')],
      ['searching', state('negotiating', 'approved')],
      ['assigned', state('contracted', 'approved', 'pending_assignment')],
      ['assigned', state('contracted', 'approved', 'assigned')],
      ['in_transit', state('in_progress', 'approved', 'en_route_to_pickup')],
      ['in_transit', state('in_progress', 'approved', 'unloading')],
      // The load stays in progress until the client confirms the delivery.
      ['delivered', state('in_progress', 'approved', 'delivered')],
      ['delivered', state('completed', 'approved', 'closed')],
    ];
    for (const [expected, actual] of steps) expect(actual).toBe(expected);
  });

  it('is cancelled whatever its quote or its trip said', () => {
    for (const quote of [null, ...BROKERED_QUOTE_STATUSES]) {
      expect(state('cancelled', quote)).toBe('cancelled');
      expect(state('cancelled', quote, 'cancelled')).toBe('cancelled');
    }
  });

  it('keeps apart a rejected price and an expired load', () => {
    expect(state('draft', 'rejected')).toBe('rejected');
    expect(state('expired', 'approved')).toBe('expired');
    expect(state('expired')).toBe('expired');
  });

  it('reads a load published directly before N4 with the same words', () => {
    expect(state('published')).toBe('searching');
    expect(state('negotiating')).toBe('searching');
    expect(state('contracted', null, 'assigned')).toBe('assigned');
  });

  it('has a state, a name and a tone for every combination', () => {
    const seen = new Set<ClientLoadState>();
    for (const status of LOAD_STATUSES) {
      for (const quote of [null, ...BROKERED_QUOTE_STATUSES]) {
        for (const trip of [null, ...TRIP_STATUSES]) {
          const value = state(status, quote, trip);
          seen.add(value);
          expect(CLIENT_LOAD_LIST_STATES, `${status}/${quote}/${trip}`).toContain(value);
          expect(clientLoadStateLabels[value]).toBeTruthy();
          expect(clientLoadStateTone(value)).toBeTruthy();
        }
      }
    }
    expect([...seen].sort()).toEqual([...CLIENT_LOAD_LIST_STATES].sort());
  });
});

describe('clientTripState', () => {
  it('names every status of a trip', () => {
    const states = TRIP_STATUSES.map((status) => [status, clientTripState(status)]);
    expect(Object.fromEntries(states)).toEqual({
      pending_assignment: 'assigned',
      assigned: 'assigned',
      en_route_to_pickup: 'in_transit',
      at_pickup: 'in_transit',
      loading: 'in_transit',
      in_transit: 'in_transit',
      at_delivery: 'in_transit',
      unloading: 'in_transit',
      delivered: 'delivered',
      closed: 'delivered',
      cancelled: 'cancelled',
    });
  });
});

describe('clientLoadStateTone', () => {
  it('asks the client to act only on a price to accept', () => {
    const attention = CLIENT_LOAD_LIST_STATES.filter(
      (value) => clientLoadStateTone(value) === 'attention',
    );
    expect(attention).toEqual(['quoted']);
  });
});
