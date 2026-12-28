import { describe, expect, it } from 'vitest';

import {
  brokeredAdminStage,
  brokeredMarginCents,
  brokeredQuoteProblem,
  isDirectPublishingClosedError,
  isUrgentQuotePending,
  marginBelowMinimum,
  marginShortfallCents,
} from './brokered';
import { brokeredCopy, PLATFORM_NAME } from './copy/brokered';
import { notificationEmail, notificationWebPath } from './copy/notification-email';
import { notificationContent } from './copy/notifications';
import { webPushNotificationContent } from './copy/web-push';
import { Constants } from './db';
import { BROKERED_QUOTE_STATUSES } from './enums';
import { MAX_AMOUNT_CENTS } from './money';

const LOAD = '5eed0005-0000-4000-8000-000000000026';
const TRIP = '5eed0008-0000-4000-8000-000000000099';
const ROUTE = { originCity: 'Apodaca', destinationCity: 'Zapopan', loadId: LOAD };

describe('brokered quote statuses', () => {
  it('mirror the database enum', () => {
    expect(Constants.public.Enums.brokered_quote_status).toEqual([...BROKERED_QUOTE_STATUSES]);
  });
});

describe('brokeredQuoteProblem (admin_quote_brokered_load)', () => {
  it('accepts a rate at or under the client price', () => {
    expect(brokeredQuoteProblem(1_200_000, 1_080_000)).toBeNull();
    expect(brokeredQuoteProblem(1_200_000, 1_200_000)).toBeNull();
    expect(brokeredQuoteProblem(MAX_AMOUNT_CENTS, 1)).toBeNull();
  });

  it('refuses a rate over the client price', () => {
    expect(brokeredQuoteProblem(1_000_000, 1_080_000)).toBe('carrierOverClient');
  });

  it('refuses missing, fractional, zero or too large prices', () => {
    expect(brokeredQuoteProblem(null, 1_080_000)).toBe('clientPrice');
    expect(brokeredQuoteProblem(0, 1_080_000)).toBe('clientPrice');
    expect(brokeredQuoteProblem(1.5, 1)).toBe('clientPrice');
    expect(brokeredQuoteProblem(MAX_AMOUNT_CENTS + 1, 1)).toBe('clientPrice');
    expect(brokeredQuoteProblem(1_200_000, undefined)).toBe('carrierPrice');
    expect(brokeredQuoteProblem(1_200_000, -1)).toBe('carrierPrice');
  });
});

describe('brokeredMarginCents (freight_ledgers.margin_cents)', () => {
  it('is the client price minus the carrier price (the I6 acceptance: $1,200)', () => {
    expect(brokeredMarginCents(1_200_000, 1_080_000)).toBe(120_000);
    expect(brokeredMarginCents(900_000, 900_000)).toBe(0);
  });

  it('never goes negative nor takes fractions', () => {
    expect(() => brokeredMarginCents(1_000_000, 1_080_000)).toThrow(RangeError);
    expect(() => brokeredMarginCents(1_000_000.5, 1)).toThrow(RangeError);
  });
});

describe('brokeredAdminStage', () => {
  it('sorts the inbox', () => {
    expect(brokeredAdminStage('requested', 'draft')).toBe('toQuote');
    expect(brokeredAdminStage('quoted', 'draft')).toBe('waitingClient');
    // The client rejected the price: it is Logística's to quote again (L4).
    expect(brokeredAdminStage('rejected', 'draft')).toBe('toQuote');
    expect(brokeredAdminStage('approved', 'negotiating')).toBe('published');
    expect(brokeredAdminStage('approved', 'in_progress')).toBe('contracted');
    expect(brokeredAdminStage('requested', 'cancelled')).toBe('closed');
  });
});

