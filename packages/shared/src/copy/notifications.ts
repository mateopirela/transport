// Spanish text of the notifications (B07). Postgres stores only the type and
// the data of each notification; the in-app inbox (B14, B19) and the push and
// email dispatcher (B09) render them here, so the text lives in one place.
import type { NotificationType, TripDocumentKind, TripEventType, TripStatus } from '../enums';
import { formatDistance, formatMxn } from '../formatters';
import { backhaulCopy } from './backhaul';
import { clientAdminTransferCopy } from './client-admin-transfer';
import { clientNoticesCopy } from './client-notices';
import { PLATFORM_NAME } from './brokered';
import {
  incidentKindLabels,
  tripDocumentKindLabels,
  tripEventTypeLabels,
  tripStatusLabels,
} from './catalogs';
import { logisticsMarginCopy } from './logistics-margin';
import { logisticsNoticesCopy } from './logistics-notices';
import { logisticsTripsCopy } from './logistics-trips';
import { logisticsVerificationCopy } from './logistics-verification';
import { internalChatCopy } from './internal-chat';
import { ratingsCopy } from './ratings';

export interface NotificationContent {
  title: string;
  body: string;
}

function text(data: unknown, key: string): string | undefined {
  if (typeof data !== 'object' || data === null) return undefined;
  const value = (data as Record<string, unknown>)[key];
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : undefined;
}

function count(data: unknown, key: string): number | undefined {
  if (typeof data !== 'object' || data === null) return undefined;
  const value = (data as Record<string, unknown>)[key];
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : undefined;
}

