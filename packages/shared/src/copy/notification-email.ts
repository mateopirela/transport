// Email version of a notification (B09): the dispatcher sends it to the web
// users (Cliente and Admin, D06). Title and body come from notificationContent,
// so push, email and the in-app inbox always say the same thing.
import type { NotificationType, UserRole } from '../enums';
import { INTERNAL_CHAT_PARAM, SHIPPER_CHAT_PARAM } from '../internal-chat';
import { authCopy } from './auth';
import { BACKHAUL_SECTION_ID } from './backhaul';
import { notificationContent } from './notifications';
import { ROUTE_DEVIATIONS_SECTION_ID } from './route-deviation';

export interface NotificationEmail {
  subject: string;
  text: string;
  html: string;
}

export const notificationEmailCopy = {
  openLink: 'Abrir en la plataforma',
  footer:
    'Recibes este correo porque tienes una cuenta en la plataforma. Todos tus avisos están en la bandeja de notificaciones.',
} as const;

/**
 * Types sent by push and kept in the inbox, never by email: the messages of
 * the internal trip chat (H1) and of the chat with the shipper are too
 * frequent for the mailbox.
 */
export const PUSH_ONLY_NOTIFICATION_TYPES: readonly NotificationType[] = [
  'internal_message',
  'chat_message',
];

/**
 * "Completa tu cuenta" on the web (apps/web/src/lib/routing.ts,
 * `paths.review`): the state of the account's review and what is missing.
 */
export const ACCOUNT_REVIEW_PATH = '/cuenta-en-revision';

/** The area of Logística on the web (apps/web/src/lib/routing.ts, `paths.logistics`). */
export const LOGISTICS_PATH = '/logistica';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;

function uuid(data: unknown, key: string): string | null {
  const value =
    typeof data === 'object' && data !== null ? (data as Record<string, unknown>)[key] : null;
  return typeof value === 'string' && UUID.test(value) ? value.toLowerCase() : null;
}

/**
 * Web page a notification links to, for the roles that use the web (same
 * routes as apps/web/src/lib/routing.ts): the shipper's trip (B15) or load;
 * the carrier staff's negotiation or load (G10a; trips come with G10b, until
 * then the load, which links to its trip once there is one). The operator
 * only uses the app (D06-E1). With the type, the return loads (I7) open the
 * trip on "Para el regreso", as the web inbox does.
 */
