/**
 * Pure margin logic for the logistics profile.
 *
 * Amounts are expressed in MXN pesos (decimal numbers) and are rounded to
 * cents. Percentages are expressed as 0-100 values (e.g. 12.5 = 12.5%).
 * The margin percentage is computed over revenue (price charged to the shipper).
 *
 * Comparisons against the minimum are done with integer arithmetic (cents and
 * basis points) to avoid floating point surprises at the boundary.
 */

export type MarginDecisionReason =
  | 'ok'
  | 'below_minimum'
  | 'lead_exempt'
  | 'invalid_revenue';

export interface TripMargin {
  /** Revenue in pesos, rounded to cents. */
  revenue: number;
  /** Cost in pesos, rounded to cents. */
  cost: number;
  /** Profit (revenue - cost) in pesos, rounded to cents. May be negative. */
  profit: number;
  /** Profit over revenue, 0-100 scale, rounded to 2 decimals. Null if revenue is 0. */
  marginPct: number | null;
}

export interface MarginAuthorizationInput {
  revenue: number;
  cost: number;
  /** Minimum allowed margin percentage (0-100). */
  minMarginPct: number;
  /** The jefe de logística (JP) never needs an override. */
  isLead?: boolean;
}

export interface MarginAuthorizationDecision extends TripMargin {
  minMarginPct: number;
  requiresAuthorization: boolean;
  reason: MarginDecisionReason;
}

export interface MarginSetting {
  /** Optional client scope. Null/undefined means any client. */
  clientId?: string | null;
  /** Optional route scope. Null/undefined means any route. */
  routeId?: string | null;
  minMarginPct: number;
}

export interface MarginScope {
  clientId?: string | null;
  routeId?: string | null;
}

/** Rounds a peso amount to cents (half away from zero). */
export function roundToCents(value: number): number {
  if (!Number.isFinite(value)) {
    throw new RangeError('Amount must be a finite number');
  }
  const sign = value < 0 ? -1 : 1;
  // Number.EPSILON nudge avoids 1.005 -> 1 style errors.
  const cents = Math.round(Math.abs(value) * 100 * (1 + Number.EPSILON));
  return (sign * cents) / 100;
}

function toCents(value: number, label: string): number {
  if (!Number.isFinite(value)) {
    throw new RangeError(`${label} must be a finite number`);
  }
  if (value < 0) {
    throw new RangeError(`${label} must not be negative`);
  }
  return Math.round(roundToCents(value) * 100);
}

function toBasisPoints(pct: number): number {
  if (!Number.isFinite(pct) || pct < 0 || pct > 100) {
    throw new RangeError('Minimum margin must be between 0 and 100');
  }
  return Math.round(pct * 100);
}

/** Profit per trip: revenue minus final cost. Both must be non-negative. */
export function calculateProfit(revenue: number, cost: number): number {
  const revenueCents = toCents(revenue, 'Revenue');
  const costCents = toCents(cost, 'Cost');
  return (revenueCents - costCents) / 100;
}

/** Margin percentage over revenue (0-100, 2 decimals). Null when revenue is 0. */
export function calculateMarginPct(revenue: number, cost: number): number | null {
  const revenueCents = toCents(revenue, 'Revenue');
  const costCents = toCents(cost, 'Cost');
  if (revenueCents === 0) return null;
  const profitCents = revenueCents - costCents;
  return Math.round((profitCents * 10000) / revenueCents) / 100;
}

/** Full margin breakdown for a trip. */
export function calculateTripMargin(revenue: number, cost: number): TripMargin {
  const revenueCents = toCents(revenue, 'Revenue');
  const costCents = toCents(cost, 'Cost');
  const profitCents = revenueCents - costCents;
  return {
    revenue: revenueCents / 100,
    cost: costCents / 100,
    profit: profitCents / 100,
    marginPct:
      revenueCents === 0 ? null : Math.round((profitCents * 10000) / revenueCents) / 100,
  };
}

/** True when the margin is strictly below the minimum (equal to the minimum is allowed). */
export function isBelowMinimumMargin(
  revenue: number,
  cost: number,
  minMarginPct: number,
): boolean {
  const revenueCents = toCents(revenue, 'Revenue');
  const costCents = toCents(cost, 'Cost');
  const minBps = toBasisPoints(minMarginPct);
  if (revenueCents === 0) return true;
  const profitCents = revenueCents - costCents;
  return profitCents * 10000 < minBps * revenueCents;
}

/**
 * Decides whether accepting an offer requires an approved margin override.
 * The JP is exempt; zero revenue cannot be validated and requires authorization.
 */
export function decideMarginAuthorization(
  input: MarginAuthorizationInput,
): MarginAuthorizationDecision {
  const margin = calculateTripMargin(input.revenue, input.cost);
  toBasisPoints(input.minMarginPct);
  const base = { ...margin, minMarginPct: input.minMarginPct };

  if (input.isLead) {
    return { ...base, requiresAuthorization: false, reason: 'lead_exempt' };
  }
  if (margin.revenue === 0) {
    return { ...base, requiresAuthorization: true, reason: 'invalid_revenue' };
  }
  if (isBelowMinimumMargin(input.revenue, input.cost, input.minMarginPct)) {
    return { ...base, requiresAuthorization: true, reason: 'below_minimum' };
  }
  return { ...base, requiresAuthorization: false, reason: 'ok' };
}

/** Convenience wrapper returning only the boolean decision. */
export function requiresMarginAuthorization(input: MarginAuthorizationInput): boolean {
  return decideMarginAuthorization(input).requiresAuthorization;
}

/**
 * Resolves the minimum margin that applies to a scope. Precedence, most
 * specific first: client + route, client, route, global (setting without scope).
 * Returns null when no setting applies.
 */
export function resolveMinimumMarginPct(
  settings: readonly MarginSetting[],
  scope: MarginScope = {},
): number | null {
  const clientId = scope.clientId ?? null;
  const routeId = scope.routeId ?? null;

  const find = (client: string | null, route: string | null): number | null => {
    const match = settings.find(
      (s) => (s.clientId ?? null) === client && (s.routeId ?? null) === route,
    );
    return match ? match.minMarginPct : null;
  };

  const candidates: Array<number | null> = [
    clientId && routeId ? find(clientId, routeId) : null,
    clientId ? find(clientId, null) : null,
    routeId ? find(null, routeId) : null,
    find(null, null),
  ];

  for (const candidate of candidates) {
    if (candidate !== null) return candidate;
  }
  return null;
}