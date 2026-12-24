import { chatMessageRoutes, NOTIFICATION_TYPES } from '@transport/shared';
import { describe, expect, it } from 'vitest';

import { chatAttachmentHref } from '../routing';
import { notificationHref } from './links';

const LOAD = '00000000-0000-4000-8000-000000000001';
const NEGOTIATION = '00000000-0000-4000-8000-000000000002';

describe('notificationHref', () => {
  it('opens the negotiation of an offer', () => {
    for (const type of ['offer_received', 'counter_offer_received', 'offer_accepted'] as const) {
      expect(notificationHref(type, { loadId: LOAD, negotiationId: NEGOTIATION })).toBe(
        `/cliente/cargas/${LOAD}/negociaciones/${NEGOTIATION}`,
      );
    }
    expect(notificationHref('offer_received', { loadId: LOAD })).toBe(`/cliente/cargas/${LOAD}`);
  });

  it('opens the trip, or its load when the trip id is missing', () => {
    expect(notificationHref('trip_status_changed', { loadId: LOAD, tripId: NEGOTIATION })).toBe(
      `/cliente/viajes/${NEGOTIATION}`,
    );
    expect(notificationHref('trip_assigned', { loadId: LOAD, tripId: 'x' })).toBe(
      `/cliente/cargas/${LOAD}`,
    );
  });

  it('opens the brokered load of a quote and the trip Transport contracted (I6)', () => {
    expect(notificationHref('brokered_load_quoted', { loadId: LOAD, amountCents: 1 })).toBe(
      `/cliente/cargas/${LOAD}`,
    );
    expect(
      notificationHref('brokered_load_contracted', { loadId: LOAD, tripId: NEGOTIATION }),
    ).toBe(`/cliente/viajes/${NEGOTIATION}`);
    expect(notificationHref('brokered_load_requested', { loadId: LOAD })).toBeNull();
    expect(notificationHref('brokered_quote_approved', { loadId: LOAD })).toBeNull();
    expect(notificationHref('brokered_quote_rejected', { loadId: LOAD })).toBeNull();
    expect(notificationHref('brokered_load_changed', { loadId: LOAD })).toBeNull();
    expect(notificationHref('load_changed', { loadId: LOAD })).toBeNull();
    for (const type of [
      'brokered_load_requested',
      'brokered_quote_approved',
      'brokered_quote_rejected',
      'brokered_load_changed',
      'brokered_load_quoted',
      'brokered_load_contracted',
    ] as const) {
      expect(
        notificationHref(type, { loadId: LOAD, tripId: NEGOTIATION }, 'transportista'),
      ).toBeNull();
    }
  });

  it('ignores malformed ids and types without a screen', () => {
    expect(
      notificationHref('offer_received', { loadId: '../admin', negotiationId: 'x' }),
    ).toBeNull();
    expect(notificationHref('trip_assigned', null)).toBeNull();
    expect(notificationHref('trip_unassigned', { loadId: LOAD })).toBeNull();
  });

  it('opens the internal chat tab of the trip for the carrier staff only (H1)', () => {
    const data = { tripId: NEGOTIATION, conversationId: LOAD, loadId: LOAD };
    expect(notificationHref('internal_message', data, 'transportista')).toBe(
      `/transportista/viajes/${NEGOTIATION}?chat=interno`,
    );
    expect(notificationHref('internal_message', { tripId: 'x' }, 'transportista')).toBeNull();
    expect(notificationHref('internal_message', data)).toBeNull();
  });

  it('opens the chat with the other party: the trip or the negotiation', () => {
    const trip = { kind: 'trip', tripId: NEGOTIATION, conversationId: LOAD, loadId: LOAD };
    const negotiation = {
      kind: 'negotiation',
      negotiationId: NEGOTIATION,
      conversationId: LOAD,
      loadId: LOAD,
    };
    expect(notificationHref('chat_message', trip)).toBe(`/cliente/viajes/${NEGOTIATION}`);
    expect(notificationHref('chat_message', trip, 'transportista')).toBe(
      `/transportista/viajes/${NEGOTIATION}?chat=cliente`,
    );
    expect(notificationHref('chat_message', negotiation)).toBe(
      `/cliente/cargas/${LOAD}/negociaciones/${NEGOTIATION}`,
    );
    expect(notificationHref('chat_message', negotiation, 'transportista')).toBe(
      `/transportista/negociaciones/${NEGOTIATION}`,
    );
    // The same routes as the shared helper.
    expect(chatMessageRoutes(trip)).toMatchObject({
      shipperWeb: notificationHref('chat_message', trip),
      carrierWeb: notificationHref('chat_message', trip, 'transportista'),
    });
    expect(chatMessageRoutes(negotiation)).toMatchObject({
      shipperWeb: notificationHref('chat_message', negotiation),
      carrierWeb: notificationHref('chat_message', negotiation, 'transportista'),
    });
    expect(notificationHref('chat_message', { kind: 'trip', tripId: '../x' })).toBeNull();
    expect(
      notificationHref('chat_message', { negotiationId: NEGOTIATION }, 'transportista'),
    ).toBeNull();
  });

  it('sends the carrier staff to their negotiation or load (G10a)', () => {
    const data = { loadId: LOAD, negotiationId: NEGOTIATION };
    for (const type of [
      'offer_received',
      'counter_offer_received',
      'offer_accepted',
      'load_changed',
    ] as const) {
      expect(notificationHref(type, data, 'transportista')).toBe(
        `/transportista/negociaciones/${NEGOTIATION}`,
      );
      expect(notificationHref(type, { loadId: LOAD }, 'transportista')).toBe(
        `/transportista/cargas/${LOAD}`,
      );
    }
    expect(notificationHref('load_match', { loadId: LOAD }, 'transportista')).toBe(
      `/transportista/cargas/${LOAD}`,
    );
  });

  it('sends the return loads to "Para el regreso" of the trip, only for the carrier (I7)', () => {
    const data = { tripId: NEGOTIATION, vehicleId: LOAD, city: 'Guadalajara', loadCount: 3 };
    expect(notificationHref('backhaul_suggestions', data, 'transportista')).toBe(
      `/transportista/viajes/${NEGOTIATION}#regreso`,
    );
    expect(
      notificationHref('backhaul_suggestions', { tripId: '../x' }, 'transportista'),
    ).toBeNull();
    expect(notificationHref('backhaul_suggestions', data)).toBeNull();
  });

  it('sends the carrier staff to their trips and fleet documents (G10b)', () => {
    for (const type of ['trip_assigned', 'trip_status_changed', 'trip_unassigned'] as const) {
      expect(notificationHref(type, { loadId: LOAD, tripId: NEGOTIATION }, 'transportista')).toBe(
        `/transportista/viajes/${NEGOTIATION}`,
      );
      expect(notificationHref(type, { loadId: LOAD, tripId: 'x' }, 'transportista')).toBe(
        `/transportista/cargas/${LOAD}`,
      );
    }
    for (const type of ['document_approved', 'document_rejected', 'document_expiring'] as const) {
      expect(notificationHref(type, { ownerType: 'vehicle', ownerId: LOAD }, 'transportista')).toBe(
        `/transportista/flota/unidades/${LOAD}`,
      );
      expect(
        notificationHref(type, { ownerType: 'operator', ownerId: LOAD }, 'transportista'),
      ).toBe(`/transportista/flota/operadores/${LOAD}`);
      // Company documents have no carrier screen until G4; malformed ids are dropped.
      expect(
        notificationHref(type, { ownerType: 'company', ownerId: LOAD }, 'transportista'),
      ).toBeNull();
      expect(
        notificationHref(type, { ownerType: 'vehicle', ownerId: '../x' }, 'transportista'),
      ).toBeNull();
    }
    expect(notificationHref('trip_location_stale', { tripId: LOAD }, 'transportista')).toBeNull();
  });

  it('opens the trip of an incident for its client (N6)', () => {
    const data = { tripId: '5eed0008-0000-4000-8000-000000000001', kind: 'delay' };
    expect(notificationHref('incident_reported', data)).toBe(`/cliente/viajes/${data.tripId}`);
  });

  it('sends the shipper to its company documents (I1)', () => {
    for (const type of ['document_approved', 'document_rejected', 'document_expiring'] as const) {
      expect(notificationHref(type, { ownerType: 'company', ownerId: LOAD })).toBe(
        '/cliente/empresa',
      );
    }
  });

  it('opens the trip of a missing cargo insurance, on both sides (I1)', () => {
    expect(notificationHref('cargo_insurance_missing', { tripId: NEGOTIATION })).toBe(
      `/cliente/viajes/${NEGOTIATION}`,
    );
    expect(
      notificationHref('cargo_insurance_missing', { tripId: NEGOTIATION }, 'transportista'),
    ).toBe(`/transportista/viajes/${NEGOTIATION}`);
    expect(notificationHref('cargo_insurance_missing', { tripId: '../x' })).toBeNull();
  });

  it('opens the trip of the shared documents and trip documents (G6)', () => {
    for (const type of ['documents_shared', 'trip_document_added'] as const) {
      expect(notificationHref(type, { loadId: LOAD, tripId: NEGOTIATION })).toBe(
        `/cliente/viajes/${NEGOTIATION}`,
      );
      expect(notificationHref(type, { tripId: '../x' })).toBeNull();
    }
    expect(notificationHref('provider_status_changed', { tripId: LOAD })).toBeNull();
    expect(notificationHref('trip_document_added', { tripId: NEGOTIATION }, 'transportista')).toBe(
      `/transportista/viajes/${NEGOTIATION}`,
    );
    expect(
      notificationHref(
        'provider_status_changed',
        { tripId: LOAD, negotiationId: NEGOTIATION },
        'transportista',
      ),
    ).toBe(`/transportista/viajes/${LOAD}`);
    expect(
      notificationHref('provider_status_changed', { negotiationId: NEGOTIATION }, 'transportista'),
    ).toBe(`/transportista/negociaciones/${NEGOTIATION}`);
    expect(notificationHref('provider_status_changed', {}, 'transportista')).toBeNull();
    expect(notificationHref('documents_shared', { tripId: LOAD }, 'transportista')).toBeNull();
  });

  it('sends the carrier staff to the unit to release, and nobody else (G5)', () => {
    for (const type of ['vehicle_release_pending', 'vehicle_released'] as const) {
      const data = { taskId: NEGOTIATION, tripId: NEGOTIATION, vehicleId: LOAD };
      expect(notificationHref(type, data, 'transportista')).toBe(
        `/transportista/flota/unidades/${LOAD}`,
      );
      expect(notificationHref(type, { vehicleId: 'x' }, 'transportista')).toBeNull();
      expect(notificationHref(type, data)).toBeNull();
    }
  });

  it('opens Cartera for the shipper and Cobranza for the carrier staff (I3)', () => {
    const data = { ledgerId: LOAD, tripId: NEGOTIATION };
    expect(notificationHref('freight_payment_received', data)).toBe('/cliente/cartera');
    expect(notificationHref('freight_overdue', data)).toBe('/cliente/cartera');
    // O1: a payment recorded by mistake opens the same place.
    expect(notificationHref('freight_payment_reversed', data)).toBe('/cliente/cartera');
    expect(notificationHref('freight_payment_reversed', data, 'transportista')).toBe(
      '/transportista/cobranza',
    );
    expect(notificationHref('freight_on_hold', data)).toBeNull();
    expect(notificationHref('freight_payment_received', data, 'transportista')).toBe(
      '/transportista/cobranza',
    );
    expect(notificationHref('freight_on_hold', data, 'transportista')).toBe(
      '/transportista/cobranza',
    );
    expect(notificationHref('freight_overdue', data, 'transportista')).toBeNull();
    // I4: the quick pay decision, in Cobranza; never for the shipper.
    expect(notificationHref('quick_pay_approved', data, 'transportista')).toBe(
      '/transportista/cobranza',
    );
    expect(notificationHref('quick_pay_rejected', data, 'transportista')).toBe(
      '/transportista/cobranza',
    );
    expect(notificationHref('quick_pay_requested', data, 'transportista')).toBeNull();
    expect(notificationHref('quick_pay_approved', data)).toBeNull();
    expect(notificationHref('quick_pay_rejected', data)).toBeNull();
  });

  it('opens the panel for an approval and "Completa tu cuenta" for a rejection (S1, D51)', () => {
    const data = { companyId: LOAD, companyName: 'Fletes', reason: 'x' };
    expect(notificationHref('company_approved', data)).toBe('/cliente');
    expect(notificationHref('company_approved', data, 'transportista')).toBe('/transportista');
    expect(notificationHref('company_rejected', data)).toBe('/cuenta-en-revision');
    expect(notificationHref('company_rejected', data, 'transportista')).toBe('/cuenta-en-revision');
    // The data is not used for the link: nothing in it can change where it goes.
    expect(notificationHref('company_rejected', { companyId: '../admin' })).toBe(
      '/cuenta-en-revision',
    );
  });

  it('handles every notification type in both areas', () => {
    for (const type of NOTIFICATION_TYPES) {
      expect(() => notificationHref(type, {})).not.toThrow();
      expect(() => notificationHref(type, {}, 'transportista')).not.toThrow();
    }
  });
});

