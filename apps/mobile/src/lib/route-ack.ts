/**
 * The operator's confirmation of the assigned route (T3, D31-E1), its pure
 * part. No React Native here, so it is tested on its own (route-ack.test.ts).
 */

/** A confirmation just made on the phone, with the copy of the trip it was made on. */
export interface LocalRouteConfirmation<T> {
  trip: T;
  at: string;
}

/**
 * When the route of this copy of the trip was confirmed: the server's moment,
 * or the one of the confirmation just made on this very copy while its reload
 * is on the way. A newer copy never inherits it: when the server says the
 * route is not confirmed (the coordinator changed the operator or the unit,
 * so it was assigned again), it is not, and the operator confirms it again.
 */
export function locallyConfirmedAt<T>(
  serverAt: string | null,
  confirmed: LocalRouteConfirmation<T> | null,
  trip: T,
): string | null {
  return serverAt ?? (confirmed?.trip === trip ? confirmed.at : null);
}