/** A figure that may carry a decimal, such as an average of stars. */
function decimal(data: unknown, key: string): number | null {
  if (typeof data !== 'object' || data === null) return null;
  const value = (data as Record<string, unknown>)[key];
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

/** " MTY → GDL" style suffix, or nothing when the route is unknown. */
function route(data: unknown): string {
  const origin = text(data, 'originCity');
  const destination = text(data, 'destinationCity');
  return origin && destination ? ` ${origin} → ${destination}` : '';
}

function amount(data: unknown): string {
  const cents = count(data, 'amountCents');
  return cents === undefined ? '' : ` de ${formatMxn(cents)}`;
}

/** " $1,234.00", or nothing without an amount. */
function paidAmount(data: unknown): string {
  const cents = count(data, 'amountCents');
  return cents === undefined ? '' : ` ${formatMxn(cents)}`;
}

/** " (pendiente: $1,234.00)", or nothing without an amount. */
function pending(data: unknown): string {
  const cents = count(data, 'amountCents');
  return cents === undefined ? '' : ` (pendiente: ${formatMxn(cents)})`;
}

/** A notice written for Logística (L13): its data carries `logistics: true`. */
function isLogisticsNotice(data: unknown): boolean {
  return (
    typeof data === 'object' &&
    data !== null &&
    (data as Record<string, unknown>).logistics === true
  );
}

/** The client asked for the quote as urgent (Q5): the data carries `urgent: true`. */
function isUrgentQuote(data: unknown): boolean {
  return (
    typeof data === 'object' && data !== null && (data as Record<string, unknown>).urgent === true
  );
}

function documentName(data: unknown): string {
  return text(data, 'requirementName') ?? 'tu documento';
}

function companyName(data: unknown): string {
  return text(data, 'companyName') ?? 'tu empresa';
}

function tripStep(data: unknown): string | undefined {
  const event = text(data, 'eventType');
  if (event && Object.hasOwn(tripEventTypeLabels, event)) {
    return tripEventTypeLabels[event as TripEventType];
  }
  const status = text(data, 'status');
  if (status && Object.hasOwn(tripStatusLabels, status)) {
    return tripStatusLabels[status as TripStatus];
  }
  return undefined;
}

/** " (a 7.2 km de la ruta)", or nothing without a distance (T5). */
function offRouteDistance(data: unknown): string {
  if (typeof data !== 'object' || data === null) return '';
  const value = (data as Record<string, unknown>).distanceKm;
  return typeof value === 'number' && Number.isFinite(value) && value > 0
    ? ` (a ${formatDistance(value)} de la ruta)`
    : '';
}

function expiry(data: unknown): string {
  const days = count(data, 'daysLeft');
  if (days === undefined) return 'vence pronto';
  if (days === 0) return 'vence hoy';
  return days === 1 ? 'vence mañana' : `vence en ${days} días`;
}

/**
 * Title and body of the push of a notification. A push shows on the lock
 * screen and travels through Expo, so it never carries the free text an admin
 * wrote when rejecting a company (S1, D51): the reason stays in the inbox and
 * in the email, which only the recipient reads.
 */
export function pushNotificationContent(
  type: NotificationType,
  data: unknown,
): NotificationContent {
  if (type === 'company_rejected') {
    return {
      title: 'Tu cuenta necesita cambios',
      body: `No pudimos aprobar ${companyName(data)}. Abre la app para ver el motivo y volver a enviarla a revisión.`,
    };
  }
  return notificationContent(type, data);
}

/** Title and body of a notification, from its type and its `data`. */
export function notificationContent(type: NotificationType, data: unknown): NotificationContent {
  switch (type) {
    case 'load_match':
      return {
        title: 'Carga compatible',
        body: `Hay una carga nueva${route(data)} compatible con tu unidad.`,
      };
    case 'offer_received':
      return {
        title: 'Nueva oferta',
        body: `Recibiste una oferta${amount(data)} por tu carga${route(data)}.`,
      };
    case 'counter_offer_received':
      return {
        title: 'Nueva contraoferta',
        body: `Recibiste una contraoferta${amount(data)} por la carga${route(data)}.`,
      };
    case 'offer_accepted':
      return {
        title: 'Oferta aceptada',
        body: `Aceptaron tu oferta${amount(data)} por la carga${route(data)}. El viaje ya está creado.`,
      };
    case 'trip_assigned':
      return {
        title: 'Viaje asignado',
        body: `Se te asignó el viaje${route(data)}. Revisa los detalles antes de salir.`,
      };
    case 'trip_unassigned':
      return {
        title: 'Viaje reasignado',
        body: `El viaje${route(data)} se asignó a otro operador. Ya no lo tienes a tu cargo.`,
      };
    case 'trip_status_changed': {
      // N6: the client is told of four steps, in its own words.
      const clientStep = text(data, 'audience') === 'shipper' ? text(data, 'eventType') : undefined;
      if (clientStep && Object.hasOwn(clientNoticesCopy.trip, clientStep)) {
        const step = clientNoticesCopy.trip[clientStep as keyof typeof clientNoticesCopy.trip];
        return { title: step.title, body: step.body(route(data)) };
      }
      const step = tripStep(data);
      return {
        title: `Viaje${route(data)}`,
        body: step ? `${step}.` : 'El estado del viaje cambió.',
      };
    }
    case 'document_approved':
      return {
        title: 'Documento aprobado',
        body: `Aprobamos ${documentName(data)}.`,
      };
    case 'document_rejected': {
      const notes = text(data, 'reviewNotes');
      return {
        title: 'Documento rechazado',
        body: `Rechazamos ${documentName(data)}.${notes ? ` Motivo: ${notes}` : ''} Sube una nueva versión.`,
      };
    }
    // L9: a reviewer of Logística asked for a corrected version of a document.
    case 'correction_requested':
      return {
        title: logisticsVerificationCopy.notices.correctionTitle,
        body: logisticsVerificationCopy.notices.correctionBody(
          documentName(data),
          text(data, 'reviewNotes') ?? null,
        ),
      };
    // L9: a company or a document waits for the review of Logística.
    case 'verification_pending':
      return {
        title: logisticsVerificationCopy.notices.pendingTitle,
        body: logisticsVerificationCopy.notices.pendingBody(text(data, 'companyName') ?? null),
      };
    // Z1: the ratings of its clients stopped a carrier (whoever can resume it).
    case 'carrier_held_by_rating':
      return {
        title: ratingsCopy.hold.notice.title,
        body: ratingsCopy.hold.notice.body(
          text(data, 'companyName') ?? null,
          decimal(data, 'average'),
          count(data, 'ratings') ?? null,
        ),
      };
    case 'document_expiring': {
      const name = text(data, 'requirementName') ?? 'Uno de tus documentos';
      const owner = text(data, 'ownerLabel');
      // L13: the copy of Logística names the company and sends to its file.
      if (isLogisticsNotice(data)) {
        return {
          title: logisticsNoticesCopy.documentExpiringTitle,
          body: logisticsNoticesCopy.documentExpiringBody(
            `${name}${owner ? ` (${owner})` : ''}`,
            text(data, 'companyName') ?? null,
            expiry(data),
          ),
        };
      }
      return {
        title: 'Documento por vencer',
        body: `${name}${owner ? ` (${owner})` : ''} ${expiry(data)}. Actualízalo para seguir operando.`,
      };
    }
    case 'documents_shared': {
      const n = count(data, 'count');
      const what =
        n === undefined || n === 0 ? 'documentos' : n === 1 ? '1 documento' : `${n} documentos`;
      return {
        title: 'Documentos del transportista',
        body: `Ya puedes consultar ${what} del transportista del viaje${route(data)}.`,
      };
    }
    case 'provider_status_changed': {
      const shipper = text(data, 'shipperName') ?? 'El cliente';
      const status = text(data, 'status');
      const body =
        status === 'approved'
          ? `${shipper} dio de alta a tu empresa como proveedor aprobado.`
          : status === 'rejected'
            ? `${shipper} rechazó el alta de tu empresa como proveedor.`
            : status === 'revoked'
              ? `${shipper} revocó el alta de tu empresa como proveedor.`
              : `${shipper} cambió el alta de tu empresa como proveedor.`;
      return { title: 'Alta de proveedor', body };
    }
    case 'trip_document_added': {
      const kind = text(data, 'documentKind');
      const label =
        kind && Object.hasOwn(tripDocumentKindLabels, kind)
          ? tripDocumentKindLabels[kind as TripDocumentKind]
          : 'un documento';
      return {
        title: 'Nuevo documento del viaje',
        body: `Se agregó ${label} al viaje${route(data)}.`,
      };
    }
    // I1 (D35-E1): the trip has no proof of cargo insurance, at acceptance
    // or 24 hours before the pickup. The shipper uploads it; the carrier
    // staff (`audience` carrier) only learns the trip may not leave.
    case 'cargo_insurance_missing': {
      const blocks = (data as { blocksDeparture?: unknown } | null)?.blocksDeparture === true;
      if (text(data, 'audience') === 'carrier') {
        return {
          title: 'Falta el seguro de la mercancía',
          body: `El cliente aún no comprueba el seguro de la mercancía del viaje${route(data)}.${blocks ? ' Sin él, el viaje no puede salir.' : ''}`,
        };
      }
      return {
        title: 'Comprueba el seguro de tu mercancía',
        body: `Sube la póliza o el certificado del viaje${route(data)}, o tu póliza anual vigente en Documentos de la empresa.${blocks ? ' Sin seguro, el viaje no puede salir.' : ''}`,
      };
    }
    case 'vehicle_release_pending': {
      const unit = text(data, 'vehicleLabel');
      return {
        title: 'Unidad pendiente de liberar',
        body: `Se canceló el viaje${route(data)} después de salir. Confirma dónde está ${unit ?? 'la unidad'} para liberarla.`,
      };
    }
    case 'vehicle_released': {
      const unit = text(data, 'vehicleLabel');
      const city = text(data, 'city');
      return {
        title: 'Unidad liberada',
        body: `${unit ?? 'La unidad'} ya está disponible${city ? ` en ${city}` : ''} y vuelve a recibir recomendaciones.`,
      };
    }
    // H1 (D28): a message of the carrier's internal trip chat. The preview is
    // the text (Postgres cuts it at 80 characters), or "📷 Foto" when the
    // message only carries attachments.
    case 'internal_message': {
      const sender = text(data, 'senderName');
      return {
        title: sender ? `Mensaje de ${sender}` : `Mensaje del viaje${route(data)}`,
        body: text(data, 'preview') ?? internalChatCopy.photoPreview,
      };
    }
    // A message of the chat with the shipper: of the trip or of the
    // negotiation (`kind`). The sender is the person for their colleagues and
    // their company for the other party. Same preview as the internal chat.
    case 'chat_message': {
      const sender = text(data, 'senderName');
      const where = text(data, 'kind') === 'negotiation' ? 'de la negociación' : 'del viaje';
      return {
        title: sender ? `Mensaje de ${sender}` : `Mensaje ${where}${route(data)}`,
        body: text(data, 'preview') ?? internalChatCopy.photoPreview,
      };
    }
    // I3 (D33-E1): a payment of the freight recorded by the admin. Each side
    // only gets its own amount: the client's payment to Fulmis, or Fulmis's
    // payment to the carrier (`direction`).
    case 'freight_payment_received':
      return text(data, 'direction') === 'fulmis_to_carrier'
        ? {
            title: 'Fulmis te pagó',
            body: `Fulmis te pagó${paidAmount(data)} por el viaje${route(data)}.`,
          }
        : {
            title: 'Recibimos tu pago',
            body: `Recibimos tu pago${amount(data)} por el viaje${route(data)}. Gracias.`,
          };
    // O1: a payment recorded by mistake no longer counts. The reason is internal.
    case 'freight_payment_reversed':
      return text(data, 'direction') === 'fulmis_to_carrier'
        ? {
            title: 'Se anuló un pago registrado',
            body: `Fulmis registró por error un pago${amount(data)} del viaje${route(data)} y lo anuló. Ya no cuenta en tu cobranza.`,
          }
        : {
            title: 'Se anuló un pago registrado',
            body: `Fulmis registró por error un pago tuyo${amount(data)} del viaje${route(data)} y lo anuló. Ya no cuenta en tu cartera.`,
          };
    case 'freight_overdue':
      return {
        title: 'Pago vencido',
        body: `Venció el pago del viaje${route(data)}${pending(data)}.`,
      };
    case 'freight_on_hold':
      return {
        title: 'Pago retenido',
        body: `El pago del viaje${route(data)}${pending(data)} está retenido: el cliente no ha pagado. Fulmis se encarga de la cobranza.`,
      };
    // I4 (D38): a quick pay request (the admins, with the quick net), its
    // approval (the carrier staff, with what Fulmis pays) or its rejection
    // (the carrier staff, with the reason). Never to the shipper.
    case 'quick_pay_requested':
      return {
        title: 'Pago rápido solicitado',
        body: `Un transportista pidió pago rápido${amount(data)} por el viaje${route(data)}.`,
      };
    case 'quick_pay_approved':
      return {
        title: 'Pago rápido aprobado',
        body: `Fulmis aprobó tu pago rápido${amount(data)} por el viaje${route(data)}.`,
      };
    case 'quick_pay_rejected': {
      const reason = text(data, 'reason');
      return {
        title: 'Pago rápido rechazado',
        body: `Fulmis rechazó tu pago rápido del viaje${route(data)}${reason ? `: ${reason}` : '.'}`,
      };
    }
    // I7 (D40): compatible loads near the destination of a trip, for when its
    // unit is free ("3 cargas cerca de Guadalajara para cuando la unidad
    // CS53-01 quede libre").
    case 'backhaul_suggestions':
      return {
        title: backhaulCopy.notificationTitle,
        body: backhaulCopy.notificationBody(
          count(data, 'loadCount'),
          text(data, 'city'),
          text(data, 'vehicleLabel'),
        ),
      };
    // I6 (D39): a client sent a load to the platform (the admins); Transport
    // quoted the client's price (the client, with its price only); Transport
    // found the carrier (the client, without any amount).
    // Q5: the same notice says when the client asked for it as urgent.
    case 'brokered_load_requested':
      if (isUrgentQuote(data)) {
        return {
          title: 'Cotización urgente',
          body: `Un cliente pidió cotización urgente para la carga${route(data)}. Cotízala antes que las demás.`,
        };
      }
      return {
        title: 'Carga por cotizar',
        body: `Un cliente envió la carga${route(data)} para que ${PLATFORM_NAME} consiga el transportista.`,
      };
    // W2 (D39-E1): the client accepted its price (the admins and Logística).
    case 'brokered_quote_approved':
      return {
        title: 'El cliente aceptó el precio',
        body: `Aceptó su precio${amount(data)} por la carga${route(data)}. Ya está publicada a los transportistas.`,
      };
    // L4 (L-D6): the client turned the price down (the admins and Logística,
    // with the reason the client wrote, if any).
    case 'brokered_quote_rejected': {
      const reason = text(data, 'reason');
      return {
        title: 'El cliente rechazó el precio',
        body: `Rechazó el precio${amount(data)} de la carga${route(data)}.${reason ? ` Motivo: ${reason}` : ''} Hay que cotizarla de nuevo.`,
      };
    }
    // N10: the client changed a load Logística already had (the admins and
    // Logística), and the carrier whose offer was for the load before.
    case 'brokered_load_changed':
      return {
        title: 'El cliente cambió la carga',
        body:
          (data as Record<string, unknown> | null)?.priceWithdrawn === true
            ? `Cambió la carga${route(data)} y el precio anterior ya no vale. Hay que cotizarla de nuevo.`
            : `Cambió la carga${route(data)}. Revisa los datos nuevos antes de cotizarla.`,
      };
    case 'load_changed':
      return {
        title: 'La carga cambió',
        body: `El cliente cambió la carga${route(data)} y tu oferta se cerró. Si se publica de nuevo, podrás volver a ofertar.`,
      };
    case 'brokered_load_quoted':
      return {
        title: 'Tu carga tiene precio',
        body: `${PLATFORM_NAME} cotizó tu carga${route(data)}${amount(data)}. Acéptalo para que busquemos transportista.`,
      };
    case 'brokered_load_contracted':
      return {
        title: 'Tu carga tiene transportista',
        body: `${PLATFORM_NAME} consiguió el transportista de tu carga${route(data)}. El viaje ya está creado.`,
      };
    // L7 (L-D3): Logística hears that a brokered load has its trip, and of the
    // incidents reported on the trips of its loads.
    case 'trip_confirmed_logistics':
      return {
        title: logisticsTripsCopy.notices.confirmedTitle,
        body: logisticsTripsCopy.notices.confirmedBody(route(data)),
      };
    // N2: a policy waits to be checked. It never carries the value nor what the client wrote.
    case 'coverage_confirmation_pending':
      return {
        title: logisticsTripsCopy.notices.coverageTitle,
        body: logisticsTripsCopy.notices.coverageBody(route(data)),
      };
    case 'incident_reported': {
      const kind = text(data, 'kind');
      return {
        title: logisticsTripsCopy.notices.incidentTitle,
        body: logisticsTripsCopy.notices.incidentBody(
          kind && Object.hasOwn(incidentKindLabels, kind)
            ? incidentKindLabels[kind as keyof typeof incidentKindLabels]
            : null,
          route(data),
        ),
      };
    }
    // L5: an employee wants to contract an offer under the minimum margin (the
    // principal); the principal's answer (that employee).
    case 'margin_approval_requested':
      return {
        title: logisticsMarginCopy.notices.requestedTitle,
        body: logisticsMarginCopy.notices.requestedBody(
          text(data, 'requesterName') ?? null,
          route(data),
          amount(data),
        ),
      };
    case 'margin_approval_decided': {
      const approved =
        typeof data === 'object' &&
        data !== null &&
        (data as Record<string, unknown>).approved === true;
      return approved
        ? {
            title: logisticsMarginCopy.notices.approvedTitle,
            body: logisticsMarginCopy.notices.approvedBody(route(data), text(data, 'note') ?? null),
          }
        : {
            title: logisticsMarginCopy.notices.rejectedTitle,
            body: logisticsMarginCopy.notices.rejectedBody(route(data), text(data, 'note') ?? null),
          };
    }
    // S1 (D51): the admin's decision on the company, to its staff; a
    // rejection carries the reason the admin wrote.
    case 'company_approved':
      return {
        title: 'Tu cuenta fue aprobada',
        body: `Aprobamos ${companyName(data)}. Ya puedes operar en la plataforma.`,
      };
    case 'company_rejected': {
      const reason = text(data, 'reason');
      return {
        title: 'Tu cuenta necesita cambios',
        body: `No pudimos aprobar ${companyName(data)}.${reason ? ` Motivo: ${reason}` : ''} Corrige lo necesario y vuelve a enviarla a revisión.`,
      };
    }
    // N9: the administration of a client changed hands, to both people.
    case 'client_admin_transferred': {
      const n = clientAdminTransferCopy.notice;
      const person = text(data, 'personName') ?? null;
      const company = companyName(data);
      switch (text(data, 'outcome')) {
        case 'received': {
          const byPlatform = (data as Record<string, unknown>).byPlatform === true;
          return {
            title: n.received.title,
            body: n.received.body(company, person, byPlatform),
          };
        }
        case 'removed':
          return { title: n.removed.title, body: n.removed.body(company, person) };
        default:
          return { title: n.handedOver.title, body: n.handedOver.body(company, person) };
      }
    }
    // T5 (D31-E2): the truck left the assigned route, or came back to it.
    // The operator (`audience` operator) is told in the second person; the
    // carrier staff, about the trip. Never the client.
    case 'trip_route_deviation':
      return text(data, 'audience') === 'operator'
        ? {
            title: 'Estás fuera de la ruta asignada',
            body: `Regresa a la ruta del viaje${route(data)}${offRouteDistance(data)}. Tu empresa ya recibió el aviso.`,
          }
        : {
            title: 'Camión fuera de ruta',
            body: `El viaje${route(data)} salió de la ruta asignada${offRouteDistance(data)}.`,
          };
    case 'trip_route_resumed':
      return text(data, 'audience') === 'operator'
        ? {
            title: 'De vuelta en la ruta',
            body: `Volviste a la ruta asignada del viaje${route(data)}.`,
          }
        : {
            title: 'Camión de vuelta en la ruta',
            body: `El viaje${route(data)} volvió a la ruta asignada.`,
          };
    case 'trip_location_stale': {
      const hours = count(data, 'hoursWithoutLocation');
      const since =
        hours !== undefined && hours >= 2
          ? `en las últimas ${hours} horas`
          : 'en las últimas horas';
      return {
        title: 'No recibimos tu ubicación',
        body: `No hemos recibido la ubicación del viaje${route(data)} ${since}. Abre la app para reanudar el seguimiento.`,
      };
    }
  }
}