describe('chatAttachmentHref', () => {
  it('keeps the path in the query string', () => {
    expect(chatAttachmentHref(`${LOAD}/${NEGOTIATION}.png`)).toBe(
      `/cliente/adjuntos?ruta=${LOAD}%2F${NEGOTIATION}.png`,
    );
  });
});

describe('the notices of Logística (W3, D39-E1)', () => {
  const load = '5eed0005-0000-4000-8000-000000000026';

  it('open the load they are about, in its area', () => {
    for (const type of [
      'brokered_load_requested',
      'brokered_quote_approved',
      'brokered_quote_rejected',
      'brokered_load_changed',
      'margin_approval_requested',
      'margin_approval_decided',
      'offer_received',
      'counter_offer_received',
      'offer_accepted',
    ] as const) {
      expect(notificationHref(type, { loadId: load }, 'logistica')).toBe(
        `/logistica/cargas/${load}`,
      );
      expect(notificationHref(type, { loadId: 'x' }, 'logistica')).toBeNull();
    }
  });

  it('send a company in review to the queue of the Directorio (L9)', () => {
    expect(notificationHref('verification_pending', { companyId: load }, 'logistica')).toBe(
      '/logistica/directorio/verificacion',
    );
    // Not a screen of the client or of the carrier.
    expect(notificationHref('verification_pending', { companyId: load })).toBeNull();
    expect(
      notificationHref('verification_pending', { companyId: load }, 'transportista'),
    ).toBeNull();
  });
});

