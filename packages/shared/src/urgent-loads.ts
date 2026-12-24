/**
 * Pure urgency logic for logistics load views (item 7).
 *
 * Two independent signals make a load urgent:
 *  - The client explicitly requested an urgent quote ("Cotización urgente").
 *  - The load has no carrier and its pickup is within the next 48 hours.
 *
 * Urgent-quote requests are ordered before the 48h-uncovered loads, and both
 * before normal loads. The 48h rule is unchanged and is not affected by urgent
 * quote requests.
 */

export const UNCOVERED_WINDOW_HOURS = 48;

const MS_PER_HOUR = 60 * 60 * 1000;

export type DateInput = Date | string | number | null | undefined;

export type UrgentLoadInput = {
  /** Scheduled pickup date/time of the load. */
  pickupAt: DateInput;
  /** True when a carrier is already assigned to the load. */
  hasCarrier: boolean;
  /** When the client requested an urgent quote, if ever. */
  urgentQuoteRequestedAt?: DateInput;
};

export const URGENT_PRIORITY = {
  normal: 0,
  uncovered48h: 1,
  urgentQuote: 2,
} as const;

export type UrgentPriority = (typeof URGENT_PRIORITY)[keyof typeof URGENT_PRIORITY];

function toTime(value: DateInput): number | null {
  if (value === null || value === undefined) return null;
  const time = value instanceof Date ? value.getTime() : new Date(value).getTime();
  return Number.isNaN(time) ? null : time;
}

/**
 * True when the load has no carrier and its pickup falls between `now` and
 * `now + 48h` (inclusive). Loads without a valid pickup date never match.
 */
export function isUncoveredWithin48h(
  load: Pick<UrgentLoadInput, 'pickupAt' | 'hasCarrier'>,
  now: Date = new Date(),
): boolean {
  if (load.hasCarrier) return false;
  const pickup = toTime(load.pickupAt);
  if (pickup === null) return false;
  const diff = pickup - now.getTime();
  return diff >= 0 && diff <= UNCOVERED_WINDOW_HOURS * MS_PER_HOUR;
}

/** True when the client asked for an urgent quote and the load is still uncovered. */
export function hasPendingUrgentQuote(
  load: Pick<UrgentLoadInput, 'hasCarrier' | 'urgentQuoteRequestedAt'>,
): boolean {
  if (load.hasCarrier) return false;
  return toTime(load.urgentQuoteRequestedAt) !== null;
}

/**
 * Priority of a load: urgent quote (2) > uncovered within 48h (1) > normal (0).
 * Higher values must be shown first.
 */
export function urgentPriority(load: UrgentLoadInput, now: Date = new Date()): UrgentPriority {
  if (hasPendingUrgentQuote(load)) return URGENT_PRIORITY.urgentQuote;
  if (isUncoveredWithin48h(load, now)) return URGENT_PRIORITY.uncovered48h;
  return URGENT_PRIORITY.normal;
}

/**
 * Comparator for sorting loads by urgency (most urgent first). Ties break by:
 *  - urgent quotes: earliest request first,
 *  - then earliest pickup first (loads without a pickup go last).
 */
export function compareByUrgency(
  a: UrgentLoadInput,
  b: UrgentLoadInput,
  now: Date = new Date(),
): number {
  const priorityA = urgentPriority(a, now);
  const priorityB = urgentPriority(b, now);
  if (priorityA !== priorityB) return priorityB - priorityA;

  if (priorityA === URGENT_PRIORITY.urgentQuote) {
    const requestedA = toTime(a.urgentQuoteRequestedAt) ?? Number.POSITIVE_INFINITY;
    const requestedB = toTime(b.urgentQuoteRequestedAt) ?? Number.POSITIVE_INFINITY;
    if (requestedA !== requestedB) return requestedA < requestedB ? -1 : 1;
  }

  const pickupA = toTime(a.pickupAt) ?? Number.POSITIVE_INFINITY;
  const pickupB = toTime(b.pickupAt) ?? Number.POSITIVE_INFINITY;
  if (pickupA === pickupB) return 0;
  return pickupA < pickupB ? -1 : 1;
}

/** Returns a new array sorted by urgency (stable, does not mutate the input). */
export function sortByUrgency<T extends UrgentLoadInput>(
  loads: readonly T[],
  now: Date = new Date(),
): T[] {
  return [...loads].sort((a, b) => compareByUrgency(a, b, now));
}