describe('isUrgentQuotePending (Q5)', () => {
  const ASKED = '2026-12-23T18:00:00Z';
  const PICKUP_END = '2026-12-28T18:00:00Z';
  const NOW = new Date('2026-12-24T18:00:00Z');

  it('holds while Logística owes the quote', () => {
    expect(isUrgentQuotePending('requested', 'draft', ASKED, PICKUP_END, NOW)).toBe(true);
    expect(isUrgentQuotePending('rejected', 'draft', ASKED, PICKUP_END, NOW)).toBe(true);
  });

  it('does not without the request, once quoted or once the load is closed', () => {
    expect(isUrgentQuotePending('requested', 'draft', null, PICKUP_END, NOW)).toBe(false);
    expect(isUrgentQuotePending('quoted', 'draft', ASKED, PICKUP_END, NOW)).toBe(false);
    expect(isUrgentQuotePending('approved', 'published', ASKED, PICKUP_END, NOW)).toBe(false);
    expect(isUrgentQuotePending('requested', 'cancelled', ASKED, PICKUP_END, NOW)).toBe(false);
  });

  it('does not once the pickup window ended: nobody can quote it any more', () => {
    expect(
      isUrgentQuotePending('requested', 'draft', ASKED, PICKUP_END, new Date(PICKUP_END)),
    ).toBe(false);
  });
});

describe('direct publishing is closed (N-D4)', () => {
  it('recognizes the stable code of publish_load', () => {
    expect(isDirectPublishingClosedError({ details: 'direct_publishing_closed' })).toBe(true);
    expect(isDirectPublishingClosedError({ details: null })).toBe(false);
    expect(isDirectPublishingClosedError(null)).toBe(false);
  });
});

