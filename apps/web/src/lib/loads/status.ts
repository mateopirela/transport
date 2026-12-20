import {
  brokeredCopy,
  canTransition,
  LOAD_STATUSES,
  loadStatusLabels,
  type BrokeredClientStage,
  type LoadStatus,
} from '@transport/shared';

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
