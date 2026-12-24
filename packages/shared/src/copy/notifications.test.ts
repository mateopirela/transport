import { describe, expect, it } from 'vitest';

import { NOTIFICATION_TYPES } from '../enums';
import { notificationContent, pushNotificationContent } from './notifications';

const ROUTE = { loadId: 'l1', originCity: 'Monterrey', destinationCity: 'Guadalajara' };

describe('notification content', () => {
  it('has a Spanish title and body for every type, even without data', () => {
    for (const type of NOTIFICATION_TYPES) {
      for (const data of [{}, null, 'x', ROUTE]) {
        const content = notificationContent(type, data);
        expect(content.title.trim()).not.toBe('');
        expect(content.body.trim()).not.toBe('');
        expect(content.body).not.toContain('undefined');
      }
    }
  });

  it('shows the amount and the route of offers', () => {
    const data = { ...ROUTE, amountCents: 3_450_000, side: 'shipper' };
    expect(notificationContent('offer_received', data).body).toBe(
      'Recibiste una oferta de $34,500.00 por tu carga Monterrey → Guadalajara.',
    );
    expect(notificationContent('counter_offer_received', data).body).toContain('$34,500.00');
    expect(notificationContent('offer_accepted', data).body).toContain('Aceptaron tu oferta');
    expect(notificationContent('offer_received', { amountCents: 1.5 }).body).toBe(
      'Recibiste una oferta por tu carga.',
    );
  });

  it('tells the client of its trip in its own words (N6)', () => {
    const told = (eventType: string) =>
      notificationContent('trip_status_changed', { ...ROUTE, audience: 'shipper', eventType });
    expect(told('unloading_finished')).toEqual({
      title: 'Entrega completada',
      body: 'Terminó la descarga del viaje Monterrey → Guadalajara. Confirma la entrega.',
    });
    expect(told('assigned').title).toBe('Unidad y operador asignados');
    expect(told('departed').title).toBe('La unidad va a recoger tu carga');
    expect(told('cancelled').title).toBe('Viaje cancelado');
    // A step it is not told of any more keeps the common text.
    expect(told('arrived_at_pickup')).toEqual({
      title: 'Viaje Monterrey → Guadalajara',
      body: 'Llegada a recolección.',
    });
  });

  it('describes trip changes with the event label, or else the status', () => {
    expect(
      notificationContent('trip_status_changed', {
        ...ROUTE,
        eventType: 'departed',
        status: 'en_route_to_pickup',
      }),
    ).toEqual({ title: 'Viaje Monterrey → Guadalajara', body: 'Salida.' });
    expect(notificationContent('trip_status_changed', { status: 'delivered' }).body).toBe(
      'Entregado.',
    );
    expect(notificationContent('trip_status_changed', { eventType: 'nope' }).body).toBe(
      'El estado del viaje cambió.',
    );
    expect(notificationContent('trip_assigned', ROUTE).body).toContain('Monterrey → Guadalajara');
    expect(notificationContent('trip_unassigned', ROUTE)).toEqual({
      title: 'Viaje reasignado',
      body: 'El viaje Monterrey → Guadalajara se asignó a otro operador. Ya no lo tienes a tu cargo.',
    });
    expect(notificationContent('load_match', ROUTE).body).toContain('Monterrey → Guadalajara');
  });

  it('tells the shipper how many carrier documents it can see (G6)', () => {
    expect(notificationContent('documents_shared', { ...ROUTE, count: 4 })).toEqual({
      title: 'Documentos del transportista',
      body: 'Ya puedes consultar 4 documentos del transportista del viaje Monterrey → Guadalajara.',
    });
    expect(notificationContent('documents_shared', { count: 1 }).body).toBe(
      'Ya puedes consultar 1 documento del transportista del viaje.',
    );
    expect(notificationContent('documents_shared', { count: -1 }).body).toContain('documentos');
  });

  it('names the shipper and the decision of a provider approval (G6)', () => {
    const shipper = { shipperName: 'Aceros del Norte' };
    expect(
      notificationContent('provider_status_changed', { ...shipper, status: 'approved' }),
    ).toEqual({
      title: 'Alta de proveedor',
      body: 'Aceros del Norte dio de alta a tu empresa como proveedor aprobado.',
    });
    expect(
      notificationContent('provider_status_changed', { ...shipper, status: 'rejected' }).body,
    ).toContain('rechazó');
    expect(
      notificationContent('provider_status_changed', { ...shipper, status: 'revoked' }).body,
    ).toContain('revocó');
    expect(notificationContent('provider_status_changed', { status: 'x' }).body).toBe(
      'El cliente cambió el alta de tu empresa como proveedor.',
    );
  });

  it('names the trip document that was added (G6)', () => {
    expect(
      notificationContent('trip_document_added', { ...ROUTE, documentKind: 'carta_porte' }).body,
    ).toBe('Se agregó CFDI con complemento Carta Porte al viaje Monterrey → Guadalajara.');
    expect(notificationContent('trip_document_added', { documentKind: 'nope' }).body).toBe(
      'Se agregó un documento al viaje.',
    );
  });

  it('asks the shipper for the cargo insurance and warns the carrier (I1)', () => {
    const shipper = notificationContent('cargo_insurance_missing', {
      ...ROUTE,
      audience: 'shipper',
      blocksDeparture: true,
    });
    expect(shipper.title).toBe('Comprueba el seguro de tu mercancía');
    expect(shipper.body).toBe(
      'Sube la póliza o el certificado del viaje Monterrey → Guadalajara, o tu póliza anual vigente en Documentos de la empresa. Sin seguro, el viaje no puede salir.',
    );
    expect(
      notificationContent('cargo_insurance_missing', { ...ROUTE, audience: 'carrier' }).body,
    ).toBe(
      'El cliente aún no comprueba el seguro de la mercancía del viaje Monterrey → Guadalajara.',
    );
    // Without data: the shipper's text, without the block.
    expect(notificationContent('cargo_insurance_missing', null).body).toBe(
      'Sube la póliza o el certificado del viaje, o tu póliza anual vigente en Documentos de la empresa.',
    );
  });

  it('names the document and the reason of a rejection', () => {
    const data = { requirementName: 'Comprobante de domicilio', reviewNotes: 'Es ilegible.' };
    expect(notificationContent('document_approved', data).body).toBe(
      'Aprobamos Comprobante de domicilio.',
    );
    expect(notificationContent('document_rejected', data).body).toBe(
      'Rechazamos Comprobante de domicilio. Motivo: Es ilegible. Sube una nueva versión.',
    );
    expect(notificationContent('document_rejected', {}).body).toBe(
      'Rechazamos tu documento. Sube una nueva versión.',
    );
  });

  it('says when a document expires', () => {
    const name = { requirementName: 'Póliza de seguro' };
    expect(notificationContent('document_expiring', { ...name, daysLeft: 30 }).body).toBe(
      'Póliza de seguro vence en 30 días. Actualízalo para seguir operando.',
    );
    expect(notificationContent('document_expiring', { ...name, daysLeft: 1 }).body).toContain(
      'vence mañana',
    );
    expect(notificationContent('document_expiring', { ...name, daysLeft: 0 }).body).toContain(
      'vence hoy',
    );
    expect(notificationContent('document_expiring', { daysLeft: -2 }).body).toBe(
      'Uno de tus documentos vence pronto. Actualízalo para seguir operando.',
    );
  });

  it('names the unit or the operator of an expiring document', () => {
    expect(
      notificationContent('document_expiring', {
        requirementName: 'Tarjeta de circulación',
        ownerLabel: 'AB-123-CD',
        daysLeft: 7,
      }).body,
    ).toBe('Tarjeta de circulación (AB-123-CD) vence en 7 días. Actualízalo para seguir operando.');
  });

  it('names the company in the document notice of Logística (L13)', () => {
    const content = notificationContent('document_expiring', {
      requirementName: 'Póliza de seguro',
      ownerLabel: 'AB-123-CD',
      companyName: 'Transportes del Norte',
      daysLeft: 7,
      logistics: true,
    });
    expect(content.title).toBe('Documento por vencer');
    expect(content.body).toBe(
      'Póliza de seguro (AB-123-CD) de Transportes del Norte vence en 7 días. Revisa su expediente en el Directorio.',
    );
    // Without the flag it is still the owner's text.
    expect(
      notificationContent('document_expiring', { requirementName: 'Póliza de seguro', daysLeft: 7 })
        .body,
    ).toContain('Actualízalo');
  });

  it('reminds the operator to resume tracking', () => {
    const content = notificationContent('trip_location_stale', {
      ...ROUTE,
      hoursWithoutLocation: 4,
    });
    expect(content.title).toBe('No recibimos tu ubicación');
    expect(content.body).toBe(
      'No hemos recibido la ubicación del viaje Monterrey → Guadalajara en las últimas 4 horas. Abre la app para reanudar el seguimiento.',
    );
    expect(notificationContent('trip_location_stale', { hoursWithoutLocation: 1 }).body).toContain(
      'del viaje en las últimas horas.',
    );
  });

  it('tells each side of the freight only its own payment (I3)', () => {
    const client = notificationContent('freight_payment_received', {
      ...ROUTE,
      amountCents: 1_000_000,
      direction: 'client_to_fulmis',
    });
    expect(client).toEqual({
      title: 'Recibimos tu pago',
      body: 'Recibimos tu pago de $10,000.00 por el viaje Monterrey → Guadalajara. Gracias.',
    });
    const carrier = notificationContent('freight_payment_received', {
      ...ROUTE,
      amountCents: 970_000,
      direction: 'fulmis_to_carrier',
    });
    expect(carrier).toEqual({
      title: 'Fulmis te pagó',
      body: 'Fulmis te pagó $9,700.00 por el viaje Monterrey → Guadalajara.',
    });
  });

  it('tells the carrier a payment was recorded by mistake, never the reason (O1)', () => {
    const data = { ...ROUTE, amountCents: 970_000, reason: 'interno' };
    const carrier = notificationContent('freight_payment_reversed', {
      ...data,
      direction: 'fulmis_to_carrier',
    });
    expect(carrier).toEqual({
      title: 'Se anuló un pago registrado',
      body: 'Fulmis registró por error un pago de $9,700.00 del viaje Monterrey → Guadalajara y lo anuló. Ya no cuenta en tu cobranza.',
    });
    const client = notificationContent('freight_payment_reversed', {
      ...data,
      direction: 'client_to_fulmis',
    });
    expect(client.body).toContain('Ya no cuenta en tu cartera.');
    expect(client.body).not.toContain('interno');
  });

  it('warns of an overdue client and a held carrier payment (I3)', () => {
    expect(notificationContent('freight_overdue', { ...ROUTE, amountCents: 400_000 }).body).toBe(
      'Venció el pago del viaje Monterrey → Guadalajara (pendiente: $4,000.00).',
    );
    expect(notificationContent('freight_on_hold', { ...ROUTE, amountCents: 970_000 })).toEqual({
      title: 'Pago retenido',
      body: 'El pago del viaje Monterrey → Guadalajara (pendiente: $9,700.00) está retenido: el cliente no ha pagado. Fulmis se encarga de la cobranza.',
    });
    expect(notificationContent('freight_overdue', {}).body).toBe('Venció el pago del viaje.');
  });

  it('tells the admin of a quick pay request and the carrier of its decision (I4)', () => {
    expect(notificationContent('quick_pay_requested', { ...ROUTE, amountCents: 945_750 })).toEqual({
      title: 'Pago rápido solicitado',
      body: 'Un transportista pidió pago rápido de $9,457.50 por el viaje Monterrey → Guadalajara.',
    });
    expect(notificationContent('quick_pay_approved', { ...ROUTE, amountCents: 945_750 })).toEqual({
      title: 'Pago rápido aprobado',
      body: 'Fulmis aprobó tu pago rápido de $9,457.50 por el viaje Monterrey → Guadalajara.',
    });
    expect(
      notificationContent('quick_pay_rejected', { ...ROUTE, reason: 'Falta la carta porte.' }).body,
    ).toBe(
      'Fulmis rechazó tu pago rápido del viaje Monterrey → Guadalajara: Falta la carta porte.',
    );
    expect(notificationContent('quick_pay_rejected', {}).body).toBe(
      'Fulmis rechazó tu pago rápido del viaje.',
    );
  });

  it("tells the company of the admin's decision, with the reason of a rejection (S1, D51)", () => {
    const company = { companyId: 'c0', companyName: 'Fletes del Norte SA de CV' };
    expect(notificationContent('company_approved', company)).toEqual({
      title: 'Tu cuenta fue aprobada',
      body: 'Aprobamos Fletes del Norte SA de CV. Ya puedes operar en la plataforma.',
    });
    expect(
      notificationContent('company_rejected', {
        ...company,
        reason: ' La constancia no coincide. ',
      }),
    ).toEqual({
      title: 'Tu cuenta necesita cambios',
      body: 'No pudimos aprobar Fletes del Norte SA de CV. Motivo: La constancia no coincide. Corrige lo necesario y vuelve a enviarla a revisión.',
    });
    // Without the data (an older row, or a malformed one) the text still reads.
    expect(notificationContent('company_approved', {}).body).toBe(
      'Aprobamos tu empresa. Ya puedes operar en la plataforma.',
    );
    expect(notificationContent('company_rejected', { reason: 7 }).body).toBe(
      'No pudimos aprobar tu empresa. Corrige lo necesario y vuelve a enviarla a revisión.',
    );
  });

  it("keeps the admin's reason out of the push of a rejection (S1, D51)", () => {
    const data = {
      companyId: 'c0',
      companyName: 'Fletes del Norte SA de CV',
      reason: 'La constancia no coincide.',
    };
    const push = pushNotificationContent('company_rejected', data);
    expect(push).toEqual({
      title: 'Tu cuenta necesita cambios',
      body: 'No pudimos aprobar Fletes del Norte SA de CV. Abre la app para ver el motivo y volver a enviarla a revisión.',
    });
    expect(`${push.title} ${push.body}`).not.toContain('constancia');
    // Every other type reads the same in the push and in the inbox.
    expect(pushNotificationContent('company_approved', data)).toEqual(
      notificationContent('company_approved', data),
    );
    expect(pushNotificationContent('offer_received', { amountMxn: 1000 })).toEqual(
      notificationContent('offer_received', { amountMxn: 1000 }),
    );
  });

  it("gives the employee the principal's note, approved or not (L5)", () => {
    const approved = notificationContent('margin_approval_decided', {
      approved: true,
      note: 'Cliente frecuente',
    });
    expect(approved.body).toContain('se contrató');
    expect(approved.body).toContain('Cliente frecuente');
    const rejected = notificationContent('margin_approval_decided', {
      approved: false,
      note: 'Pide más',
    });
    expect(rejected.body).toContain('Pide más');
    expect(notificationContent('margin_approval_decided', { approved: true }).body).not.toContain(
      'Nota',
    );
  });

  it('tells the carrier a load was offered to it, with the route', () => {
    const content = notificationContent('load_offered', ROUTE);
    expect(content.title.trim()).not.toBe('');
    expect(content.body).toContain('Monterrey → Guadalajara');
    expect(content.body).not.toContain('undefined');
    // Without data the text still reads.
    for (const data of [{}, null, 'x']) {
      const bare = notificationContent('load_offered', data);
      expect(bare.title.trim()).not.toBe('');
      expect(bare.body.trim()).not.toBe('');
      expect(bare.body).not.toContain('undefined');
    }
    // The push reads the same as the inbox.
    expect(pushNotificationContent('load_offered', ROUTE)).toEqual(content);
  });

  it('tells logistics of an urgent quote request, with the route', () => {
    const content = notificationContent('urgent_quote_requested', ROUTE);
    expect(content.title.trim()).not.toBe('');
    expect(content.body).toContain('Monterrey → Guadalajara');
    expect(content.body).not.toContain('undefined');
    for (const data of [{}, null, 'x']) {
      const bare = notificationContent('urgent_quote_requested', data);
      expect(bare.title.trim()).not.toBe('');
      expect(bare.body.trim()).not.toBe('');
      expect(bare.body).not.toContain('undefined');
    }
    expect(pushNotificationContent('urgent_quote_requested', ROUTE)).toEqual(content);
  });
});