describe('brokered notifications', () => {
  it('tell the admins about a request, without amounts', () => {
    const content = notificationContent('brokered_load_requested', ROUTE);
    expect(content.title).toBe('Carga por cotizar');
    expect(content.body).toContain('Apodaca → Zapopan');
    expect(notificationWebPath('admin', ROUTE, 'brokered_load_requested')).toBe(
      `/admin/intermediadas/${LOAD}`,
    );
  });

  it('say that the client asked for the quote as urgent (Q5), and open its load', () => {
    const data = { ...ROUTE, urgent: true };
    expect(notificationContent('brokered_load_requested', data)).toEqual({
      title: 'Cotización urgente',
      body: 'Un cliente pidió cotización urgente para la carga Apodaca → Zapopan. Cotízala antes que las demás.',
    });
    // Also in the notice of the browser, which only keeps a few fields.
    expect(webPushNotificationContent('brokered_load_requested', data).title).toBe(
      'Cotización urgente',
    );
    for (const urgent of [undefined, false, 'true']) {
      expect(notificationContent('brokered_load_requested', { ...ROUTE, urgent }).title).toBe(
        'Carga por cotizar',
      );
    }
    expect(notificationWebPath('admin', data, 'brokered_load_requested')).toBe(
      `/admin/intermediadas/${LOAD}`,
    );
    for (const role of ['logistics', 'logistics_employee'] as const) {
      expect(notificationWebPath(role, data, 'brokered_load_requested')).toBe(
        `/logistica/cargas/${LOAD}`,
      );
      expect(notificationWebPath(role, ROUTE, 'brokered_load_requested')).toBe('/logistica');
    }
  });

  it('tell the admins and Logística that the client rejected its price, with the reason', () => {
    const data = { ...ROUTE, amountCents: 1_200_000, brokered: true };
    expect(notificationContent('brokered_quote_rejected', data)).toEqual({
      title: 'El cliente rechazó el precio',
      body: 'Rechazó el precio de $12,000.00 de la carga Apodaca → Zapopan. Hay que cotizarla de nuevo.',
    });
    expect(
      notificationContent('brokered_quote_rejected', { ...data, reason: 'Muy caro' }).body,
    ).toContain('Motivo: Muy caro');
    expect(notificationWebPath('admin', data, 'brokered_quote_rejected')).toBe(
      `/admin/intermediadas/${LOAD}`,
    );
    // Logística opens the load itself, the principal and the employees alike.
    for (const role of ['logistics', 'logistics_employee'] as const) {
      expect(notificationWebPath(role, data, 'brokered_quote_rejected')).toBe(
        `/logistica/cargas/${LOAD}`,
      );
    }
  });

  it('say that the client changed the load, and whether its price fell (N10)', () => {
    const fell = notificationContent('brokered_load_changed', { ...ROUTE, priceWithdrawn: true });
    expect(fell.body).toBe(
      'Cambió la carga Apodaca → Zapopan y el precio anterior ya no vale. Hay que cotizarla de nuevo.',
    );
    const kept = notificationContent('brokered_load_changed', { ...ROUTE, priceWithdrawn: false });
    expect(kept.body).toBe(
      'Cambió la carga Apodaca → Zapopan. Revisa los datos nuevos antes de cotizarla.',
    );
    expect(notificationWebPath('admin', ROUTE, 'brokered_load_changed')).toBe(
      `/admin/intermediadas/${LOAD}`,
    );
    for (const role of ['logistics', 'logistics_employee'] as const) {
      expect(notificationWebPath(role, ROUTE, 'brokered_load_changed')).toBe(
        `/logistica/cargas/${LOAD}`,
      );
    }
    expect(notificationContent('load_changed', ROUTE).body).toContain('tu oferta se cerró');
  });

  it('tell the admins and Logística that the client accepted its price', () => {
    const data = { ...ROUTE, amountCents: 1_200_000 };
    expect(notificationContent('brokered_quote_approved', data)).toEqual({
      title: 'El cliente aceptó el precio',
      body: 'Aceptó su precio de $12,000.00 por la carga Apodaca → Zapopan. Ya está publicada a los transportistas.',
    });
    expect(notificationWebPath('admin', data, 'brokered_quote_approved')).toBe(
      `/admin/intermediadas/${LOAD}`,
    );
    for (const type of [
      'brokered_load_requested',
      'brokered_quote_approved',
      'offer_received',
    ] as const) {
      expect(notificationWebPath('logistics', { ...data, brokered: true }, type)).toBe(
        '/logistica',
      );
    }
  });

  it('tell the client its price, and take it to its load', () => {
    const data = { ...ROUTE, amountCents: 1_200_000 };
    expect(notificationContent('brokered_load_quoted', data).body).toBe(
      `${PLATFORM_NAME} cotizó tu carga Apodaca → Zapopan de $12,000.00. Acéptalo para que busquemos transportista.`,
    );
    expect(notificationWebPath('shipper', data, 'brokered_load_quoted')).toBe(
      `/cliente/cargas/${LOAD}`,
    );
  });

  it('tell the client the carrier was found, and take it to the trip', () => {
    const data = { ...ROUTE, tripId: TRIP };
    expect(notificationContent('brokered_load_contracted', data).title).toBe(
      'Tu carga tiene transportista',
    );
    expect(notificationWebPath('shipper', data, 'brokered_load_contracted')).toBe(
      `/cliente/viajes/${TRIP}`,
    );
  });

  it("take the admins to the brokered load for the carriers' offers to Transport", () => {
    const data = { ...ROUTE, amountCents: 1_150_000, brokered: true, negotiationId: TRIP };
    expect(notificationWebPath('admin', data, 'offer_received')).toBe(
      `/admin/intermediadas/${LOAD}`,
    );
    expect(notificationWebPath('admin', { ...ROUTE, amountCents: 1 }, 'offer_received')).toBe(
      '/admin',
    );
    const email = notificationEmail('brokered_load_requested', ROUTE, {
      role: 'admin',
      siteUrl: 'https://transport.example',
    });
    expect(email.text).toContain(`https://transport.example/admin/intermediadas/${LOAD}`);
  });

  it('keep every text of the screens in Spanish copy', () => {
    expect(brokeredCopy.shipper.approve('$12,000.00')).toBe('Aceptar $12,000.00');
    expect(brokeredCopy.admin.pendingOffers(1)).toBe('1 oferta pendiente');
    expect(brokeredCopy.admin.pendingOffers(3)).toBe('3 ofertas pendientes');
  });
});

describe('the minimum margin (L5)', () => {
  it('asks for approval only under the minimum, not at it', () => {
    expect(marginBelowMinimum(99_999, 100_000)).toBe(true);
    expect(marginBelowMinimum(100_000, 100_000)).toBe(false);
    expect(marginBelowMinimum(100_001, 100_000)).toBe(false);
  });

  it('never asks when there is no minimum', () => {
    expect(marginBelowMinimum(0, 0)).toBe(false);
  });

  it('says how far the margin is from the minimum', () => {
    expect(marginShortfallCents(60_000, 100_000)).toBe(40_000);
    expect(marginShortfallCents(0, 100_000)).toBe(100_000);
    expect(marginShortfallCents(100_000, 100_000)).toBe(0);
    expect(marginShortfallCents(150_000, 100_000)).toBe(0);
  });

  it('refuses values that are not whole non-negative cents', () => {
    expect(() => marginBelowMinimum(-1, 0)).toThrow(RangeError);
    expect(() => marginBelowMinimum(10.5, 0)).toThrow(RangeError);
    expect(() => marginBelowMinimum(0, Number.NaN)).toThrow(RangeError);
  });
});