describe('the correction a reviewer asks for (L9)', () => {
  it('opens the documents of the company, as a rejection does', () => {
    expect(notificationHref('correction_requested', { ownerType: 'company', ownerId: LOAD })).toBe(
      '/cliente/empresa',
    );
    expect(
      notificationHref(
        'correction_requested',
        { ownerType: 'vehicle', ownerId: LOAD },
        'transportista',
      ),
    ).toBe(`/transportista/flota/unidades/${LOAD}`);
  });
});

describe('the transversal notices of Logística (L13)', () => {
  it('send a document about to expire to the file of its company, and an overdue payment to Finanzas (L13)', () => {
    expect(notificationHref('document_expiring', { companyId: LOAD }, 'logistica')).toBe(
      `/logistica/directorio/${LOAD}`,
    );
    expect(notificationHref('document_expiring', {}, 'logistica')).toBeNull();
    expect(notificationHref('freight_overdue', { tripId: LOAD }, 'logistica')).toBe(
      '/logistica/finanzas',
    );
    // M1: a quick pay request opens "Pagos por autorizar" for the principal.
    expect(notificationHref('quick_pay_requested', { tripId: LOAD }, 'logistica')).toBe(
      '/logistica/finanzas?vista=pagos',
    );
    // The client's and the carrier's screens do not change.
    expect(notificationHref('freight_overdue', { tripId: LOAD })).toBe('/cliente/cartera');
    expect(notificationHref('quick_pay_requested', { tripId: LOAD })).toBeNull();
    expect(notificationHref('quick_pay_requested', { tripId: LOAD }, 'transportista')).toBeNull();
  });
});

