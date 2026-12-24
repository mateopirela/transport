// Where a notification leads in the web (B14 for the shipper, G10a for the
// carrier staff). Pure: notification data is JSON written by the B07
// triggers, so every id is validated before use.
import {
  BACKHAUL_SECTION_ID,
  chatMessageTarget,
  INTERNAL_CHAT_PARAM,
  ROUTE_DEVIATIONS_SECTION_ID,
  SHIPPER_CHAT_PARAM,
  uuidField,
  type NotificationType,
} from '@transport/shared';

import { financeHref } from '../logistics/finance-url';
import {
  carrierLoadPath,
  carrierNegotiationPath,
  carrierOperatorPath,
  carrierTripPath,
  carrierUnitPath,
  loadPath,
  logisticsDirectoryCompanyPath,
  logisticsLoadPath,
  logisticsTripPath,
  negotiationPath,
  paths,
  tripPath,
  type WebArea,
} from '../routing';

function id(data: unknown, key: string): string | null {
  if (typeof data !== 'object' || data === null) return null;
  const parsed = uuidField.safeParse((data as Record<string, unknown>)[key]);
  return parsed.success ? parsed.data : null;
}

/**
 * Screen of a document notification in the carrier web (G10b): the unit or
 * the operator it belongs to. Company documents have no screen for an
 * approved carrier until "Mi empresa" (G4).
 */
function carrierDocumentHref(data: unknown): string | null {
  const ownerId = id(data, 'ownerId');
  if (!ownerId || typeof data !== 'object' || data === null) return null;
  switch ((data as Record<string, unknown>).ownerType) {
    case 'vehicle':
      return carrierUnitPath(ownerId);
    case 'operator':
      return carrierOperatorPath(ownerId);
    default:
      return null;
  }
}

/** The areas with an inbox: the client's, the carrier staff's and Logística's (W3). */
export type InboxArea = WebArea | 'logistica';

