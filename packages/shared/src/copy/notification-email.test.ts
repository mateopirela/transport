import { describe, expect, it } from 'vitest';

import { NOTIFICATION_TYPES } from '../enums';
import { notificationEmail, notificationWebPath } from './notification-email';
import { notificationContent } from './notifications';

const LOAD = '0b6a8f0e-7f43-4f6e-9d2a-3f1e2d4c5b6a';
const SITE_ID = '1c7b9f1f-8a54-4a7f-8e3b-4a2f3e5d6c7b';
const SITE = 'https://transport.example';

describe('notification email', () => {
  it('has the same title and body as the push for every type', () => {
    for (const type of NOTIFICATION_TYPES) {
      const data = { loadId: LOAD, originCity: 'Monterrey', destinationCity: 'Guadalajara' };
      const { title, body } = notificationContent(type, data);
      const email = notificationEmail(type, data, { role: 'shipper', siteUrl: SITE });
      expect(email.subject).toBe(`${title} · Transporte de carga`);
      expect(email.text).toContain(body);
      expect(email.html).toContain('<html lang="es-MX">');
    }
  });

  it('links the shipper to the load and the admin to the panel', () => {
    expect(notificationWebPath('shipper', { loadId: LOAD.toUpperCase() })).toBe(
      `/cliente/cargas/${LOAD}`,
    );
    expect(notificationWebPath('shipper', { loadId: LOAD, tripId: LOAD })).toBe(
      `/cliente/viajes/${LOAD}`,
    );
    expect(notificationWebPath('shipper', { loadId: LOAD, tripId: 'x' })).toBe(
      `/cliente/cargas/${LOAD}`,
    );
    expect(notificationWebPath('shipper', { loadId: '../admin' })).toBe('/cliente/notificaciones');
    expect(notificationWebPath('shipper', null)).toBe('/cliente/notificaciones');
    expect(notificationWebPath('admin', { loadId: LOAD })).toBe('/admin');
    expect(notificationWebPath('operator', { loadId: LOAD })).toBeNull();
    expect(notificationWebPath(null, {})).toBeNull();
  });

  it('links the carrier staff to the negotiation, the load or the inbox (G10a)', () => {
    for (const role of ['manager', 'coordinator'] as const) {
      expect(notificationWebPath(role, { loadId: LOAD, negotiationId: SITE_ID })).toBe(
        `/transportista/negociaciones/${SITE_ID}`,
      );
      expect(notificationWebPath(role, { loadId: LOAD, negotiationId: 'x' })).toBe(
        `/transportista/cargas/${LOAD}`,
      );
      // Trips of the carrier web (G10b); a malformed trip id falls back to the load.
      expect(notificationWebPath(role, { loadId: LOAD, tripId: SITE_ID })).toBe(
        `/transportista/viajes/${SITE_ID}`,
      );
      expect(notificationWebPath(role, { loadId: LOAD, tripId: 'x' })).toBe(
        `/transportista/cargas/${LOAD}`,
      );
      expect(notificationWebPath(role, { tripId: SITE_ID })).toBe(
        `/transportista/viajes/${SITE_ID}`,
      );
      expect(notificationWebPath(role, null)).toBe('/transportista/notificaciones');
    }
    const email = notificationEmail(
      'counter_offer_received',
      { loadId: LOAD, negotiationId: SITE_ID },
      { role: 'coordinator', siteUrl: SITE },
    );
    expect(email.html).toContain(`href="${SITE}/transportista/negociaciones/${SITE_ID}"`);
  });

  it('opens the return loads on "Para el regreso" of the trip, as the inbox (I7)', () => {
    const data = { tripId: SITE_ID, vehicleId: LOAD, city: 'Guadalajara', loadCount: 3 };
    for (const role of ['manager', 'coordinator'] as const) {
      expect(notificationWebPath(role, data, 'backhaul_suggestions')).toBe(
        `/transportista/viajes/${SITE_ID}#regreso`,
      );
      expect(notificationWebPath(role, { tripId: 'x' }, 'backhaul_suggestions')).toBeNull();
    }
    const email = notificationEmail('backhaul_suggestions', data, {
      role: 'manager',
      siteUrl: SITE,
    });
    expect(email.html).toContain(`href="${SITE}/transportista/viajes/${SITE_ID}#regreso"`);
    expect(email.text).toContain(`${SITE}/transportista/viajes/${SITE_ID}#regreso`);
  });

  it('builds an absolute link from the site URL', () => {
    const email = notificationEmail(
      'offer_received',
      { loadId: LOAD },
      { role: 'shipper', siteUrl: `${SITE}/x/` },
    );
    expect(email.text).toContain(`Abrir en la plataforma: ${SITE}/cliente/cargas/${LOAD}`);
    expect(email.html).toContain(`href="${SITE}/cliente/cargas/${LOAD}"`);
  });

  it('leaves the link out without a valid http(s) site URL', () => {
    for (const siteUrl of [
      undefined,
      '',
      'javascript:alert(1)',
      'not a url',
      'https://u:p@x.test',
    ]) {
      const email = notificationEmail(
        'offer_received',
        { loadId: LOAD },
        { role: 'shipper', siteUrl },
      );
      expect(email.html).not.toContain('<a ');
      expect(email.text).not.toContain('Abrir en la plataforma');
    }
  });

  it('escapes user data in the HTML', () => {
    const email = notificationEmail(
      'document_rejected',
      { requirementName: '<b>Póliza</b>', reviewNotes: 'Falta "firma" & sello' },
      { role: 'shipper' },
    );
    expect(email.html).toContain('&lt;b&gt;Póliza&lt;/b&gt;');
    expect(email.html).toContain('Falta &quot;firma&quot; &amp; sello');
    expect(email.html).not.toContain('<b>');
    expect(email.text).toContain('<b>Póliza</b>');
  });

  it('links the freight notices to Cartera, Cobranza and the admin ledger (I3)', () => {
    const data = { ledgerId: SITE_ID, tripId: LOAD, loadId: LOAD };
    expect(notificationWebPath('shipper', data)).toBe('/cliente/cartera');
    expect(notificationWebPath('manager', data)).toBe('/transportista/cobranza');
    expect(notificationWebPath('coordinator', data)).toBe('/transportista/cobranza');
    expect(notificationWebPath('admin', data)).toBe('/admin/flete');
    expect(notificationWebPath('admin', { tripId: LOAD })).toBe('/admin');
  });

  it('links the review of the company to the panel or to "Completa tu cuenta" (S1, D51)', () => {
    const data = { companyId: SITE_ID, companyName: 'Fletes' };
    expect(notificationWebPath('shipper', data, 'company_approved')).toBe('/cliente');
    expect(notificationWebPath('manager', data, 'company_approved')).toBe('/transportista');
    expect(notificationWebPath('coordinator', data, 'company_approved')).toBe('/transportista');
    for (const role of ['shipper', 'manager', 'coordinator'] as const) {
      expect(notificationWebPath(role, data, 'company_rejected')).toBe('/cuenta-en-revision');
    }
    // Never sent to them, and nothing to open if it were.
    for (const role of ['admin', 'operator', null] as const) {
      expect(notificationWebPath(role, data, 'company_approved')).toBeNull();
      expect(notificationWebPath(role, data, 'company_rejected')).toBeNull();
    }
  });

  it("escapes the reason of a rejection in the email (it is the admin's free text)", () => {
    const email = notificationEmail(
      'company_rejected',
      { companyName: 'Fletes <b>', reason: '<script>alert(1)</script>' },
      { role: 'manager', siteUrl: SITE },
    );
    expect(email.subject).toBe('Tu cuenta necesita cambios · ' + email.subject.split(' · ')[1]);
    expect(email.html).not.toContain('<script>');
    expect(email.html).toContain('&lt;script&gt;');
    expect(email.html).toContain(`${SITE}/cuenta-en-revision`);
    expect(email.text).toContain('Motivo: <script>alert(1)</script>');
  });

  it('links the transversal notices of Logística to the file of the company and to Finanzas (L13)', () => {
    for (const role of ['logistics', 'logistics_employee'] as const) {
      expect(notificationWebPath(role, { companyId: LOAD }, 'document_expiring')).toBe(
        `/logistica/directorio/${LOAD}`,
      );
      expect(notificationWebPath(role, { companyId: 'x' }, 'document_expiring')).toBe('/logistica');
    }
    expect(notificationWebPath('logistics', { tripId: LOAD }, 'freight_overdue')).toBe(
      '/logistica/finanzas',
    );
  });

  it('opens Pagos por autorizar from the email of a quick pay request (M1)', () => {
    expect(notificationWebPath('logistics', { tripId: LOAD }, 'quick_pay_requested')).toBe(
      '/logistica/finanzas?vista=pagos',
    );
    const email = notificationEmail(
      'quick_pay_requested',
      { tripId: LOAD },
      {
        role: 'logistics',
        siteUrl: SITE,
      },
    );
    expect(email.text).toContain(`${SITE}/logistica/finanzas?vista=pagos`);
    // The admin keeps his reconciliation.
    expect(notificationWebPath('admin', { ledgerId: LOAD }, 'quick_pay_requested')).toBe(
      '/admin/flete',
    );
  });
});
