/**
 * The operator's confirmation of the assigned route (T3, D31-E1), its pure
 * part. No React Native here, so it is tested on its own (route-ack.test.ts).
 */

function instant(value: string | null | undefined): number | null {
  if (!value) return null;
  const at = Date.parse(value);
  return Number.isFinite(at) ? at : null;
}

/**
 * When the route of the trip on screen was confirmed: the server's moment,
 * or the one of the confirmation just made on this phone (`confirmedAt`)
 * while the trip on screen does not tell yet.
 *
 * `readAt` is when the server read that brought this copy of the trip began
 * (OperatorTrip.readAt). A read that began after the confirmation has the
 * server's word: if it says the route is not confirmed, the coordinator
 * changed the operator or the unit and it was assigned again, so the operator
 * confirms it again. A copy read before the confirmation (the reload that was
 * already on its way, or the trip saved on the phone that comes back when the
 * signal is lost right after confirming) cannot know about it, so the
 * confirmation stands and the operator can record the departure offline; the
 * server has the last word when that departure is sent.
 */
export function locallyConfirmedAt(
  serverAt: string | null,
  confirmedAt: string | null,
  readAt: string | null | undefined,
): string | null {
  if (serverAt) return serverAt;
  const confirmed = instant(confirmedAt);
  if (confirmed === null) return null;
  const read = instant(readAt);
  return read !== null && read > confirmed ? null : confirmedAt;
}
