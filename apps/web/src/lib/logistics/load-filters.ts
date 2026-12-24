import { uuidField, type BrokeredAdminStage } from '@transport/shared';

import { parseBrokeredStage } from '../brokered/stages';

// The filters of the Cargas tab (L4), read from the URL. Pure: the query string
// is untrusted, so each value is checked here before it reaches the RPC (which
// checks again).

/** Longest text a filter takes (the RPC refuses more). */
export const FILTER_TEXT_MAX = 100;

/** What the responsible filter stands for when it is not a person. */
export const NO_RESPONSIBLE = 'sin';

export interface LogisticsLoadFilters {
  stage: BrokeredAdminStage | null;
  shipper: string | null;
  /** A person's id, `NO_RESPONSIBLE` for the loads nobody is in charge of, or null for all. */
  responsible: string | null;
  origin: string | null;
  destination: string | null;
  /** Pickup date range, as `YYYY-MM-DD` (inclusive). */
  from: string | null;
  to: string | null;
  /** Only the loads whose client asked for an urgent quote (independent of the 48h filter). */
  urgent: boolean;
}

/** The URL value that switches the urgent quote filter on. */
export const URGENT_FILTER_VALUE = '1';

type Params = Record<string, string | string[] | undefined>;

function first(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

function text(value: string | string[] | undefined): string | null {
  const trimmed = first(value)?.trim() ?? '';
  return trimmed === '' ? null : trimmed.slice(0, FILTER_TEXT_MAX);
}

/** A real calendar date as `YYYY-MM-DD`, or null. */
export function parseFilterDate(value: string | string[] | undefined): string | null {
  const raw = first(value)?.trim() ?? '';
  if (!/^\d{4}-\d{2}-\d{2}$/u.test(raw)) return null;
  const date = new Date(`${raw}T00:00:00Z`);
  return Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== raw ? null : raw;
}

/** The filters of the URL; anything malformed is ignored, as if it were not there. */
export function parseLogisticsLoadFilters(params: Params): LogisticsLoadFilters {
  const responsibleRaw = first(params.responsable)?.trim();
  const responsible =
    responsibleRaw === NO_RESPONSIBLE
      ? NO_RESPONSIBLE
      : responsibleRaw && uuidField.safeParse(responsibleRaw).success
        ? responsibleRaw.toLowerCase()
        : null;
  const from = parseFilterDate(params.desde);
  const to = parseFilterDate(params.hasta);
  // A range written backwards would match nothing: the two swap.
  const [lo, hi] = from && to && from > to ? [to, from] : [from, to];
  return {
    stage: parseBrokeredStage(params.etapa),
    shipper: text(params.cliente),
    responsible,
    origin: text(params.origen),
    destination: text(params.destino),
    from: lo,
    to: hi,
    urgent: first(params.urgente)?.trim() === URGENT_FILTER_VALUE,
  };
}

/** What the ordering needs of a load: when its client asked for an urgent quote, if they did. */
export interface UrgentQuoteSortable {
  urgent_quote_requested_at: string | null;
}

/**
 * Orders the loads that asked for an urgent quote first, the oldest request first (it has waited
 * longest). The rest keep their relative order (the sort is stable), so any other ordering the
 * list already has, such as the 48h one, is left as it was.
 */
export function sortUrgentQuoteFirst<T extends UrgentQuoteSortable>(loads: readonly T[]): T[] {
  return loads
    .map((load, index) => ({ load, index }))
    .sort((a, b) => {
      const at = a.load.urgent_quote_requested_at;
      const bt = b.load.urgent_quote_requested_at;
      if (at !== null && bt === null) return -1;
      if (at === null && bt !== null) return 1;
      if (at !== null && bt !== null) {
        const diff = new Date(at).getTime() - new Date(bt).getTime();
        if (diff !== 0 && !Number.isNaN(diff)) return diff;
      }
      return a.index - b.index;
    })
    .map((entry) => entry.load);
}

/** Keeps only the loads with an urgent quote request when the filter is on. */
export function filterUrgentQuote<T extends UrgentQuoteSortable>(
  loads: readonly T[],
  filters: Pick<LogisticsLoadFilters, 'urgent'>,
): T[] {
  return filters.urgent
    ? loads.filter((load) => load.urgent_quote_requested_at !== null)
    : [...loads];
}

/** The filters as URL parameters (what is not set is left out). */
export function logisticsLoadFilterParams(filters: LogisticsLoadFilters): Record<string, string> {
  const entries: [string, string | null][] = [
    ['etapa', filters.stage],
    ['cliente', filters.shipper],
    ['responsable', filters.responsible],
    ['origen', filters.origin],
    ['destino', filters.destination],
    ['desde', filters.from],
    ['hasta', filters.to],
    ['urgente', filters.urgent ? URGENT_FILTER_VALUE : null],
  ];
  return Object.fromEntries(
    entries.filter((entry): entry is [string, string] => entry[1] !== null),
  );
}

/** Whether any filter besides the stage is set (the empty list then says nothing matches). */
export function hasLoadFilters(filters: LogisticsLoadFilters): boolean {
  return Object.keys(logisticsLoadFilterParams(filters)).length > 0;
}
