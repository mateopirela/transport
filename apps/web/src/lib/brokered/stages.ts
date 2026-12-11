// The stages of the brokered loads as a filter (W3, D39-E1). Pure: the
// columns of admin_brokered_loads each stage stands for, the same reading as
// brokeredAdminStage (stages.test.ts compares them).
import {
  BROKERED_QUOTE_STATUSES,
  brokeredAdminStage,
  LOAD_STATUSES,
  type BrokeredAdminStage,
  type BrokeredQuoteStatus,
  type LoadStatus,
} from '@transport/shared';

/** In the order a load goes through them. */
export const BROKERED_STAGES = [
  'toQuote',
  'waitingClient',
  'published',
  'contracted',
  'closed',
] as const satisfies readonly BrokeredAdminStage[];

/** The stage of `?etapa=`, or null for every load. */
export function parseBrokeredStage(
  value: string | string[] | undefined,
): BrokeredAdminStage | null {
  const raw = Array.isArray(value) ? value[0] : value;
  return BROKERED_STAGES.find((stage) => stage === raw) ?? null;
}

/**
 * The statuses of a stage. A load is in it when its load status and its quote
 * status are both listed; the pairs that cannot happen do not matter.
 */
export function brokeredStageStatuses(stage: BrokeredAdminStage): {
  load: LoadStatus[];
  quote: BrokeredQuoteStatus[];
} {
  const pairs = LOAD_STATUSES.flatMap((load) =>
    BROKERED_QUOTE_STATUSES.map((quote) => ({ load, quote })),
  ).filter(({ load, quote }) => brokeredAdminStage(quote, load) === stage);
  return {
    load: [...new Set(pairs.map((pair) => pair.load))],
    quote: [...new Set(pairs.map((pair) => pair.quote))],
  };
}