/** Screen of the web app for a notification, or null when the area has none. */
export function notificationHref(
  type: NotificationType,
  data: unknown,
  area: InboxArea = 'cliente',
): string | null {
  const loadId = id(data, 'loadId');
  const negotiationId = id(data, 'negotiationId');
  // W3 (D39-E1): all Logística hears of is the loads it quotes and negotiates,
  // each one on its own screen.
  if (area === 'logistica') {
    // L7: a trip confirmed or an incident reported opens the trip.
    if (
      type === 'trip_confirmed_logistics' ||
      type === 'incident_reported' ||
      type === 'coverage_confirmation_pending'
    ) {
      const tripId = id(data, 'tripId');
      if (tripId) return logisticsTripPath(tripId);
    }
    // L9: a company in review opens the queue of the Directorio.
    if (type === 'verification_pending') return paths.logisticsVerification;
    // L13: a document about to expire opens the file of its company; an overdue
    // payment, Finanzas (the principal's).
    if (type === 'document_expiring') {
      const companyId = id(data, 'companyId');
      return companyId && logisticsDirectoryCompanyPath(companyId);
    }
    if (type === 'freight_overdue') return paths.logisticsFinance;
    // M1: a quick pay request opens "Pagos por autorizar", where the principal decides it.
    if (type === 'quick_pay_requested') return financeHref({ view: 'payments' });
    // Item 7: an urgent quote request opens the load, like any other load
    // notification of Logística.
    return loadId && logisticsLoadPath(loadId);
  }
  if (area === 'transportista') {
    switch (type) {
      // N10: after a change of the load, the negotiation stays readable.
      case 'offer_received':
      case 'counter_offer_received':
      case 'offer_accepted':
      case 'load_changed':
        if (negotiationId) return carrierNegotiationPath(negotiationId);
        return loadId && carrierLoadPath(loadId);
      // Item 6: a load offered directly by Logística opens the load, where the
      // carrier accepts or negotiates.
      case 'load_match':
      case 'load_offered':
        return loadId && carrierLoadPath(loadId);
      // Trips of the carrier web (G10b); older notifications without a trip
      // id, to the load, which links to its trip.
      case 'trip_assigned':
      case 'trip_status_changed':
      case 'trip_unassigned': {
        const tripId = id(data, 'tripId');
        if (tripId) return carrierTripPath(tripId);
        return loadId && carrierLoadPath(loadId);
      }
      case 'document_approved':
      case 'document_rejected':
      case 'correction_requested':
      case 'document_expiring':
        return carrierDocumentHref(data);
      // G6: a document of the trip uploaded by the shipper; the shipper's
      // decision about the company, on its latest trip or negotiation. I1:
      // the shipper has not proved the cargo insurance of a trip.
      case 'trip_document_added':
      case 'cargo_insurance_missing': {
        const tripId = id(data, 'tripId');
        return tripId && carrierTripPath(tripId);
      }
      case 'provider_status_changed': {
        const tripId = id(data, 'tripId');
        if (tripId) return carrierTripPath(tripId);
        return negotiationId && carrierNegotiationPath(negotiationId);
      }
      // A unit to release, or released (G5): its screen, where it is released.
      case 'vehicle_release_pending':
      case 'vehicle_released': {
        const vehicleId = id(data, 'vehicleId');
        return vehicleId && carrierUnitPath(vehicleId);
      }
      // A message of the internal trip chat (H1): the trip, on its internal tab.
      case 'internal_message': {
        const tripId = id(data, 'tripId');
        return tripId && `${carrierTripPath(tripId)}?chat=${INTERNAL_CHAT_PARAM}`;
      }
      // A message of the chat with the shipper: the trip, on the shipper's
      // tab, or the negotiation.
      case 'chat_message': {
        const target = chatMessageTarget(data);
        if (!target) return null;
        return target.kind === 'trip'
          ? `${carrierTripPath(target.tripId)}?chat=${SHIPPER_CHAT_PARAM}`
          : carrierNegotiationPath(target.negotiationId);
      }
      // The freight ledger (I3): a payment of Fulmis or a held payment, in
      // "Cobranza"; I4: the decision on a quick pay request too. An overdue
      // client is for the shipper and the admin.
      case 'freight_payment_received':
      case 'freight_payment_reversed':
      case 'freight_on_hold':
      case 'quick_pay_approved':
      case 'quick_pay_rejected':
        return paths.carrierCollections;
      // T5 (D31-E2): the truck left the assigned route or came back: the
      // trip, on its deviations.
      case 'trip_route_deviation':
      case 'trip_route_resumed': {
        const tripId = id(data, 'tripId');
        return tripId && `${carrierTripPath(tripId)}#${ROUTE_DEVIATIONS_SECTION_ID}`;
      }
      // I7 (D40): the return loads of a trip, in its "Para el regreso".
      case 'backhaul_suggestions': {
        const tripId = id(data, 'tripId');
        return tripId && `${carrierTripPath(tripId)}#${BACKHAUL_SECTION_ID}`;
      }
      // S1 (D51): the review of the company. An approval, the panel; a
      // rejection, "Completa tu cuenta", with the reason and what to fix.
      case 'company_approved':
        return paths.carrier;
      case 'company_rejected':
        return paths.review;
      // The location reminder is for the operator (B09); the shared documents,
      // for the shipper (G6). I6: brokered loads are the client's and the
      // admin's; the carrier negotiates them as any other load (offers above).
      // I4: a quick pay request is the admins'.
      case 'trip_location_stale':
      case 'documents_shared':
      case 'freight_overdue':
      case 'brokered_load_requested':
      case 'brokered_quote_approved':
      case 'trip_confirmed_logistics':
      case 'incident_reported':
      case 'coverage_confirmation_pending':
      case 'client_admin_transferred':
      case 'brokered_quote_rejected':
      case 'brokered_load_changed':
      case 'margin_approval_requested':
      case 'margin_approval_decided':
      case 'verification_pending':
      case 'brokered_load_quoted':
      case 'brokered_load_contracted':
      case 'quick_pay_requested':
      case 'urgent_quote_requested': // Logística's only.
        return null;
    }
  }
  switch (type) {
    case 'offer_received':
    case 'counter_offer_received':
    case 'offer_accepted': {
      if (loadId && negotiationId) return negotiationPath(loadId, negotiationId);
      return loadId && loadPath(loadId);
    }
    // Trip tracking (B15); older notifications without a trip id, to the load.
    // N6: the client is told of the incidents of its trips too.
    case 'trip_assigned':
    case 'incident_reported':
    case 'coverage_confirmation_pending':
    case 'trip_status_changed': {
      const tripId = id(data, 'tripId');
      if (tripId) return tripPath(tripId);
      return loadId && loadPath(loadId);
    }
    // A message of the chat with the carrier: the trip or the negotiation.
    case 'chat_message': {
      const target = chatMessageTarget(data);
      if (!target) return null;
      return target.kind === 'trip'
        ? tripPath(target.tripId)
        : negotiationPath(target.loadId, target.negotiationId);
    }
    // G6: the carrier's documents shared on the trip, or a document of it.
    // I1: the trip, where the shipper uploads the policy of the trip.
    case 'documents_shared':
    case 'trip_document_added':
    case 'cargo_insurance_missing': {
      const tripId = id(data, 'tripId');
      return tripId && tripPath(tripId);
    }
    // The company documents: "Documentos de la empresa" (I1).
    case 'document_approved':
    case 'document_rejected':
    case 'correction_requested':
    case 'document_expiring':
      return paths.shipperCompany;
    // The freight ledger (I3): the client's payment or its overdue trip, in
    // "Cartera". A held payment is the carrier's.
    case 'freight_payment_received':
    case 'freight_payment_reversed':
    case 'freight_overdue':
      return paths.shipperPortfolio;
    // I6 (D39): the client's quote, on its load; the carrier Transport found,
    // on the trip. A new request and the accepted price are the platform's
    // (the admins and Logística).
    case 'brokered_load_quoted':
      return loadId && loadPath(loadId);
    case 'brokered_load_contracted': {
      const tripId = id(data, 'tripId');
      if (tripId) return tripPath(tripId);
      return loadId && loadPath(loadId);
    }
    case 'brokered_load_requested':
    case 'brokered_quote_approved':
    case 'trip_confirmed_logistics':
    case 'brokered_quote_rejected':
    case 'brokered_load_changed':
    case 'load_changed':
    case 'margin_approval_requested':
    case 'margin_approval_decided':
    case 'verification_pending':
      return null;
    // N9: only who received the administration has something to open.
    case 'client_admin_transferred':
      return (data as { outcome?: unknown } | null)?.outcome === 'received'
        ? paths.shipperTeam
        : null;
    // S1 (D51): the review of the company, as for the carrier.
    case 'company_approved':
      return paths.shipper;
    case 'company_rejected':
      return paths.review;
    // Carrier-only (matching), operator-only (location reminder, B09; taken
    // off a trip, F2). The internal trip chat is the carrier's only (H1, D28).
    // I4: the quick pay is between the carrier and Fulmis (I.0.3).
    case 'internal_message':
    case 'backhaul_suggestions':
    case 'load_offered': // The carrier's (item 6).
    case 'urgent_quote_requested': // Logística's (item 7).
    case 'load_match':
    case 'provider_status_changed':
    case 'trip_location_stale':
    case 'trip_unassigned':
    case 'vehicle_release_pending':
    case 'vehicle_released':
    case 'freight_on_hold':
    case 'quick_pay_requested':
    case 'quick_pay_approved':
    case 'quick_pay_rejected':
    case 'trip_route_deviation': // T5: the route is the carrier's operation (D31-E2).
    case 'trip_route_resumed':
      return null;
  }
}
