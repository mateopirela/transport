import {
  brokeredCopy,
  canTransition,
  LOAD_STATUSES,
  loadStatusLabels,
  type BrokeredClientStage,
  type LoadStatus,
} from '@transport/shared';

/** The eight statuses the client sees; internal statuses do not change, only their labels. */
export const CLIENT_LOAD_STATUSES = [
  'draft',
  'sent_to_logistics',
  'awaiting_quote_approval',
  'searching_carrier',
  'carrier_assigned',
  'in_transit',
  'delivered',
  'cancelled',
] as const;
export type ClientLoadStatus = (typeof CLIENT_LOAD_STATUSES)[number];

/** Labels of the client statuses. "Contratada" is shown as "Transportista asignado". */
export const clientLoadStatusLabels: Readonly<Record<ClientLoadStatus, string>> = {
  draft: 'Borrador',
  sent_to_logistics: 'Enviada a Logística',
  awaiting_quote_approval: 'Esperando aprobación de cotización',
  searching_carrier: 'Buscando transportista',
  carrier_assigned: 'Transportista asignado',
  in_transit: 'En viaje',
  delivered: 'Entregada',
  cancelled: 'Cancelada',
};

/** Client status of each internal load status (several internal ones share a label). */
const CLIENT_STATUS_BY_LOAD_STATUS: Readonly<Record<string, ClientLoadStatus>> = {
  draft: 'draft',
  published: 'searching_carrier',
  negotiating: 'searching_carrier',
  contracted: 'carrier_assigned',
  assigned: 'carrier_assigned',
  in_transit: 'in_transit',
  picked_up: 'in_transit',
  delivered: 'delivered',
  completed: 'delivered',
  cancelled: 'cancelled',
};

/** Client status of a quote stage, while the load is still a draft in the quote flow. */
const CLIENT_STATUS_BY_QUOTE_STAGE: Readonly<Record<string, ClientLoadStatus>> = {
  requested: 'sent_to_logistics',
  quoted: 'awaiting_quote_approval',
};

/**
 * The client status of a load: its internal status, or the stage of its quote
 * while it is still a draft sent to Logística. Unknown statuses fall back to
 * the draft, never to a duplicated or legacy label.
 */
export function clientLoadStatus(
  status: LoadStatus,
  quoteStage?: string | null,
): ClientLoadStatus {
  if (status === 'draft' && quoteStage && quoteStage in CLIENT_STATUS_BY_QUOTE_STAGE) {
    return CLIENT_STATUS_BY_QUOTE_STAGE[quoteStage] ?? 'draft';
  }
  return CLIENT_STATUS_BY_LOAD_STATUS[status] ?? 'draft';
}

/** The label the client sees for a load. */
export function clientLoadStatusLabel(status: LoadStatus, quoteStage?: string | null): string {
  return clientLoadStatusLabels[clientLoadStatus(status, quoteStage)];
}

/** Statuses in which update_load accepts changes (until the load is contracted). */
const EDITABLE: readonly LoadStatus[] = ['draft', 'published', 'negotiating'];

/**
 * What the shipper can do with a load in `status`; the RPCs enforce the same
 * rules. A load sent to the platform (I6) is neither edited nor published by
 * the client: Transport prices it and the client approves its price.
 */
export function shipperLoadActions(status: LoadStatus, brokered = false) {
  return {
    edit: !brokered && EDITABLE.includes(status),
    publish: !brokered && canTransition('load', status, 'published', 'shipper'),
    cancel: canTransition('load', status, 'cancelled', 'shipper'),
  };
}

/** The stages of a quote the client filters by, while its load is not published yet (W3, D39-E1). */
const QUOTE_FILTERS = [
  'requested',
  'quoted',
  'rejected',
] as const satisfies readonly BrokeredClientStage[];
type QuoteFilter = (typeof QUOTE_FILTERS)[number];

/** What the list filters by: a status of the load, or the stage of its quote. */
export type LoadListFilter = LoadStatus | QuoteFilter;

/** In the order a load goes through them: the draft, its quote and then its status. */
export const LOAD_LIST_FILTERS: readonly LoadListFilter[] = LOAD_STATUSES.flatMap(
  (status): LoadListFilter[] => (status === 'draft' ? [status, ...QUOTE_FILTERS] : [status]),
);

/** Filter of the list, from an untrusted query parameter. */
export function parseStatusFilter(value: string | string[] | undefined): LoadListFilter | null {
  const raw = Array.isArray(value) ? value[0] : value;
  return LOAD_LIST_FILTERS.find((filter) => filter === raw) ?? null;
}

/** Whether the filter is a stage of the quote, not a status of the load. */
export function isQuoteFilter(filter: LoadListFilter): filter is QuoteFilter {
  return (QUOTE_FILTERS as readonly string[]).includes(filter);
}

/** The label of a filter: the same words the list shows on the load. */
export function loadFilterLabel(filter: LoadListFilter): string {
  return isQuoteFilter(filter) ? brokeredCopy.shipper.stage[filter] : loadStatusLabels[filter];
}