export function notificationWebPath(
  role: UserRole | null,
  data: unknown,
  type?: NotificationType,
): string | null {
  // The review of the company (S1, D51): "Completa tu cuenta", where a
  // rejection shows its reason and what to fix; an approved account, its panel.
  if (type === 'company_approved' || type === 'company_rejected') {
    if (role !== 'shipper' && role !== 'manager' && role !== 'coordinator') return null;
    if (type === 'company_rejected') return ACCOUNT_REVIEW_PATH;
    return role === 'shipper' ? '/cliente' : '/transportista';
  }
  // N9: only who received the administration has something to open.
  if (type === 'client_admin_transferred') {
    const received = (data as { outcome?: unknown } | null)?.outcome === 'received';
    return role === 'shipper' && received ? '/cliente/equipo' : null;
  }
  // The freight ledger (I3): the admin's reconciliation, the carrier's
  // "Cobranza" and the client's "Cartera".
  const freight = uuid(data, 'ledgerId') !== null;
  const loadId = uuid(data, 'loadId');
  if (role === 'admin') {
    if (freight) return '/admin/flete';
    // A brokered load (I6): sent by a client, or a carrier's offer to
    // Transport (marked `brokered`), in the admin's inbox of brokered loads.
    const brokered =
      type === 'brokered_load_requested' ||
      type === 'brokered_quote_approved' ||
      type === 'brokered_quote_rejected' ||
      type === 'brokered_load_changed' ||
      (typeof data === 'object' &&
        data !== null &&
        (data as Record<string, unknown>).brokered === true);
    if (brokered) return loadId ? `/admin/intermediadas/${loadId}` : '/admin/intermediadas';
    return '/admin';
  }
  // Logística (W2, D39-E1) is only told about brokered loads: its area. A
  // rejected quote opens its load (L4), where it is quoted again.
  if (role === 'logistics' || role === 'logistics_employee') {
    // L7: a trip confirmed or an incident reported opens the trip.
    const logisticsTripId = uuid(data, 'tripId');
    if (
      (type === 'trip_confirmed_logistics' ||
        type === 'incident_reported' ||
        type === 'coverage_confirmation_pending') &&
      logisticsTripId
    ) {
      return `${LOGISTICS_PATH}/viajes/${logisticsTripId}`;
    }
    if (
      (type === 'brokered_quote_rejected' ||
        type === 'brokered_load_changed' ||
        type === 'margin_approval_requested' ||
        type === 'margin_approval_decided' ||
        // Q5: a quote asked for as urgent opens its load, to quote it.
        (type === 'brokered_load_requested' &&
          (data as { urgent?: unknown } | null)?.urgent === true)) &&
      loadId
    ) {
      return `${LOGISTICS_PATH}/cargas/${loadId}`;
    }
    // L9: a company in review opens the queue of the Directorio.
    if (type === 'verification_pending') return `${LOGISTICS_PATH}/directorio/verificacion`;
    // L13: a document about to expire opens the file of its company; an overdue
    // payment, Finanzas.
    const documentCompanyId = uuid(data, 'companyId');
    // Z1: a carrier stopped by its ratings opens its file, where it is resumed.
    if ((type === 'document_expiring' || type === 'carrier_held_by_rating') && documentCompanyId) {
      return `${LOGISTICS_PATH}/directorio/${documentCompanyId}`;
    }
    if (type === 'freight_overdue') return `${LOGISTICS_PATH}/finanzas`;
    // M1: a quick pay request opens "Pagos por autorizar", where the principal decides it.
    if (type === 'quick_pay_requested') return `${LOGISTICS_PATH}/finanzas?vista=pagos`;
    return LOGISTICS_PATH;
  }
  const tripId = uuid(data, 'tripId');
  if (role === 'manager' || role === 'coordinator') {
    if (freight) return '/transportista/cobranza';
    // A chat message carries its conversation: the internal trip chat (H1) on
    // its tab; the trip chat with the shipper (`kind` 'trip') on the shipper's.
    if (tripId && uuid(data, 'conversationId')) {
      const shipperChat = (data as Record<string, unknown>).kind === 'trip';
      return `/transportista/viajes/${tripId}?chat=${shipperChat ? SHIPPER_CHAT_PARAM : INTERNAL_CHAT_PARAM}`;
    }
    // The return loads of a trip (I7, D40), in its "Para el regreso".
    if (type === 'backhaul_suggestions') {
      return tripId ? `/transportista/viajes/${tripId}#${BACKHAUL_SECTION_ID}` : null;
    }
    // The truck left the assigned route or came back (T5): the trip's deviations.
    if (type === 'trip_route_deviation' || type === 'trip_route_resumed') {
      return tripId ? `/transportista/viajes/${tripId}#${ROUTE_DEVIATIONS_SECTION_ID}` : null;
    }
    const negotiationId = uuid(data, 'negotiationId');
    if (negotiationId) return `/transportista/negociaciones/${negotiationId}`;
    // A unit to release, or released (G5): its screen, where it is released.
    const vehicleId = uuid(data, 'vehicleId');
    if (uuid(data, 'taskId') && vehicleId) return `/transportista/flota/unidades/${vehicleId}`;
    // Trips of the carrier web (G10b); the fleet's documents go to the inbox,
    // which links each one to its unit or operator.
    if (tripId) return `/transportista/viajes/${tripId}`;
    return loadId ? `/transportista/cargas/${loadId}` : '/transportista/notificaciones';
  }
  if (role !== 'shipper') return null;
  if (freight) return '/cliente/cartera';
  if (tripId) return `/cliente/viajes/${tripId}`;
  return loadId ? `/cliente/cargas/${loadId}` : '/cliente/notificaciones';
}

/** Absolute link, only for an http(s) site URL without credentials. */
function absoluteLink(siteUrl: string | undefined, path: string | null): string | null {
  if (!siteUrl || !path) return null;
  try {
    const base = new URL(siteUrl);
    if (!['http:', 'https:'].includes(base.protocol) || base.username || base.password) return null;
    return new URL(path, `${base.origin}/`).toString();
  } catch {
    return null;
  }
}

function escapeHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

/** Subject, plain text and HTML of the email of a notification. */
export function notificationEmail(
  type: NotificationType,
  data: unknown,
  options: { role: UserRole | null; siteUrl?: string },
): NotificationEmail {
  const { title, body } = notificationContent(type, data);
  const link = absoluteLink(options.siteUrl, notificationWebPath(options.role, data, type));
  const subject = `${title} · ${authCopy.appName}`;

  const text = [
    title,
    '',
    body,
    ...(link ? ['', `${notificationEmailCopy.openLink}: ${link}`] : []),
  ]
    .concat(['', '—', notificationEmailCopy.footer])
    .join('\n');

  const button = link
    ? `<p><a href="${escapeHtml(link)}" style="background: #2f7bf0; color: #ffffff; padding: 12px 20px; border-radius: 6px; text-decoration: none">${escapeHtml(notificationEmailCopy.openLink)}</a></p>`
    : '';
  const html = [
    '<!doctype html>',
    '<html lang="es-MX">',
    '<body style="font-family: Arial, sans-serif; color: #131f33">',
    `<h2>${escapeHtml(title)}</h2>`,
    `<p>${escapeHtml(body)}</p>`,
    button,
    `<p style="color: #5b6b82; font-size: 12px">${escapeHtml(notificationEmailCopy.footer)}</p>`,
    '</body>',
    '</html>',
  ]
    .filter(Boolean)
    .join('\n');

  return { subject, text, html };
}