describe('the transfer of the administration of a client (N9)', () => {
  it('opens Equipo only for who received it', () => {
    const href = (outcome?: string) => notificationHref('client_admin_transferred', { outcome });
    expect(href('received')).toBe('/cliente/equipo');
    expect(href('handed_over')).toBeNull();
    expect(href('removed')).toBeNull();
    expect(href()).toBeNull();
    expect(notificationHref('client_admin_transferred', null)).toBeNull();
  });
});

describe('the carrier selection and the urgent quote', () => {
  it('sends the carrier staff to the load that Logística offered them', () => {
    expect(notificationHref('load_offered', { loadId: LOAD }, 'transportista')).toBe(
      `/transportista/cargas/${LOAD}`,
    );
    expect(notificationHref('load_offered', { loadId: '../admin' }, 'transportista')).toBeNull();
    expect(notificationHref('load_offered', {}, 'transportista')).toBeNull();
    expect(notificationHref('load_offered', null, 'transportista')).toBeNull();
    // Not a screen of the client.
    expect(notificationHref('load_offered', { loadId: LOAD })).toBeNull();
  });

  it('sends Logística to the load with the urgent quote request', () => {
    expect(notificationHref('urgent_quote_requested', { loadId: LOAD }, 'logistica')).toBe(
      `/logistica/cargas/${LOAD}`,
    );
    expect(notificationHref('urgent_quote_requested', { loadId: 'x' }, 'logistica')).toBeNull();
    expect(notificationHref('urgent_quote_requested', null, 'logistica')).toBeNull();
    // Not a screen of the client or of the carrier.
    expect(notificationHref('urgent_quote_requested', { loadId: LOAD })).toBeNull();
    expect(
      notificationHref('urgent_quote_requested', { loadId: LOAD }, 'transportista'),
    ).toBeNull();
  });
});
